// Starts a Lecturer process instance with the booking form already filled in.
//
//   npm run start-booking -- --room A1-001 --in 90 --duration 60 --attendees 30 --sim robotFailure,objectFound [--auto]
//
//   --room       room id (A1-001, A1-101, A1-102, A1-201, A2-001, A2-101, B1-001, B1-101)
//   --in         minutes from now to the start of the lesson (default 90)
//   --duration   lesson length in minutes (default 90)
//   --attendees  expected attendees (default 30)
//   --sim        comma-separated flexibility scenarios: elevatorOutOfOrder, corridorClosed, buildingClosed,
//                noRobotAvailable, robotFailure, robotTimeout, objectFound, poorAir, airStillPoor
//   --auto       also submit the booking form (otherwise complete it in Tasklist)
import { client } from "./util.js";

const args = process.argv.slice(2);
const opt = (name: string, def?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};

const minutesFromNow = Number(opt("in", "90"));
const start = new Date(Date.now() + minutesFromNow * 60_000);
start.setSeconds(0, 0);
const simulate = Object.fromEntries((opt("sim", "") ?? "").split(",").filter(Boolean).map((k) => [k, true]));
const variables = {
  lecturerName: opt("lecturer", "Prof. Rossi"),
  roomId: opt("room", "A1-001"),
  lessonStart: start.toISOString(),
  durationMinutes: Number(opt("duration", "90")),
  attendees: Number(opt("attendees", "30")),
  simulate,
};

const instance: any = await client.createProcessInstance({ processDefinitionId: "Process_Lecturer", variables } as any);
console.log(`Lecturer process started: ${instance.processInstanceKey}`);
console.log(variables);

if (args.includes("--auto")) {
  const tasks: any = await client.searchUserTasks(
    { filter: { processInstanceKey: instance.processInstanceKey, state: "CREATED" } } as any,
    { consistency: { waitUpToMs: 15_000, predicate: (r: any) => (r.items ?? []).length > 0 } } as any,
  );
  const task = tasks.items?.[0];
  if (!task) throw new Error("Booking form task not found");
  await client.completeUserTask({ userTaskKey: task.userTaskKey, variables } as any);
  console.log(`Booking form submitted (user task ${task.userTaskKey})`);
}
