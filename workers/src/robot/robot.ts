// Cleaning Robot: one process instance per cleaning job, started by the fleet manager.
// The robot is simulated: travelling and cleaning take (compressed) time, failures are triggered by `simulate`.
import { release } from "../cleaning/fleet.js";
import { BpmnError, IgnoreJob, log, simMinutesToMs, sim, sleep, worker } from "../util.js";

const ORG = "robot";

export function registerRobotWorkers() {
  worker(ORG, "robot-travel", async (v) => {
    log(ORG, `${v.robotId}: leaving the base to ${v.roomId} (${v.travelMinutes} min, route: ${(v.route ?? []).join(" > ")})`);
    if (sim(v).robotTimeout) {
      // lost connection: the robot never answers, the fleet manager's timeout recalls it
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
    return {
      cleanedBy: `ROBOT ${v.robotId}`,
      objectFound,
      ...(objectFound ? { objectDescription: "Black umbrella and a USB stick under desk 12" } : {}),
    };
  });

  // Used by "Return to base", "Return to base for maintenance" and "Stop job and return to base"
  worker(ORG, "robot-return-to-base", (v, _h, job) => {
    release(v.bookingId);
    log(ORG, `${v.robotId}: back to the base (${job.elementId})`);
    return {};
  });
}
