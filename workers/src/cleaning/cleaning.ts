// Robotic Cleaning Service: fleet manager (software) and cleaning robots.
import { MIN_ROBOT_BATTERY_PCT, ROBOTS, siteOf } from "../campus.js";
import { BpmnError, IgnoreJob, log, simMinutesToMs, sim, sleep, worker } from "../util.js";

const ORG = "cleaning";

interface Reservation { robotId: string; bookingId: string; from: number; to: number }
const reservations: Reservation[] = [];
const maintenance = new Set<string>();

function release(bookingId: string) {
  for (let i = reservations.length - 1; i >= 0; i--) {
    if (reservations[i]!.bookingId === bookingId) reservations.splice(i, 1);
  }
}

export function registerCleaningWorkers() {
  worker(ORG, "select-robot", (v) => {
    const from = new Date(v.departureAt).getTime();
    const to = new Date(v.readyAt).getTime();
    const site = siteOf(v.roomId);
    const robot = sim(v).noRobotAvailable ? undefined : ROBOTS.find((r) =>
      r.site === site && r.batteryPct >= MIN_ROBOT_BATTERY_PCT && !maintenance.has(r.id) &&
      !reservations.some((x) => x.robotId === r.id && x.from < to && from < x.to));
    if (!robot) {
      log(ORG, `${v.bookingId}: no robot available in site ${site}`);
      return { robotAvailable: false, robotId: null };
    }
    reservations.push({ robotId: robot.id, bookingId: v.bookingId, from, to });
    log(ORG, `${v.bookingId}: robot ${robot.id} assigned, departure at ${new Date(from).toLocaleTimeString("it-IT")}`);
    return { robotAvailable: true, robotId: robot.id };
  });

  worker(ORG, "robot-travel", async (v) => {
    log(ORG, `${v.robotId}: leaving the base to ${v.roomId} (${v.travelMinutes} min, route: ${(v.route ?? []).join(" > ")})`);
    if (sim(v).robotTimeout) {
      await sleep(simMinutesToMs(Number(v.travelMinutes) + Number(v.cleaningMinutes)) * 10);
      throw new IgnoreJob(`robot ${v.robotId} lost connection`);
    }
    await sleep(simMinutesToMs(Number(v.travelMinutes)));
    log(ORG, `${v.robotId}: arrived in ${v.roomId}`);
    return {};
  });

  worker(ORG, "robot-clean", async (v) => {
    const half = simMinutesToMs(Number(v.cleaningMinutes)) / 2;
    await sleep(half);
    if (sim(v).robotFailure) throw new BpmnError("ROBOT_FAILURE", `robot ${v.robotId} is stuck in ${v.roomId}`);
    await sleep(half);
    const objectFound = Boolean(sim(v).objectFound);
    log(ORG, `${v.robotId}: ${v.cleaningProgram} cleaning of ${v.roomId} done${objectFound ? ", camera detected a forgotten object" : ""}`);
    return objectFound ? { objectFound, objectDescription: "Black umbrella and a USB stick under desk 12" } : { objectFound };
  });

  worker(ORG, "robot-return-to-base", (v) => {
    release(v.bookingId);
    log(ORG, `${v.robotId}: back to the base`);
    return { cleanedBy: `ROBOT ${v.robotId}` };
  });

  worker(ORG, "recall-robot", (v) => {
    release(v.bookingId);
    if (v.robotId) {
      if (sim(v).robotFailure || sim(v).robotTimeout) maintenance.add(v.robotId);
      log(ORG, `${v.robotId}: recalled to the base${maintenance.has(v.robotId) ? ", maintenance requested" : ""}`);
    } else {
      log(ORG, `${v.bookingId}: preparation cancelled, no robot was assigned`);
    }
    return {};
  });
}
