// Building Management: access control, robot routes (campus map) and air quality / UV module.
import {
  ALTERNATIVE_ELEVATOR_DETOUR_M, BUILDINGS, CORRIDOR_DETOUR_FACTOR, ELEVATOR_RIDE_MIN, HUMAN_SPEED_M_PER_MIN,
  ROBOT_SPEED_M_PER_MIN, room,
} from "../campus.js";
import { log, sim, worker } from "../util.js";

const ORG = "building";
const CO2_THRESHOLD_PPM = 1000;

export function registerBuildingWorkers() {
  worker(ORG, "check-building-access", (v) => {
    const r = room(v.roomId);
    const b = BUILDINGS[r.building]!;
    const s = sim(v);
    const elevatorsOut = s.elevatorOutOfOrder ? [b.elevators[0]!] : [];
    const accessIssues: string[] = [];
    if (s.buildingClosed) accessIssues.push(`Building ${b.id} closed to robots`);
    for (const e of elevatorsOut) accessIssues.push(`Elevator ${e} out of order`);
    if (s.corridorClosed) accessIssues.push(`Corridor to ${r.id} closed for maintenance`);
    log(ORG, `${v.bookingId}: access status of building ${b.id}: ${accessIssues.length ? accessIssues.join("; ") : "no restrictions"}`);
    return { accessIssues, elevatorsOut, corridorClosed: Boolean(s.corridorClosed), buildingClosed: Boolean(s.buildingClosed) };
  });

  worker(ORG, "compute-robot-route", (v) => {
    const r = room(v.roomId);
    const b = BUILDINGS[r.building]!;
    const usableElevators = b.elevators.filter((e) => !(v.elevatorsOut ?? []).includes(e));
    let lengthM = b.distanceFromBaseM + r.corridorM;
    let status: "NORMAL" | "ALTERNATIVE" | "NO_ROBOT_ROUTE" = "NORMAL";
    const route = [`Robot base (site ${b.site})`];
    if (b.distanceFromBaseM > 0) route.push(`Building ${b.id} entrance`);

    if (v.buildingClosed) status = "NO_ROBOT_ROUTE";
    if (r.floor > 0 && status !== "NO_ROBOT_ROUTE") {
      if (usableElevators.length === 0) status = "NO_ROBOT_ROUTE";
      else {
        if (usableElevators[0] !== b.elevators[0]) { status = "ALTERNATIVE"; lengthM += ALTERNATIVE_ELEVATOR_DETOUR_M; }
        route.push(`Elevator ${usableElevators[0]} to floor ${r.floor}`);
      }
    }
    if (v.corridorClosed && status !== "NO_ROBOT_ROUTE") { status = "ALTERNATIVE"; lengthM *= CORRIDOR_DETOUR_FACTOR; route.push("Detour (corridor closed)"); }
    route.push(`Room ${r.id}`);

    const robotReachable = status !== "NO_ROBOT_ROUTE";
    const travelMinutes = robotReachable
      ? Math.ceil(lengthM / ROBOT_SPEED_M_PER_MIN + (r.floor > 0 ? ELEVATOR_RIDE_MIN : 0))
      : Math.ceil((b.distanceFromBaseM + r.corridorM) / HUMAN_SPEED_M_PER_MIN + r.floor); // operator on foot, stairs
    log(ORG, `${v.bookingId}: route to ${r.id}: ${status}, ${Math.round(lengthM)} m, ${travelMinutes} min`);
    return { routeStatus: status, robotReachable, travelMinutes, route: robotReachable ? route : [] };
  });

  worker(ORG, "measure-air-quality", (v) => {
    const s = sim(v);
    let co2ppm: number;
    if (v.uvUsed) co2ppm = s.airStillPoor ? 1150 : 620;
    else if (s.poorAir) co2ppm = 1600;
    else co2ppm = Math.round(420 + 1300 * (Number(v.previousAttendees ?? 0) / Number(v.roomCapacity ?? 1)));
    const airQualityGood = co2ppm < CO2_THRESHOLD_PPM;
    log(ORG, `${v.bookingId}: ${v.uvUsed ? "final " : ""}air quality in ${v.roomId}: CO2 ${co2ppm} ppm (${airQualityGood ? "good" : "poor"})`);
    return { co2ppm, airQualityGood };
  });

  worker(ORG, "start-uv-recirculation", (v) => {
    log(ORG, `${v.bookingId}: UV recirculation ON in ${v.roomId} (stops at ${new Date(v.recirculationStopAt).toLocaleTimeString("it-IT")})`);
    return { uvUsed: true, uvRunning: true };
  });

  worker(ORG, "stop-uv-recirculation", (v) => {
    log(ORG, `${v.bookingId}: UV recirculation OFF in ${v.roomId}`);
    return { uvRunning: false };
  });
}
