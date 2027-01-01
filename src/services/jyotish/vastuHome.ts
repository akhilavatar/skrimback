// -----------------------------------------------------------------------------
// Jyotish Mitra — home Vastu check (Jan 2027, round 1).
//
// The user lays out their flat, house or plot on a 3x3 grid turned to the
// compass (eight directions and the centre, the Brahmasthan), marks boxes
// that are not part of the home (cut corners, L-shapes), and answers a few
// quick questions. This file scores the layout by the classical rules:
//
//   rooms       each part of the home against the direction table (vastu.ts)
//   centre      the Brahmasthan should stay open and light
//   shape       missing corners (a cut north-east matters most)
//   door        which way the main door faces (when given)
//   habits      sleeping head, cooking and working directions
//   plot        which side is higher, which sides have a road
//
// The result is a score out of 100, a band, and one finding per point with
// a simple remedy that never needs demolition and never sells anything.
// All rules are in code: no outside service, nothing stored, nothing logged.
// A guide only: structural changes need a qualified consultant and an engineer.
// -----------------------------------------------------------------------------
import { registerCatalogEntries } from "./textCatalog.js";
import { DIRECTIONS, VASTU, vastuCheck, type Direction } from "./vastu.js";

export const ZONES9 = [...DIRECTIONS, "C"] as const;
export type Zone9 = (typeof ZONES9)[number];
export type RoomId = keyof typeof VASTU;
export const ROOM_IDS = Object.keys(VASTU) as RoomId[];

export type HomeKind = "flat" | "house" | "plot";

export interface HomeHabits {
  /** Which way the head points in bed. */
  sleepHead?: Direction;
  /** Which way the cook faces at the stove. */
  cookFacing?: Direction;
  /** Which way the user faces at their desk. */
  workFacing?: Direction;
}

export interface HomePlot {
  /** The higher side of the plot, or "flat" for level ground. */
  higherSide?: Direction | "flat";
  /** Sides with a road (N, E, S, W). */
  roads?: Direction[];
}

export interface HomeLayout {
  kind: HomeKind;
  /** What sits in each box of the compass grid. */
  cells: Partial<Record<Zone9, RoomId[]>>;
  /** Boxes that are not part of the home (cut corners, L-shapes). Never the centre. */
  missing?: Direction[];
  /** Which way the user faces when walking out of the main door. */
  doorFacing?: Direction;
  habits?: HomeHabits;
  plot?: HomePlot;
  /** Outer length and width in feet (used by the birth-chart fit, round 3). */
  lengthFt?: number;
  widthFt?: number;
}

export type FindingRating = "good" | "fine" | "avoid" | "note";
export type FindingArea = "room" | "centre" | "shape" | "door" | "habit" | "plot";

export interface HomeFinding {
  id: string;
  area: FindingArea;
  zone: Zone9 | null;
  room: RoomId | null;
  rating: FindingRating;
  /** Points taken off the score (0 when nothing is taken off). */
  weight: number;
  /** The explanation text to show. */
  key: string;
  /** A simple remedy (no demolition, nothing to buy), when there is one. */
  remedyKey: string | null;
}

export type HomeBand = "good" | "fairly_good" | "mixed" | "needs_care";

export interface HomeReading {
  score: number;
  band: HomeBand;
  zones: Array<{ zone: Zone9; missing: boolean; rooms: Array<{ room: RoomId; rating: FindingRating }> }>;
  findings: HomeFinding[];
  /** Every text key the app needs for this reading. */
  keys: string[];
}

/** Points off when a part of the home sits in a direction the tradition avoids. */
const ROOM_WEIGHT: Record<string, number> = {
  entrance: 10, kitchen: 10, toilet: 10, master_bedroom: 8, pooja: 6, water_underground: 6, staircase: 5,
  water_overhead: 4, children_bedroom: 4, locker: 3, living: 3, study: 3,
  guest_room: 2, dining: 2, store: 2, open_space: 2, balcony: 2, utility: 2,
};

/** Parts of a home that suit the centre, and heavy or "unclean" parts that don't. */
const CENTRE_GOOD = new Set<string>(["open_space", "living", "dining"]);
const CENTRE_FINE = new Set<string>(["pooja", "balcony", "study", "entrance"]);
const CENTRE_HEAVY: Record<string, number> = {
  toilet: 10, kitchen: 10, staircase: 10, water_underground: 8, water_overhead: 8,
  master_bedroom: 6, children_bedroom: 4, guest_room: 4, store: 4, locker: 4, utility: 4,
};

/** Points off for a missing box (a cut corner or side). */
const CUT_WEIGHT: Record<Direction, number> = { NE: 15, SW: 10, SE: 6, NW: 6, N: 4, E: 4, S: 4, W: 4 };

/** Habits: the directions the tradition prefers. */
const SLEEP_HEAD: { best: Direction[]; avoid: Direction[]; weight: number } = { best: ["S", "E", "SE", "SW"], avoid: ["N", "NE", "NW"], weight: 5 };
const COOK_FACING: { best: Direction[]; avoid: Direction[]; weight: number } = { best: ["E", "NE"], avoid: ["S", "SW"], weight: 3 };
const WORK_FACING: { best: Direction[]; avoid: Direction[]; weight: number } = { best: ["N", "E", "NE"], avoid: ["S", "SW"], weight: 2 };

const BAND_KEYS: HomeBand[] = ["good", "fairly_good", "mixed", "needs_care"];
const HABITS = ["sleep", "cook", "work"] as const;

registerCatalogEntries({ id: "vastu_home", label: "Vastu: check my home" }, [
  { key: "vastu.home.intro", label: "Check my home: how it works", hasTone: false },
  { key: "vastu.home.disclaimer", label: "Check my home: a guide, not a certainty", hasTone: false },
  { key: "vastu.home.privacy", label: "Check my home: your layout stays on your phone", hasTone: false },
  ...BAND_KEYS.map((b) => ({ key: `vastu.home.band.${b}`, label: `Check my home: score band ${b}`, hasTone: false })),
  { key: "vastu.home.centre.good", label: "Centre: open or light use (good)", hasTone: false },
  { key: "vastu.home.centre.fine", label: "Centre: a light room (fine)", hasTone: false },
  { key: "vastu.home.centre.heavy", label: "Centre: a heavy or wet room (avoided)", hasTone: false },
  { key: "vastu.home.centre.empty", label: "Centre: left empty (good)", hasTone: false },
  ...DIRECTIONS.map((d) => ({ key: `vastu.home.cut.${d}`, label: `Shape: the ${d} box is missing`, hasTone: false })),
  { key: "vastu.home.shape.full", label: "Shape: a full square or rectangle", hasTone: false },
  ...HABITS.flatMap((h) => [
    { key: `vastu.home.habit.${h}.good`, label: `Habit (${h}): a preferred direction`, hasTone: false },
    { key: `vastu.home.habit.${h}.fine`, label: `Habit (${h}): an acceptable direction`, hasTone: false },
    { key: `vastu.home.habit.${h}.avoid`, label: `Habit (${h}): an avoided direction`, hasTone: false },
  ]),
  { key: "vastu.home.plot.slope.good", label: "Plot: higher in the south or west (good)", hasTone: false },
  { key: "vastu.home.plot.slope.flat", label: "Plot: level ground", hasTone: false },
  { key: "vastu.home.plot.slope.avoid", label: "Plot: higher in the north or east (avoided)", hasTone: false },
  { key: "vastu.home.plot.roads.good", label: "Plot: a road on the north or east", hasTone: false },
  { key: "vastu.home.plot.roads.fine", label: "Plot: roads only on the south or west", hasTone: false },
  ...ROOM_IDS.map((r) => ({ key: `vastu.remedy.${r}`, label: `Remedy: ${VASTU[r].label} in an avoided direction`, hasTone: false })),
  { key: "vastu.remedy.centre", label: "Remedy: a heavy room in the centre", hasTone: false },
  ...DIRECTIONS.map((d) => ({ key: `vastu.remedy.cut.${d}`, label: `Remedy: the ${d} box is missing`, hasTone: false })),
  ...HABITS.map((h) => ({ key: `vastu.remedy.habit.${h}`, label: `Remedy: ${h} direction`, hasTone: false })),
  { key: "vastu.remedy.slope", label: "Remedy: plot higher in the north or east", hasTone: false },
  { key: "vastu.remedy.roads", label: "Remedy: roads only on the south or west", hasTone: false },
]);

const isCardinal = (d: Direction) => d.length === 1;

function roomRating(room: RoomId, zone: Zone9): FindingRating {
  if (zone === "C") return CENTRE_GOOD.has(room) ? "good" : CENTRE_FINE.has(room) ? "fine" : CENTRE_HEAVY[room] !== undefined ? "avoid" : "fine";
  const r = vastuCheck(room, zone);
  return r === "best" ? "good" : r === "avoid" ? "avoid" : "fine";
}

function habitFinding(kind: (typeof HABITS)[number], dir: Direction | undefined, rule: { best: Direction[]; avoid: Direction[]; weight: number }): HomeFinding | null {
  if (!dir) return null;
  const rating: FindingRating = rule.best.includes(dir) ? "good" : rule.avoid.includes(dir) ? "avoid" : "fine";
  return {
    id: `habit.${kind}`,
    area: "habit",
    zone: null,
    room: null,
    rating,
    weight: rating === "avoid" ? rule.weight : 0,
    key: `vastu.home.habit.${kind}.${rating}`,
    remedyKey: rating === "avoid" ? `vastu.remedy.habit.${kind}` : null,
  };
}

export function bandFor(score: number): HomeBand {
  return score >= 80 ? "good" : score >= 60 ? "fairly_good" : score >= 40 ? "mixed" : "needs_care";
}

const RATING_ORDER: Record<FindingRating, number> = { avoid: 0, note: 1, fine: 2, good: 3 };

/** Score a home laid out on the compass grid. */
export function readHome(home: HomeLayout): HomeReading {
  const missing = new Set((home.missing ?? []).filter((d) => DIRECTIONS.includes(d)));
  const findings: HomeFinding[] = [];
  const zones: HomeReading["zones"] = [];
  /** Points off per kind of room, capped so many toilets can't sink the score alone. */
  const perRoom = new Map<string, number>();

  for (const zone of ZONES9) {
    const isMissing = zone !== "C" && missing.has(zone);
    const rooms = isMissing ? [] : Array.from(new Set(home.cells[zone] ?? [])).filter((r) => VASTU[r]);
    const rated = rooms.map((room) => ({ room, rating: roomRating(room, zone) }));
    zones.push({ zone, missing: isMissing, rooms: rated });

    for (const { room, rating } of rated) {
      if (zone === "C") {
        const weight = rating === "avoid" ? CENTRE_HEAVY[room] ?? 4 : 0;
        findings.push({
          id: `centre.${room}`, area: "centre", zone, room, rating, weight,
          key: rating === "avoid" ? "vastu.home.centre.heavy" : rating === "good" ? "vastu.home.centre.good" : "vastu.home.centre.fine",
          remedyKey: rating === "avoid" ? "vastu.remedy.centre" : null,
        });
        continue;
      }
      const full = rating === "avoid" ? ROOM_WEIGHT[room] ?? 2 : 0;
      const used = perRoom.get(room) ?? 0;
      const weight = Math.max(0, Math.min(full, 2 * (ROOM_WEIGHT[room] ?? 2) - used));
      perRoom.set(room, used + weight);
      findings.push({
        id: `room.${room}.${zone}`, area: "room", zone, room, rating, weight,
        key: `vastu.${room}`,
        remedyKey: rating === "avoid" ? `vastu.remedy.${room}` : null,
      });
    }
  }

  if (!(home.cells.C ?? []).length) {
    findings.push({ id: "centre.empty", area: "centre", zone: "C", room: null, rating: "good", weight: 0, key: "vastu.home.centre.empty", remedyKey: null });
  }

  if (missing.size === 0) {
    findings.push({ id: "shape.full", area: "shape", zone: null, room: null, rating: "good", weight: 0, key: "vastu.home.shape.full", remedyKey: null });
  }
  for (const d of DIRECTIONS) {
    if (!missing.has(d)) continue;
    findings.push({ id: `shape.cut.${d}`, area: "shape", zone: d, room: null, rating: "avoid", weight: CUT_WEIGHT[d], key: `vastu.home.cut.${d}`, remedyKey: `vastu.remedy.cut.${d}` });
  }

  if (home.doorFacing) {
    const r = vastuCheck("entrance", home.doorFacing);
    const rating: FindingRating = r === "best" ? "good" : r === "avoid" ? "avoid" : "fine";
    findings.push({
      id: "door.facing", area: "door", zone: home.doorFacing, room: "entrance", rating,
      weight: rating === "avoid" ? 6 : 0,
      key: `facing.${home.doorFacing}`,
      remedyKey: rating === "avoid" ? "vastu.remedy.entrance" : null,
    });
  }

  const h = home.habits ?? {};
  for (const f of [habitFinding("sleep", h.sleepHead, SLEEP_HEAD), habitFinding("cook", h.cookFacing, COOK_FACING), habitFinding("work", h.workFacing, WORK_FACING)]) {
    if (f) findings.push(f);
  }

  if (home.kind !== "flat" && home.plot) {
    const hs = home.plot.higherSide;
    if (hs) {
      const rating: FindingRating = hs === "flat" ? "fine" : ["S", "SW", "W"].includes(hs) ? "good" : ["N", "NE", "E"].includes(hs) ? "avoid" : "fine";
      findings.push({
        id: "plot.slope", area: "plot", zone: hs === "flat" ? null : hs, room: null, rating,
        weight: rating === "avoid" ? (hs === "NE" ? 8 : 5) : 0,
        key: hs === "flat" ? "vastu.home.plot.slope.flat" : rating === "good" ? "vastu.home.plot.slope.good" : rating === "avoid" ? "vastu.home.plot.slope.avoid" : "vastu.home.plot.slope.flat",
        remedyKey: rating === "avoid" ? "vastu.remedy.slope" : null,
      });
    }
    const roads = Array.from(new Set((home.plot.roads ?? []).filter(isCardinal)));
    if (roads.length) {
      const good = roads.includes("N") || roads.includes("E");
      findings.push({
        id: "plot.roads", area: "plot", zone: null, room: null, rating: good ? "good" : "fine",
        weight: good ? 0 : 2,
        key: good ? "vastu.home.plot.roads.good" : "vastu.home.plot.roads.fine",
        remedyKey: good ? null : "vastu.remedy.roads",
      });
    }
  }

  const lost = findings.reduce((n, f) => n + f.weight, 0);
  const score = Math.max(0, Math.min(100, Math.round(100 - lost)));
  findings.sort((a, b) => RATING_ORDER[a.rating] - RATING_ORDER[b.rating] || b.weight - a.weight || a.id.localeCompare(b.id));

  const keys = new Set<string>(["vastu.home.intro", "vastu.home.disclaimer", "vastu.home.privacy", `vastu.home.band.${bandFor(score)}`]);
  for (const f of findings) {
    keys.add(f.key);
    if (f.remedyKey) keys.add(f.remedyKey);
  }
  return { score, band: bandFor(score), zones, findings, keys: Array.from(keys) };
}
