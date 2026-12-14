// Room Booking Office: the digital platform that receives the booking requests and
// coordinates the cleaning service and the building management.
import { ROOMS, SAFETY_MARGIN_MIN, cleaningMinutes, room, roomLabel, siteOf } from "../campus.js";
import { CHOICE_DEADLINE, OBJECT_ANSWER_DEADLINE, client, inSimMinutes, isoSeconds, log, round1, SECONDS_PER_SIM_MINUTE, sim, worker } from "../util.js";
import { calendar, find, overlaps, previousBooking } from "./calendar.js";

const ORG = "office";
const MIN = 60_000;

function slot(vars: any): { start: Date; end: Date } {
  const start = new Date(vars.lessonStart);
  if (Number.isNaN(start.getTime())) throw new Error(`Invalid lesson start: ${vars.lessonStart}`);
  const end = new Date(start.getTime() + Number(vars.durationMinutes ?? 120) * MIN);
  return { start, end };
}

export function registerOfficeWorkers() {
  worker(ORG, "check-room-availability", (v) => {
    const { start, end } = slot(v);
    const conflict = overlaps(v.roomId, start, end, v.bookingId);
    const tooSmall = room(v.roomId).capacity < Number(v.attendees ?? 0);
    const roomAvailable = !conflict && !tooSmall;
    log(ORG, `${v.bookingId}: room ${v.roomId} ${roomAvailable ? "is free" : conflict ? `is busy (${conflict.lecturerName})` : "is too small"}`);
    return { roomAvailable, roomLabel: roomLabel(v.roomId) };
  });

  // Candidate rooms: same site, enough seats. Each one is then checked by a multi-instance task.
  worker(ORG, "find-candidate-rooms", (v) => {
    const site = siteOf(v.roomId);
    const candidateRooms = Object.values(ROOMS)
      .filter((r) => r.id !== v.roomId && siteOf(r.id) === site && r.capacity >= Number(v.attendees ?? 0))
      .map((r) => r.id);
    log(ORG, `${v.bookingId}: ${candidateRooms.length} candidate room(s) in site ${site}: ${candidateRooms.join(", ")}`);
    return { candidateRooms, choiceDeadline: CHOICE_DEADLINE };
  });

  // Multi-instance: one job per candidate room (variable candidateRoom), run in parallel.
  worker(ORG, "check-candidate-room", (v) => {
    const { start, end } = slot(v);
    const conflict = overlaps(v.candidateRoom, start, end, v.bookingId);
    log(ORG, `${v.bookingId}: candidate ${v.candidateRoom} ${conflict ? "busy" : "free"}`);
    return { candidateResult: { roomId: v.candidateRoom, label: roomLabel(v.candidateRoom), free: !conflict } };
  });

  worker(ORG, "register-booking", (v) => {
    const { start, end } = slot(v);
    calendar.push({ bookingId: v.bookingId, roomId: v.roomId, lecturerName: v.lecturerName ?? "Lecturer", start, end, attendees: Number(v.attendees ?? 0), status: "CONFIRMED" });
    log(ORG, `${v.bookingId}: booking registered for ${v.roomId} at ${start.toLocaleString("it-IT")}`);
    return { roomLabel: roomLabel(v.roomId) };
  });

  // Script task "Compute available time window"
  worker(ORG, "compute-time-window", (v) => {
    const { start } = slot(v);
    const now = Date.now();
    const readyBy = start.getTime() - SAFETY_MARGIN_MIN * MIN;
    const prev = previousBooking(v.roomId, start, v.bookingId);
    const roomFreeAt = Math.max(now, prev ? prev.end.getTime() : now);
    const minutesToReady = round1((readyBy - now) / MIN);
    const minutesToRoomFree = round1((roomFreeAt - now) / MIN);
    const minutes = cleaningMinutes(v.roomId);
    const r = room(v.roomId);
    log(ORG, `${v.bookingId}: ${round1(minutesToReady - minutesToRoomFree)} min available before the lesson` +
      (prev ? ` (previous lesson in the room ends ${prev.end.toLocaleTimeString("it-IT")})` : ""));
    return {
      minutesToReady,
      minutesToRoomFree,
      availableMinutes: round1(minutesToReady - minutesToRoomFree),
      standardCleaningMinutes: minutes.standard,
      shortCleaningMinutes: minutes.short,
      roomCapacity: r.capacity,
      previousAttendees: prev?.attendees ?? 0,
      readyAt: inSimMinutes(minutesToReady),
    };
  });

  // Send task "Request air monitoring": computes when monitoring starts and when the UV must stop.
  worker(ORG, "send-air-monitoring-request", async (v) => {
    const cleaning = Number(v.programDecision?.cleaningMinutes ?? 0);
    const monitoringStartAt = inSimMinutes(Math.max(0, v.minutesToReady - cleaning));
    const recirculationStopAt = inSimMinutes(v.minutesToReady);
    await client.publishMessage({
      name: "AirMonitoringRequest",
      correlationKey: "",
      timeToLive: 60 * 60_000,
      variables: {
        bookingId: v.bookingId, roomId: v.roomId, monitoringStartAt, recirculationStopAt,
        previousAttendees: v.previousAttendees, roomCapacity: v.roomCapacity, simulate: sim(v),
      },
    });
    log(ORG, `${v.bookingId}: air monitoring requested (UV must stop at ${new Date(recirculationStopAt).toLocaleTimeString("it-IT")})`);
    return { preparationStarted: true };
  });

  // Send task "Send cleaning order": computes the departure time of the robot.
  worker(ORG, "send-cleaning-order", async (v) => {
    const cleaning = Number(v.programDecision.cleaningMinutes);
    const travel = Number(v.travelMinutes ?? 0);
    const departureMin = Math.max(0, v.minutesToReady - cleaning - travel);
    const departureAt = inSimMinutes(departureMin);
    const jobTimeout = isoSeconds((travel + cleaning) * SECONDS_PER_SIM_MINUTE * 2 + 20);
    await client.publishMessage({
      name: "CleaningOrder",
      correlationKey: "",
      timeToLive: 60 * 60_000,
      variables: {
        bookingId: v.bookingId, roomId: v.roomId, cleaningProgram: v.programDecision.cleaningProgram,
        cleaningMinutes: cleaning, travelMinutes: travel, robotReachable: v.robotReachable, route: v.route,
        departureAt, readyAt: v.readyAt, jobTimeout, simulate: sim(v),
      },
    });
    log(ORG, `${v.bookingId}: cleaning order sent (${v.programDecision.cleaningProgram}, ${cleaning} min, robot leaves in ${round1(departureMin)} sim min)`);
    return { preparationStarted: true, departureAt };
  });

  worker(ORG, "mark-room-not-cleaned", (v) => {
    const b = find(v.bookingId);
    if (b) b.status = "NOT_CLEANED";
    log(ORG, `${v.bookingId}: not enough time to clean room ${v.roomId}`);
    return { preparationOutcome: "NOT_CLEANED", cleanedBy: null, airQualityGood: null };
  });

  worker(ORG, "report-air-warning", (v) => {
    log(ORG, `${v.bookingId}: WARNING air quality in ${v.roomId} still poor (CO2 ${v.co2ppm} ppm)`);
    return { airWarningReported: true };
  });

  worker(ORG, "mark-room-ready", (v) => {
    const b = find(v.bookingId);
    if (b) b.status = "READY";
    log(ORG, `${v.bookingId}: room ${v.roomId} READY (cleaned by ${v.cleanedBy})`);
    return { preparationOutcome: "READY" };
  });

  worker(ORG, "release-room-slot", (v) => {
    const b = find(v.bookingId);
    if (b) b.status = "CANCELLED";
    log(ORG, `${v.bookingId}: booking cancelled, room slot released`);
    return {};
  });

  worker(ORG, "identify-previous-lecturer", (v) => {
    const current = find(v.bookingId);
    const before = current ? current.start : new Date();
    const prev = previousBooking(v.roomId, before, v.bookingId);
    const objectId = `OBJ-${Date.now().toString(36).toUpperCase()}`;
    log(ORG, `${objectId}: "${v.objectDescription}" found in ${v.roomId}, previous lecturer: ${prev?.lecturerName ?? "unknown"}`);
    return {
      objectId,
      previousLecturer: prev?.lecturerName ?? "unknown",
      previousBookingId: prev?.bookingId ?? null,
      answerDeadline: OBJECT_ANSWER_DEADLINE,
    };
  });
}
