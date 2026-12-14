// Cleaning Service: fleet manager (software). The robots are a separate participant (see ../robot/).
import { MIN_ROBOT_BATTERY_PCT, ROBOTS, siteOf } from "../campus.js";
import { client, log, sim, worker } from "../util.js";
import { inMaintenance, isReserved, release, reserve, sendToMaintenance } from "./fleet.js";

const ORG = "fleet";

export function registerCleaningWorkers() {
  worker(ORG, "get-site-robots", (v) => {
    const site = siteOf(v.roomId);
    const siteRobots = ROBOTS.filter((r) => r.site === site).map((r) => r.id);
    log(ORG, `${v.bookingId}: robots of site ${site}: ${siteRobots.join(", ")}`);
    return { siteRobots };
  });

  // Multi-instance: one job per robot of the site (variable candidateRobot), run in parallel.
  worker(ORG, "check-robot-status", (v) => {
    const robot = ROBOTS.find((r) => r.id === v.candidateRobot)!;
    const from = new Date(v.departureAt).getTime();
    const to = new Date(v.readyAt).getTime();
    let reason = "";
    if (sim(v).noRobotAvailable) reason = "busy (simulated)";
    else if (inMaintenance(robot.id)) reason = "in maintenance";
    else if (robot.batteryPct < MIN_ROBOT_BATTERY_PCT) reason = `battery ${robot.batteryPct}%`;
    else if (isReserved(robot.id, from, to)) reason = "already reserved";
    log(ORG, `${v.bookingId}: robot ${robot.id} ${reason ? `not available (${reason})` : `available, battery ${robot.batteryPct}%`}`);
    return { robotStatus: { robotId: robot.id, batteryPct: robot.batteryPct, available: !reason, reason } };
  });

  worker(ORG, "select-robot", (v) => {
    const best = (v.robotStatuses ?? [])
      .filter((s: any) => s?.available)
      .sort((a: any, b: any) => b.batteryPct - a.batteryPct)[0];
    if (!best) {
      log(ORG, `${v.bookingId}: no robot available`);
      return { robotAvailable: false, robotId: null };
    }
    const from = new Date(v.departureAt).getTime();
    reserve(best.robotId, v.bookingId, from, new Date(v.readyAt).getTime());
    log(ORG, `${v.bookingId}: robot ${best.robotId} assigned, departure at ${new Date(from).toLocaleTimeString("it-IT")}`);
    return { robotAvailable: true, robotId: best.robotId };
  });

  // Send task "Recall robot and request maintenance" (robot failed or did not report in time)
  worker(ORG, "recall-robot", async (v) => {
    release(v.bookingId);
    sendToMaintenance(v.robotId);
    await client.publishMessage({ name: "RecallRobot", correlationKey: v.bookingId, timeToLive: 0, variables: {} });
    log(ORG, `${v.bookingId}: robot ${v.robotId} recalled, maintenance requested`);
    return {};
  });

  // Send task "Cancel robot job" (booking cancelled)
  worker(ORG, "cancel-robot-job", async (v) => {
    release(v.bookingId);
    await client.publishMessage({ name: "CancelJob", correlationKey: v.bookingId, timeToLive: 0, variables: {} });
    log(ORG, `${v.bookingId}: cleaning job cancelled${v.robotId ? `, robot ${v.robotId} sent back` : " before a robot left"}`);
    return {};
  });
}
