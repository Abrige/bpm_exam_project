// Runs every flexibility scenario of the project against Camunda and checks the result.
//
//   npm run scenarios                 (all scenarios, in parallel)
//   npm run scenarios -- S01 S09      (only some of them)
//
// The workers run inside this process, so the booking calendar is seeded at the same time
// as the lesson times below are computed. The script plays the human participants
// (lecturer, office staff, cleaning operator) by completing their user tasks, then it reads
// from Camunda which BPMN elements each process instance went through and compares them
// with the expected path. Do not run `npm run workers` at the same time.
import { registerBuildingWorkers } from "./building/building.js";
import { registerCleaningWorkers } from "./cleaning/cleaning.js";
import { registerPublishMessage } from "./common/publish-message.js";
import { seededAt } from "./office/calendar.js";
import { registerOfficeWorkers } from "./office/office.js";
import { registerRobotWorkers } from "./robot/robot.js";
import { client, sleep } from "./util.js";

const PROCESSES = ["Process_Lecturer", "Process_RoomBookingOffice", "Process_CleaningService", "Process_CleaningRobot", "Process_BuildingManagement"];
const NOW = { consistency: { waitUpToMs: 0 } } as any;
const json = (v: unknown) => JSON.stringify(v);

// ------------------------------------------------------------------ Camunda helpers
async function poll<T>(what: string, fn: () => Promise<T | undefined>, timeoutMs = 240_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const r = await fn().catch(() => undefined);
    if (r !== undefined) return r;
    await sleep(1000);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

async function completeTask(elementId: string, filter: Record<string, unknown>, variables: Record<string, unknown>, timeoutMs?: number) {
  const task: any = await poll(`user task ${elementId}`, async () => {
    const r: any = await client.searchUserTasks({ filter: { elementId, state: "CREATED", ...filter } } as any, NOW);
    return r.items?.[0];
  }, timeoutMs);
  await client.completeUserTask({ userTaskKey: task.userTaskKey, variables } as any);
  return task;
}

async function variable(processInstanceKey: string, name: string): Promise<any> {
  return poll(`variable ${name}`, async () => {
    const r: any = await client.searchVariables({ filter: { processInstanceKey, name } } as any, NOW);
    const v = r.items?.find((x: any) => x.scopeKey === processInstanceKey) ?? r.items?.[0];
    return v ? JSON.parse(v.value) : undefined;
  });
}

/** Process instances that carry a variable with the given value. */
async function instancesWith(name: string, value: string): Promise<string[]> {
  const r: any = await client.searchVariables({ filter: { name, value: json(value) }, page: { limit: 100 } } as any, NOW);
  return [...new Set<string>((r.items ?? []).map((x: any) => String(x.processInstanceKey)))];
}

const byBooking = (bookingId: string) => ({ processInstanceVariables: [{ name: "bookingId", value: json(bookingId) }] });
const byRoom = (roomId: string) => ({ processInstanceVariables: [{ name: "roomId", value: json(roomId) }] });

// ------------------------------------------------------------------ Lecturer actions
interface Ctx { lecturerKey: string; bookingIds: string[]; roomIds: string[]; notes: string[] }

/** Starts a lecturer process and submits the booking form; the lesson starts `inMin` minutes after the calendar seed. */
async function book(ctx: Ctx, req: { roomId: string; inMin: number; duration?: number; attendees?: number; simulate?: Record<string, boolean>; lecturer?: string }) {
  const form = {
    lecturerName: req.lecturer ?? "Prof. Rossi",
    roomId: req.roomId,
    lessonStart: new Date(seededAt + req.inMin * 60_000).toISOString(),
    durationMinutes: req.duration ?? 20,
    attendees: req.attendees ?? 30,
    simulate: req.simulate ?? {},
  };
  if (!ctx.lecturerKey) {
    const pi: any = await client.createProcessInstance({ processDefinitionId: "Process_Lecturer", variables: {} } as any);
    ctx.lecturerKey = String(pi.processInstanceKey);
  }
  const before = ctx.bookingIds.at(-1);
  await completeTask("L_fill", { processInstanceKey: ctx.lecturerKey }, form);
  const id = await poll("new bookingId", async () => {
    const b = await variable(ctx.lecturerKey, "bookingId");
    return b && b !== before ? b : undefined;
  });
  ctx.bookingIds.push(id);
  ctx.roomIds.push(req.roomId);
  return id as string;
}

async function chooseRoom(ctx: Ctx, preferred: string) {
  const alternatives: any[] = await variable(ctx.lecturerKey, "alternativeRooms").then(async (v) => v ?? []);
  await poll("alternatives", async () => ((await variable(ctx.lecturerKey, "alternativeRooms")) ?? []).length ? true : undefined);
  const list: any[] = (await variable(ctx.lecturerKey, "alternativeRooms")) ?? alternatives;
  const pick = list.find((r) => r.value === preferred) ?? list.find((r) => r.value !== "NONE");
  ctx.notes.push(`offered: ${list.map((r) => r.value).join(", ")}; chosen ${pick.value}`);
  await completeTask("L_choose", { processInstanceKey: ctx.lecturerKey }, { chosenRoomId: pick.value });
  ctx.roomIds.push(pick.value);
}

const manage = (ctx: Ctx, action: "CANCEL" | "MODIFY") =>
  completeTask("L_manage", { processInstanceKey: ctx.lecturerKey }, { bookingAction: action });

// ------------------------------------------------------------------ Scenarios
interface Scenario {
  id: string;
  title: string;
  run: (ctx: Ctx) => Promise<void>;
  expect: string[];     // BPMN elements that must have been completed
  absent?: string[];    // BPMN elements that must not have been reached
  show?: string[];      // variables to print
}

const SHOW = ["preparationOutcome", "cleaningProgram", "routeStatus", "cleanedBy", "co2ppm", "uvUsed"];

const scenarios: Scenario[] = [
  {
    id: "S01", title: "Room free, robot cleans (standard), poor air after a crowded lesson -> UV recirculation",
    run: async (c) => { await book(c, { roomId: "A1-201", inMin: 40 }); },
    expect: ["O_register", "S_program", "C_fleet", "C_robotStatus", "C_selectRobot", "C_departure", "C_sendJob", "R_travel", "R_clean", "R_sendReport", "C_jobOk", "R_return", "B_uvOn", "B_deadline", "B_uvOff", "S_ready", "L_outcome", "L_endReady"],
    absent: ["C_manual", "S_warning"],
  },
  {
    id: "S02", title: "Room busy -> alternative room in the same site chosen; robot finds an object, lecturer will not collect it",
    run: async (c) => {
      const id = await book(c, { roomId: "A1-101", inMin: 25, simulate: { objectFound: true }, lecturer: "Prof. Gialli" });
      await chooseRoom(c, "A2-101");
      await completeTask("LF_decide", byRoom("A2-101"), { willCollect: false });
      await completeTask("F_lostFound", byBooking(id), { storageLocation: "Lost and found desk, building A1" });
    },
    expect: ["O_candidates", "O_checkCandidate", "O_sendAlternatives", "L_choose", "O_choiceReceived", "O_register", "R_report", "F_identify", "LF_sendAnswer", "F_answer", "F_lostFound", "F_endLost", "L_endReady"],
    absent: ["F_handOver", "F_timer"],
  },
  {
    id: "S03", title: "Room busy -> lecturer declines the alternatives",
    run: async (c) => {
      await book(c, { roomId: "A1-101", inMin: 25 });
      await poll("alternatives", async () => ((await variable(c.lecturerKey, "alternativeRooms")) ?? []).length ? true : undefined);
      await completeTask("L_choose", { processInstanceKey: c.lecturerKey }, { chosenRoomId: "NONE" });
    },
    expect: ["L_choose", "L_sendDecline", "L_endDeclined", "O_declined", "O_endDeclined"],
    absent: ["O_register", "L_choiceTimeout"],
  },
  {
    id: "S04", title: "Room busy -> lecturer does not answer before the choice deadline",
    run: async (c) => { await book(c, { roomId: "A1-101", inMin: 25 }); },
    expect: ["L_choiceTimeout", "L_sendDecline", "L_endDeclined", "O_declined", "O_endDeclined"],
    absent: ["O_register", "L_sendChoice"],
  },
  {
    id: "S05", title: "No room with enough seats in the site -> booking rejected",
    run: async (c) => { await book(c, { roomId: "A1-101", inMin: 25, attendees: 500 }); },
    expect: ["O_candidates", "O_sendRejected", "O_endRejected", "L_rejected", "L_endRejected"],
    absent: ["O_sendAlternatives", "O_register"],
  },
  {
    id: "S06", title: "Consecutive lessons -> short cleaning program",
    run: async (c) => { await book(c, { roomId: "A1-102", inMin: 33 }); },
    expect: ["S_program", "R_clean", "S_ready", "L_endReady"],
    absent: ["S_notCleaned"],
  },
  {
    id: "S07", title: "Not even time for the short program -> room marked not cleaned",
    run: async (c) => { await book(c, { roomId: "A1-001", inMin: 12 }); },
    expect: ["S_program", "S_notCleaned", "S_endNotCleaned", "O_sendOutcome", "L_endNotCleaned"],
    absent: ["S_sendOrder", "S_sendAir"],
  },
  {
    id: "S08", title: "Elevator out of order -> alternative elevator; object found, previous lecturer collects it",
    run: async (c) => {
      const id = await book(c, { roomId: "A1-201", inMin: 100, simulate: { elevatorOutOfOrder: true, objectFound: true } });
      await completeTask("LF_decide", byRoom("A1-201"), { willCollect: true });
      await completeTask("F_handOver", byBooking(id), { handedOver: true });
    },
    expect: ["B_access", "B_route", "R_travel", "R_clean", "R_report", "F_answer", "F_handOver", "F_endReturned", "L_endReady"],
    absent: ["C_manual", "F_lostFound"],
  },
  {
    id: "S09", title: "Building closed to robots -> human operator; air still poor after UV -> warning",
    run: async (c) => {
      const id = await book(c, { roomId: "A2-001", inMin: 20, simulate: { buildingClosed: true, poorAir: true, airStillPoor: true } });
      await completeTask("C_manual", byBooking(id), { cleaningDone: true, operatorNotes: "Cleaned with the trolley" });
    },
    expect: ["C_robotRoute", "C_toHuman", "C_manual", "B_uvOn", "B_finalMeasure", "S_warning", "S_ready", "L_endReady"],
    absent: ["C_fleet", "C_selectRobot", "R_clean"],
  },
  {
    id: "S10", title: "No robot available in the site -> human operator",
    run: async (c) => {
      const id = await book(c, { roomId: "B1-001", inMin: 20, simulate: { noRobotAvailable: true } });
      await completeTask("C_manual", byBooking(id), { cleaningDone: true });
    },
    expect: ["C_robotStatus", "C_selectRobot", "C_robotAvailable", "C_toHuman", "C_manual", "S_ready", "L_endReady"],
    absent: ["C_departure", "R_clean"],
  },
  {
    id: "S11", title: "Corridor closed -> robot takes a longer route",
    run: async (c) => { await book(c, { roomId: "B1-101", inMin: 30, simulate: { corridorClosed: true } }); },
    expect: ["B_route", "R_travel", "R_clean", "S_ready", "L_endReady"],
    absent: ["C_manual"],
  },
  {
    id: "S12", title: "Lecturer cancels while the robot is waiting to leave -> preparation stopped everywhere",
    run: async (c) => {
      const id = await book(c, { roomId: "A2-101", inMin: 120 });
      await poll("cleaning order", async () => ((await instancesWith("bookingId", id)).length >= 4 ? true : undefined));
      await sleep(3000);
      await manage(c, "CANCEL");
    },
    expect: ["L_sendCancel", "L_endCancelled", "ES_release", "ES_started", "ES_sendCancel", "ES_end", "CE_recall", "CE_end", "BE_stop", "BE_end"],
    absent: ["C_sendJob", "R_travel", "S_ready", "L_outcome"],
  },
  {
    id: "S13", title: "Lecturer modifies the booking; new booking: object found, no answer within the deadline -> lost and found",
    run: async (c) => {
      await book(c, { roomId: "A2-001", inMin: 150 });
      await sleep(3000);
      await manage(c, "MODIFY");
      const id = await book(c, { roomId: "A1-001", inMin: 60, simulate: { objectFound: true } });
      await completeTask("F_lostFound", byBooking(id), { storageLocation: "Lost and found desk, building A1" });
      // The lecturer answers too late: the office is no longer waiting for the answer.
      await completeTask("LF_decide", byRoom("A1-001"), { willCollect: true });
    },
    expect: ["L_sendCancel", "L_modify", "ES_release", "ES_end", "R_report", "F_timer", "F_lostFound", "F_endLost", "L_endReady"],
    absent: ["F_answer", "F_handOver"],
  },
  {
    id: "S14", title: "Robot breaks down while cleaning -> recall + maintenance, human operator finishes",
    run: async (c) => {
      const id = await book(c, { roomId: "B1-001", inMin: 70, simulate: { robotFailure: true } });
      await completeTask("C_manual", byBooking(id), { cleaningDone: true });
    },
    expect: ["R_travel", "R_failure", "R_sendFailure", "R_endFailed", "C_jobOk", "C_failMerge", "C_recall", "C_toHuman", "C_manual", "S_ready", "L_endReady"],
    absent: ["R_return", "R_sendReport", "C_timeout"],
  },
  {
    id: "S15", title: "Robot loses connection -> job timeout, recall, human operator",
    run: async (c) => {
      const id = await book(c, { roomId: "A1-102", inMin: 90, simulate: { robotTimeout: true } });
      await completeTask("C_manual", byBooking(id), { cleaningDone: true });
    },
    // J_travel is interrupted by the timeout, so it ends TERMINATED, not COMPLETED
    expect: ["C_sendJob", "R_start", "C_timeout", "C_failMerge", "C_recall", "R_recallStart", "R_recallReturn", "R_recallEnd", "C_manual", "S_ready", "L_endReady"],
    absent: ["R_clean", "R_failure", "C_jobOk"],
  },
  {
    id: "S16", title: "Lecturer cancels while the robot is travelling -> robot job cancelled, robot back to base",
    run: async (c) => {
      const id = await book(c, { roomId: "B1-101", inMin: 90 });
      await poll("robot on its way", async () => {
        for (const k of await instancesWith("bookingId", id)) {
          const r: any = await client.searchProcessInstances({ filter: { processInstanceKey: k, processDefinitionId: "Process_CleaningRobot", state: "ACTIVE" } } as any, NOW);
          if (r.items?.length) return true;
        }
        return undefined;
      });
      await manage(c, "CANCEL");
    },
    expect: ["ES_sendCancel", "CE_recall", "R_start", "R_cancelStart", "R_cancelReturn", "R_cancelEnd", "BE_stop", "L_endCancelled"],
    absent: ["R_sendReport", "S_ready", "L_outcome"],
  },
];

// ------------------------------------------------------------------ Checks
async function instancesOf(ctx: Ctx): Promise<any[]> {
  const keys = new Set<string>([ctx.lecturerKey]);
  for (const b of ctx.bookingIds) for (const k of await instancesWith("bookingId", b)) keys.add(k);
  // found-object instances of the lecturer carry the object id, not the booking id
  for (const k of [...keys]) {
    const r: any = await client.searchVariables({ filter: { processInstanceKey: k, name: "objectId" } } as any, NOW);
    for (const v of r.items ?? []) for (const k2 of await instancesWith("objectId", JSON.parse(v.value))) keys.add(k2);
  }
  const out = [];
  for (const k of keys) {
    const r: any = await client.searchProcessInstances({ filter: { processInstanceKey: k } } as any, NOW);
    if (r.items?.[0]) out.push(r.items[0]);
  }
  return out;
}

async function elementsOf(processInstanceKey: string): Promise<{ done: Set<string>; active: string[] }> {
  const done = new Set<string>(); const active: string[] = [];
  let after: string | undefined;
  do {
    const r: any = await client.searchElementInstances({ filter: { processInstanceKey }, page: { limit: 200, ...(after ? { after } : {}) } } as any, NOW);
    for (const e of r.items ?? []) (e.state === "ACTIVE" ? active.push(e.elementId) : e.state === "COMPLETED" && done.add(e.elementId));
    after = (r.items ?? []).length === 200 ? r.page?.endCursor : undefined;
  } while (after);
  return { done, active };
}

async function check(s: Scenario, ctx: Ctx, error?: string) {
  const lines: string[] = [];
  let ok = !error;
  if (error) lines.push(`   driver error: ${error}`);
  const instances = await instancesOf(ctx);
  const done = new Set<string>();
  for (const pi of instances) {
    const el = await elementsOf(String(pi.processInstanceKey));
    el.done.forEach((e) => done.add(e));
    const bad = pi.state !== "COMPLETED" || pi.hasIncident;
    if (bad) ok = false;
    lines.push(`   ${pi.processDefinitionId.replace("Process_", "").padEnd(24)} ${pi.state}${pi.hasIncident ? " INCIDENT" : ""}${el.active.length ? ` (still at ${el.active.join(", ")})` : ""}`);
  }
  const missing = s.expect.filter((e) => !done.has(e));
  const unexpected = (s.absent ?? []).filter((e) => done.has(e));
  if (missing.length) { ok = false; lines.push(`   MISSING:    ${missing.join(", ")}`); }
  if (unexpected.length) { ok = false; lines.push(`   UNEXPECTED: ${unexpected.join(", ")}`); }
  const vars: string[] = [];
  for (const name of SHOW) {
    for (const pi of instances) {
      const r: any = await client.searchVariables({ filter: { processInstanceKey: pi.processInstanceKey, name } } as any, NOW);
      const v = r.items?.[0];
      if (v && !vars.some((x) => x.startsWith(`${name}=`))) vars.push(`${name}=${v.value}`);
    }
  }
  const prog: any = instances.length ? await Promise.all(instances.map((pi) =>
    client.searchVariables({ filter: { processInstanceKey: pi.processInstanceKey, name: "programDecision" } } as any, NOW))) : [];
  const pd = prog.flatMap((r: any) => r.items ?? [])[0];
  if (pd) vars.push(`program=${JSON.parse(pd.value).cleaningProgram}`);
  if (vars.length) lines.push(`   ${vars.join("  ")}`);
  for (const n of ctx.notes) lines.push(`   ${n}`);
  console.log(`${ok ? "PASS" : "FAIL"} ${s.id} ${s.title}\n   bookings: ${ctx.bookingIds.join(", ")}\n${lines.join("\n")}`);
  return ok;
}

// ------------------------------------------------------------------ Main
const only = process.argv.slice(2).filter((a) => /^S\d+$/.test(a));
const selected = scenarios.filter((s) => !only.length || only.includes(s.id));

registerPublishMessage();
registerOfficeWorkers();
registerCleaningWorkers();
registerRobotWorkers();
registerBuildingWorkers();
await sleep(1000);
console.log(`Running ${selected.length} scenario(s) in parallel...`);
const startedAt = new Date().toISOString();

const results = await Promise.all(selected.map(async (s) => {
  const ctx: Ctx = { lecturerKey: "", bookingIds: [], roomIds: [], notes: [] };
  let error: string | undefined;
  try { await s.run(ctx); } catch (e) { error = e instanceof Error ? e.message : String(e); }
  return { s, ctx, error };
}));

// wait until every instance started by the scenarios has ended
await poll("all process instances to end", async () => {
  const r: any = await client.searchProcessInstances({ filter: { state: "ACTIVE", startDate: { $gte: startedAt } } } as any, NOW);
  const left = (r.items ?? []).filter((p: any) => PROCESSES.includes(p.processDefinitionId));
  return left.length ? undefined : true;
}, 300_000).catch((e) => console.log(e.message));
await sleep(3000); // let Operate data catch up

let passed = 0;
for (const { s, ctx, error } of results) if (await check(s, ctx, error)) passed++;
const inc: any = await client.searchIncidents({ filter: { state: "ACTIVE", creationTime: { $gte: startedAt } } } as any, NOW);
for (const i of inc.items ?? []) console.log(`INCIDENT ${i.processDefinitionId} ${i.elementId}: ${i.errorMessage}`);
console.log(`\n${passed}/${results.length} scenarios passed`);
process.exit(passed === results.length ? 0 : 1);
