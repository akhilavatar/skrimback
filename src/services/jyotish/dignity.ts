// -----------------------------------------------------------------------------
// Jyotish Mitra round 4 — classical tables (Brihat Parashara Hora Shastra):
// exaltation, debilitation, own signs, moolatrikona, natural friendships,
// temporal and compound friendships, and Parashari aspects.
// These are the standard tables; the astrologer confirms them (round 4 note).
// -----------------------------------------------------------------------------
import { norm360, type GrahaId } from "./astro.js";

export type Planet7 = "sun" | "moon" | "mars" | "mercury" | "jupiter" | "venus" | "saturn";
export const PLANETS7: Planet7[] = ["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn"];

/** Deep exaltation point, sidereal longitude in degrees. Debilitation is opposite. */
export const EXALTATION_POINT: Record<Planet7, number> = {
  sun: 10, // 10° Mesha
  moon: 33, // 3° Vrishabha
  mars: 298, // 28° Makara
  mercury: 165, // 15° Kanya
  jupiter: 95, // 5° Karka
  venus: 357, // 27° Meena
  saturn: 200, // 20° Tula
};
export const EXALTATION_SIGN: Record<Planet7, number> = { sun: 1, moon: 2, mars: 10, mercury: 6, jupiter: 4, venus: 12, saturn: 7 };
export const DEBILITATION_SIGN: Record<Planet7, number> = { sun: 7, moon: 8, mars: 4, mercury: 12, jupiter: 10, venus: 6, saturn: 1 };
export const OWN_SIGNS: Record<Planet7, number[]> = { sun: [5], moon: [4], mars: [1, 8], mercury: [3, 6], jupiter: [9, 12], venus: [2, 7], saturn: [10, 11] };
/** Moolatrikona sign and degree range within it. */
export const MOOLATRIKONA: Record<Planet7, { sign: number; from: number; to: number }> = {
  sun: { sign: 5, from: 0, to: 20 },
  moon: { sign: 2, from: 3, to: 30 },
  mars: { sign: 1, from: 0, to: 12 },
  mercury: { sign: 6, from: 15, to: 20 },
  jupiter: { sign: 9, from: 0, to: 10 },
  venus: { sign: 7, from: 0, to: 15 },
  saturn: { sign: 11, from: 0, to: 20 },
};
export const SIGN_LORD: Record<number, Planet7> = { 1: "mars", 2: "venus", 3: "mercury", 4: "moon", 5: "sun", 6: "mercury", 7: "venus", 8: "mars", 9: "jupiter", 10: "saturn", 11: "saturn", 12: "jupiter" };

type Rel = 1 | 0 | -1; // friend, neutral, enemy
/** Natural (naisargika) relationship of A towards B. */
export const NATURAL: Record<Planet7, Partial<Record<Planet7, Rel>>> = {
  sun: { moon: 1, mars: 1, jupiter: 1, mercury: 0, venus: -1, saturn: -1 },
  moon: { sun: 1, mercury: 1, mars: 0, jupiter: 0, venus: 0, saturn: 0 },
  mars: { sun: 1, moon: 1, jupiter: 1, venus: 0, saturn: 0, mercury: -1 },
  mercury: { sun: 1, venus: 1, mars: 0, jupiter: 0, saturn: 0, moon: -1 },
  jupiter: { sun: 1, moon: 1, mars: 1, saturn: 0, mercury: -1, venus: -1 },
  venus: { mercury: 1, saturn: 1, mars: 0, jupiter: 0, sun: -1, moon: -1 },
  saturn: { mercury: 1, venus: 1, jupiter: 0, sun: -1, moon: -1, mars: -1 },
};

export type Dignity = "exalted" | "moolatrikona" | "own" | "great_friend" | "friend" | "neutral" | "enemy" | "great_enemy" | "debilitated";
export type Compound = "great_friend" | "friend" | "neutral" | "enemy" | "great_enemy";

/** Temporal friend: B sits 2nd, 3rd, 4th, 10th, 11th or 12th from A (by sign). */
export function temporalRel(aSign: number, bSign: number): 1 | -1 {
  const d = ((bSign - aSign + 12) % 12) + 1;
  return [2, 3, 4, 10, 11, 12].includes(d) ? 1 : -1;
}

/** Five-fold (panchadha) relationship of A towards B. */
export function compoundRel(a: Planet7, b: Planet7, aSign: number, bSign: number): Compound {
  const sum = (NATURAL[a][b] ?? 0) + temporalRel(aSign, bSign);
  return sum >= 2 ? "great_friend" : sum === 1 ? "friend" : sum === 0 ? "neutral" : sum === -1 ? "enemy" : "great_enemy";
}

/**
 * Dignity of a planet in a sign. `degreeInSign` is used for moolatrikona,
 * which only counts in the birth chart (pass null for divisional charts).
 * `signs` gives every planet's sign in the same chart, for compound relations.
 */
export function dignityOf(p: Planet7, sign: number, degreeInSign: number | null, signs: Record<Planet7, number>): Dignity {
  if (EXALTATION_SIGN[p] === sign) return "exalted";
  if (DEBILITATION_SIGN[p] === sign) return "debilitated";
  const mt = MOOLATRIKONA[p];
  if (degreeInSign !== null && mt.sign === sign && degreeInSign >= mt.from && degreeInSign < mt.to) return "moolatrikona";
  if (OWN_SIGNS[p].includes(sign)) return "own";
  const lord = SIGN_LORD[sign];
  return compoundRel(p, lord, signs[p], signs[lord]);
}

/** Houses (counted from the planet's sign) that a graha aspects fully. */
export function aspectHouses(g: GrahaId): number[] {
  if (g === "mars") return [4, 7, 8];
  if (g === "jupiter") return [5, 7, 9];
  if (g === "saturn") return [3, 7, 10];
  if (g === "rahu" || g === "ketu") return []; // default: no node aspects (astrologer to confirm)
  return [7];
}

export const BENEFICS = new Set<GrahaId>(["jupiter", "venus", "mercury", "moon"]);

/** Angular distance (0..180) of `lon` from `point`. */
export const arc = (lon: number, point: number) => {
  const d = norm360(lon - point);
  return d > 180 ? 360 - d : d;
};
