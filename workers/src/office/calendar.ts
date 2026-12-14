// Booking calendar of the Room Booking Office (data store "Booking calendar" in the BPMN model).
// It is kept in memory and seeded at start-up with bookings relative to the current time,
// so that the flexibility scenarios can be reproduced at any moment.

export type BookingStatus = "CONFIRMED" | "READY" | "NOT_CLEANED" | "CANCELLED";

export interface Booking {
  bookingId: string;
  roomId: string;
  lecturerName: string;
  start: Date;
  end: Date;
  attendees: number;
  status: BookingStatus;
}

const MIN = 60_000;
const now = Date.now();
/** Time the calendar was seeded: the seed bookings are relative to it. */
export const seededAt = now;

export const calendar: Booking[] = [
  // Room A1-101 is busy right now: a request overlapping it gets alternative rooms.
  { bookingId: "SEED-1", roomId: "A1-101", lecturerName: "Prof. Bianchi", start: new Date(now - 30 * MIN), end: new Date(now + 60 * MIN), attendees: 90, status: "READY" },
  // Room A1-102 is free in 15 minutes: a lesson right after it leaves little time (short program).
  { bookingId: "SEED-2", roomId: "A1-102", lecturerName: "Prof. Verdi", start: new Date(now - 60 * MIN), end: new Date(now + 15 * MIN), attendees: 35, status: "READY" },
  // Room A1-201 has just hosted a crowded lesson: poor air quality, possible forgotten objects.
  { bookingId: "SEED-3", roomId: "A1-201", lecturerName: "Prof. Neri", start: new Date(now - 120 * MIN), end: new Date(now - 10 * MIN), attendees: 115, status: "READY" },
];

export function find(bookingId: string): Booking | undefined {
  return calendar.find((b) => b.bookingId === bookingId);
}

export function isActive(b: Booking): boolean {
  return b.status !== "CANCELLED";
}

export function overlaps(roomId: string, start: Date, end: Date, ignoreBookingId?: string): Booking | undefined {
  return calendar.find((b) => isActive(b) && b.roomId === roomId && b.bookingId !== ignoreBookingId && b.start < end && start < b.end);
}

/** Last active booking of the room that ends before `before`. */
export function previousBooking(roomId: string, before: Date, ignoreBookingId?: string): Booking | undefined {
  return calendar
    .filter((b) => isActive(b) && b.roomId === roomId && b.bookingId !== ignoreBookingId && b.end <= before)
    .sort((a, b) => b.end.getTime() - a.end.getTime())[0];
}
