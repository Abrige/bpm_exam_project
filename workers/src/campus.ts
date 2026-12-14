// Physical model of the campus (spatial dimension, requirement R4).
// Sites contain buildings, buildings contain floors and rooms. Each site has a robot base
// (charging station) in one of its buildings; robots never leave their site.

export interface Building {
  id: string;
  site: string;
  floors: number;
  elevators: string[];          // elevators usable by robots, in order of preference
  distanceFromBaseM: number;    // path length from the site's robot base to the building entrance
}

export interface Room {
  id: string;
  building: string;
  floor: number;
  areaM2: number;
  capacity: number;
  corridorM: number;            // path length from the building entrance (or elevator) to the room door
}

export interface Robot {
  id: string;
  site: string;
  batteryPct: number;
}

export const SITES: Record<string, string> = {
  A: "Site A (Science)",
  B: "Site B (Humanities)",
};

export const BUILDINGS: Record<string, Building> = {
  A1: { id: "A1", site: "A", floors: 3, elevators: ["A1-E1", "A1-E2"], distanceFromBaseM: 0 },
  A2: { id: "A2", site: "A", floors: 2, elevators: ["A2-E1"], distanceFromBaseM: 120 },
  B1: { id: "B1", site: "B", floors: 2, elevators: ["B1-E1"], distanceFromBaseM: 0 },
};

export const ROOMS: Record<string, Room> = {
  "A1-001": { id: "A1-001", building: "A1", floor: 0, areaM2: 80, capacity: 60, corridorM: 40 },
  "A1-101": { id: "A1-101", building: "A1", floor: 1, areaM2: 120, capacity: 100, corridorM: 60 },
  "A1-102": { id: "A1-102", building: "A1", floor: 1, areaM2: 60, capacity: 40, corridorM: 35 },
  "A1-201": { id: "A1-201", building: "A1", floor: 2, areaM2: 150, capacity: 120, corridorM: 70 },
  "A2-001": { id: "A2-001", building: "A2", floor: 0, areaM2: 70, capacity: 50, corridorM: 30 },
  "A2-101": { id: "A2-101", building: "A2", floor: 1, areaM2: 90, capacity: 70, corridorM: 45 },
  "B1-001": { id: "B1-001", building: "B1", floor: 0, areaM2: 100, capacity: 80, corridorM: 50 },
  "B1-101": { id: "B1-101", building: "B1", floor: 1, areaM2: 80, capacity: 60, corridorM: 40 },
};

export const ROBOTS: Robot[] = [
  { id: "R1", site: "A", batteryPct: 90 },
  { id: "R2", site: "A", batteryPct: 20 },   // low battery: never selected
  { id: "R3", site: "B", batteryPct: 85 },
  { id: "R4", site: "A", batteryPct: 75 },
  { id: "R5", site: "A", batteryPct: 60 },
  { id: "R6", site: "B", batteryPct: 95 },
];

// Robot and operator characteristics
export const ROBOT_SPEED_M_PER_MIN = 30;     // 0.5 m/s
export const ELEVATOR_RIDE_MIN = 1;
export const ALTERNATIVE_ELEVATOR_DETOUR_M = 40;
export const CORRIDOR_DETOUR_FACTOR = 1.5;
export const HUMAN_SPEED_M_PER_MIN = 70;
export const MIN_ROBOT_BATTERY_PCT = 30;

// Cleaning programs: minutes per 10 m2
export const STANDARD_MIN_PER_10M2 = 1.5;
export const SHORT_MIN_PER_10M2 = 0.6;

// The room must be ready this many minutes before the lesson starts
export const SAFETY_MARGIN_MIN = 10;

export function room(id: string): Room {
  const r = ROOMS[id];
  if (!r) throw new Error(`Unknown room ${id}`);
  return r;
}

export function siteOf(roomId: string): string {
  return BUILDINGS[room(roomId).building]!.site;
}

export function roomLabel(roomId: string): string {
  const r = room(roomId);
  const floor = r.floor === 0 ? "ground floor" : `floor ${r.floor}`;
  return `${SITES[siteOf(roomId)]} - Building ${r.building} - Room ${r.id} (${floor}, ${r.capacity} seats)`;
}

export function cleaningMinutes(roomId: string): { standard: number; short: number } {
  const area = room(roomId).areaM2;
  return {
    standard: Math.ceil((area / 10) * STANDARD_MIN_PER_10M2),
    short: Math.max(3, Math.ceil((area / 10) * SHORT_MIN_PER_10M2)),
  };
}
