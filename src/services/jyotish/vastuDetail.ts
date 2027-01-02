// -----------------------------------------------------------------------------
// Jyotish Mitra — home Vastu check, round 4: detailed mode.
//
// Instead of tapping rooms into a 3x3 grid, the user draws each room as a box
// on a to-scale outline of the home (often traced over their plan picture on
// the phone), says which way the top of the plan points, and taps where the
// main door is. This file turns that drawing into:
//
//   zones       each room's place in the 16 Vastu zones (22.5° each) and in
//               the eight directions plus the centre, which feed the same
//               scoring as the quick grid (vastuHome.ts)
//   cuts        boxes drawn as "cut" become missing corners or sides
//   door pada   which of the 32 door positions (8 on each side) the main door
//               is in, rated by the commonly followed list; schools differ
//   road hit    for plots, a road meeting the plot head-on (Veedhi Shoola),
//               rated by which of the 16 zones it hits
//
// Coordinates are the plan's own: x to the right, y down, in feet (any unit
// works, only shapes matter). Nothing is stored or logged.
// -----------------------------------------------------------------------------
import { registerCatalogEntries } from "./textCatalog.js";
import { DIRECTIONS, VASTU, type Direction } from "./vastu.js";
import { bandFor, readHome, type HomeFinding, type HomeLayout, type HomeReading, type RoomId, type Zone9 } from "./vastuHome.js";

export const ZONES16 = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"] as const;
export type Zone16 = (typeof ZONES16)[number];

export interface DrawnBox {
  /** A part of the home, or "cut" for an area inside the outline that isn't part of the home. */
  room: RoomId | "cut";
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface HomeDrawing {
  /** The outer size of the home or plot, in the plan's units (feet). */
  width: number;
  height: number;
  /** The compass bearing the top of the plan points to (0 north, 90 east). */
  topBearing: number;
  boxes: DrawnBox[];
  /** The middle of the main door, on or near the outline. */
  door?: { x: number; y: number };
  /** Plots: where a road meets the plot head-on (Veedhi Shoola). */
  roadHits?: Zone16;
}

/** zone16 is null for a room in the centre (the Brahmasthan). */
export interface DrawnRoom { index: number; room: RoomId; zone16: Zone16 | null; zone9: Zone9 }
export interface DoorPada { side: "N" | "E" | "S" | "W"; pada: number; name: string; rating: "good" | "fine" | "avoid" }
export interface DetailReading extends HomeReading {
  detail: { rooms: DrawnRoom[]; cuts: Direction[]; pada: DoorPada | null; tilted: boolean };
}

/** The 32 padas, numbered from the corner each side starts at: E from NE, S from SE, W from SW, N from NW. */
export const PADAS: Record<"N" | "E" | "S" | "W", string[]> = {
  E: ["Shikhi", "Parjanya", "Jayanta", "Mahendra", "Surya", "Satya", "Bhrisha", "Antariksha"],
  S: ["Anila", "Pusha", "Vitatha", "Grihakshata", "Yama", "Gandharva", "Bhringaraja", "Mriga"],
  W: ["Pitru", "Dauvarika", "Sugriva", "Pushpadanta", "Varuna", "Asura", "Shosha", "Papayakshma"],
  N: ["Roga", "Naga", "Mukhya", "Bhallata", "Soma", "Bhujaga", "Aditi", "Diti"],
};
/** The commonly followed list: favoured door padas on each side, and the ones next to them as acceptable. */
const GOOD_PADA: Record<"N" | "E" | "S" | "W", number[]> = { E: [3, 4], S: [3, 4], W: [3, 4], N: [3, 4, 5] };
const FINE_PADA: Record<"N" | "E" | "S" | "W", number[]> = { E: [2, 5], S: [2, 5], W: [2, 5], N: [2, 6] };

/** Veedhi Shoola: a road hitting the plot head-on from these zones is traditionally welcome or avoided. */
const ROAD_GOOD = new Set<Zone16>(["NNE", "ENE", "SSE", "WNW"]);
const ROAD_AVOID = new Set<Zone16>(["NNW", "ESE", "SSW", "WSW"]);

registerCatalogEntries({ id: "vastu_detail", label: "Vastu: detailed home drawing" }, [
  { key: "vastu.detail.intro", label: "Detailed mode: how to draw your home", hasTone: false },
  ...ZONES16.map((z) => ({ key: `vastu.zone16.${z}`, label: `The ${z} zone (16 zones)`, hasTone: false })),
  { key: "vastu.pada.intro", label: "Door padas: the 32 door positions", hasTone: false },
  { key: "vastu.pada.good", label: "Door pada: a favoured position", hasTone: false },
  { key: "vastu.pada.fine", label: "Door pada: an acceptable position", hasTone: false },
  { key: "vastu.pada.avoid", label: "Door pada: a position usually avoided", hasTone: false },
  { key: "vastu.pada.tilted", label: "Door pada: the home is at an angle", hasTone: false },
  { key: "vastu.road.good", label: "Road hitting the plot: welcome (Veedhi Shoola)", hasTone: false },
  { key: "vastu.road.fine", label: "Road hitting the plot: neutral", hasTone: false },
  { key: "vastu.road.avoid", label: "Road hitting the plot: usually avoided", hasTone: false },
  { key: "vastu.remedy.pada", label: "Remedy: a door in an avoided pada", hasTone: false },
  { key: "vastu.remedy.road", label: "Remedy: a road hitting the plot", hasTone: false },
]);

const norm = (deg: number) => ((deg % 360) + 360) % 360;
const RAD = Math.PI / 180;

/** The compass bearing of a plan point seen from the middle of the home. */
function bearingOf(d: HomeDrawing, x: number, y: number): number {
  const dx = x - d.width / 2;
  const dy = y - d.height / 2;
  return norm(Math.atan2(dx, -dy) / RAD + d.topBearing);
}

export const zone16Of = (bearing: number): Zone16 => ZONES16[Math.round(norm(bearing) / 22.5) % 16];
export const dir8Of = (bearing: number): Direction => DIRECTIONS[Math.round(norm(bearing) / 45) % 8];

/** Is a point in the middle ninth of the home (the Brahmasthan)? */
function inCentre(d: HomeDrawing, x: number, y: number): boolean {
  return x > d.width / 3 && x < (2 * d.width) / 3 && y > d.height / 3 && y < (2 * d.height) / 3;
}

/** Which of the 32 padas the door is in. Only when the home is close to square with the compass. */
export function doorPada(d: HomeDrawing): { pada: DoorPada | null; tilted: boolean } {
  if (!d.door) return { pada: null, tilted: false };
  const snapped = Math.round(norm(d.topBearing) / 90) % 4;
  const off = Math.abs(norm(d.topBearing) - snapped * 90);
  const tilted = Math.min(off, 360 - off) > 15;
  if (tilted) return { pada: null, tilted: true };
  // Turn the plan point into east / north offsets with the snapped turn.
  const dx = d.door.x - d.width / 2;
  const up = d.height / 2 - d.door.y;
  const [east, north, halfE, halfN] =
    snapped === 0 ? [dx, up, d.width / 2, d.height / 2] :
    snapped === 1 ? [up, -dx, d.height / 2, d.width / 2] :
    snapped === 2 ? [-dx, -up, d.width / 2, d.height / 2] :
    [-up, dx, d.height / 2, d.width / 2];
  const ex = Math.abs(east) / halfE;
  const nx = Math.abs(north) / halfN;
  let side: DoorPada["side"];
  let t: number;
  if (ex >= nx) {
    side = east >= 0 ? "E" : "W";
    t = side === "E" ? (halfN - north) / (2 * halfN) : (north + halfN) / (2 * halfN);
  } else {
    side = north >= 0 ? "N" : "S";
    t = side === "N" ? (east + halfE) / (2 * halfE) : (halfE - east) / (2 * halfE);
  }
  const pada = Math.min(8, Math.max(1, Math.floor(Math.min(0.9999, Math.max(0, t)) * 8) + 1));
  const rating = GOOD_PADA[side].includes(pada) ? "good" : FINE_PADA[side].includes(pada) ? "fine" : "avoid";
  return { pada: { side, pada, name: PADAS[side][pada - 1], rating }, tilted: false };
}

/** Turn a drawing into the compass-grid layout: rooms by their middle point, cut boxes as missing boxes. */
export function drawingToLayout(d: HomeDrawing, rest: Omit<HomeLayout, "cells" | "missing">): { layout: HomeLayout; rooms: DrawnRoom[]; cuts: Direction[] } {
  const cells: Partial<Record<Zone9, RoomId[]>> = {};
  const rooms: DrawnRoom[] = [];
  const cuts = new Set<Direction>();
  d.boxes.forEach((b, index) => {
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const bearing = bearingOf(d, cx, cy);
    if (b.room === "cut") {
      if (!inCentre(d, cx, cy)) cuts.add(dir8Of(bearing));
      return;
    }
    if (!VASTU[b.room]) return;
    const zone9: Zone9 = inCentre(d, cx, cy) ? "C" : dir8Of(bearing);
    cells[zone9] = [...(cells[zone9] ?? []), b.room];
    rooms.push({ index, room: b.room, zone16: zone9 === "C" ? null : zone16Of(bearing), zone9 });
  });

  // The door's own place on the grid counts as the entrance when no entrance box was drawn.
  if (d.door && !rooms.some((r) => r.room === "entrance")) {
    const z = dir8Of(bearingOf(d, d.door.x, d.door.y));
    cells[z] = [...(cells[z] ?? []), "entrance"];
  }
  const missing = Array.from(cuts).slice(0, 5);
  return { layout: { ...rest, cells, missing }, rooms, cuts: missing };
}

/** Score a drawing: the grid scoring plus the door pada and, for plots, a road hitting the plot. */
export function readDrawing(d: HomeDrawing, rest: Omit<HomeLayout, "cells" | "missing">): DetailReading {
  const { layout, rooms, cuts } = drawingToLayout(d, rest);
  const base = readHome(layout);
  const extra: HomeFinding[] = [];
  const { pada, tilted } = doorPada(d);
  if (pada) {
    extra.push({
      id: "door.pada", area: "door", zone: pada.side, room: "entrance", rating: pada.rating,
      weight: pada.rating === "avoid" ? 4 : 0,
      key: `vastu.pada.${pada.rating}`, remedyKey: pada.rating === "avoid" ? "vastu.remedy.pada" : null,
    });
  } else if (tilted) {
    extra.push({ id: "door.pada", area: "door", zone: null, room: "entrance", rating: "note", weight: 0, key: "vastu.pada.tilted", remedyKey: null });
  }
  if (rest.kind !== "flat" && d.roadHits) {
    const rating = ROAD_GOOD.has(d.roadHits) ? "good" : ROAD_AVOID.has(d.roadHits) ? "avoid" : "fine";
    extra.push({
      id: "plot.road_hit", area: "plot", zone: dir8Of(ZONES16.indexOf(d.roadHits) * 22.5), room: null, rating,
      weight: rating === "avoid" ? 6 : 0,
      key: `vastu.road.${rating}`, remedyKey: rating === "avoid" ? "vastu.remedy.road" : null,
    });
  }

  const lost = extra.reduce((n, f) => n + f.weight, 0);
  const score = Math.max(0, base.score - lost);
  const order = { avoid: 0, note: 1, fine: 2, good: 3 } as const;
  const findings = [...base.findings, ...extra].sort((a, b) => order[a.rating] - order[b.rating] || b.weight - a.weight || a.id.localeCompare(b.id));
  const band = bandFor(score);
  const keys = new Set(base.keys.filter((k) => !k.startsWith("vastu.home.band.")));
  keys.add(`vastu.home.band.${band}`);
  keys.add("vastu.detail.intro");
  if (pada || tilted) keys.add("vastu.pada.intro");
  for (const f of extra) {
    keys.add(f.key);
    if (f.remedyKey) keys.add(f.remedyKey);
  }
  for (const r of rooms) if (r.zone16) keys.add(`vastu.zone16.${r.zone16}`);
  return { ...base, score, band, findings, keys: Array.from(keys), detail: { rooms, cuts, pada, tilted } };
}
