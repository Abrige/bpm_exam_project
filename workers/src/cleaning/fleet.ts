// Fleet registry kept by the fleet manager: which robot is reserved for which cleaning job,
// and which robots are waiting for maintenance. The robots update it when they are back at the base.

interface Reservation { robotId: string; bookingId: string; from: number; to: number }

const reservations: Reservation[] = [];
const maintenance = new Set<string>();

export function reserve(robotId: string, bookingId: string, from: number, to: number) {
  reservations.push({ robotId, bookingId, from, to });
}

export function isReserved(robotId: string, from: number, to: number): boolean {
  return reservations.some((x) => x.robotId === robotId && x.from < to && from < x.to);
}

/** Frees the robot reserved for a booking (job done, cancelled or recalled). */
export function release(bookingId: string) {
  for (let i = reservations.length - 1; i >= 0; i--) {
    if (reservations[i]!.bookingId === bookingId) reservations.splice(i, 1);
  }
}

export function sendToMaintenance(robotId: string) {
  maintenance.add(robotId);
}

export function inMaintenance(robotId: string): boolean {
  return maintenance.has(robotId);
}
