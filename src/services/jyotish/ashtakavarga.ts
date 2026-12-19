// -----------------------------------------------------------------------------
// Jyotish Mitra round 4 — Ashtakavarga (BPHS).
// For each of the seven planets, eight contributors (the seven planets and the
// Lagna) each give a point (bindu) to certain houses counted from where the
// contributor sits. The table below is the standard Parashari one; its row
// totals are the well-known 48, 49, 39, 54, 56, 52 and 39 (337 in all).
// -----------------------------------------------------------------------------
import { PLANETS7, type Planet7 } from "./dignity.js";

type Contributor = Planet7 | "lagna";
const CONTRIBUTORS: Contributor[] = ["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn", "lagna"];

export const BINDU_TABLE: Record<Planet7, Record<Contributor, number[]>> = {
  sun: {
    sun: [1, 2, 4, 7, 8, 9, 10, 11], moon: [3, 6, 10, 11], mars: [1, 2, 4, 7, 8, 9, 10, 11], mercury: [3, 5, 6, 9, 10, 11, 12],
    jupiter: [5, 6, 9, 11], venus: [6, 7, 12], saturn: [1, 2, 4, 7, 8, 9, 10, 11], lagna: [3, 4, 6, 10, 11, 12],
  },
  moon: {
    sun: [3, 6, 7, 8, 10, 11], moon: [1, 3, 6, 7, 10, 11], mars: [2, 3, 5, 6, 9, 10, 11], mercury: [1, 3, 4, 5, 7, 8, 10, 11],
    jupiter: [1, 4, 7, 8, 10, 11, 12], venus: [3, 4, 5, 7, 9, 10, 11], saturn: [3, 5, 6, 11], lagna: [3, 6, 10, 11],
  },
  mars: {
    sun: [3, 5, 6, 10, 11], moon: [3, 6, 11], mars: [1, 2, 4, 7, 8, 10, 11], mercury: [3, 5, 6, 11],
    jupiter: [6, 10, 11, 12], venus: [6, 8, 11, 12], saturn: [1, 4, 7, 8, 9, 10, 11], lagna: [1, 3, 6, 10, 11],
  },
  mercury: {
    sun: [5, 6, 9, 11, 12], moon: [2, 4, 6, 8, 10, 11], mars: [1, 2, 4, 7, 8, 9, 10, 11], mercury: [1, 3, 5, 6, 9, 10, 11, 12],
    jupiter: [6, 8, 11, 12], venus: [1, 2, 3, 4, 5, 8, 9, 11], saturn: [1, 2, 4, 7, 8, 9, 10, 11], lagna: [1, 2, 4, 6, 8, 10, 11],
  },
  jupiter: {
    sun: [1, 2, 3, 4, 7, 8, 9, 10, 11], moon: [2, 5, 7, 9, 11], mars: [1, 2, 4, 7, 8, 10, 11], mercury: [1, 2, 4, 5, 6, 9, 10, 11],
    jupiter: [1, 2, 3, 4, 7, 8, 10, 11], venus: [2, 5, 6, 9, 10, 11], saturn: [3, 5, 6, 12], lagna: [1, 2, 4, 5, 6, 7, 9, 10, 11],
  },
  venus: {
    sun: [8, 11, 12], moon: [1, 2, 3, 4, 5, 8, 9, 11, 12], mars: [3, 5, 6, 9, 11, 12], mercury: [3, 5, 6, 9, 11],
    jupiter: [5, 8, 9, 10, 11], venus: [1, 2, 3, 4, 5, 8, 9, 10, 11], saturn: [3, 4, 5, 8, 9, 10, 11], lagna: [1, 2, 3, 4, 5, 8, 9, 11],
  },
  saturn: {
    sun: [1, 2, 4, 7, 8, 10, 11], moon: [3, 6, 11], mars: [3, 5, 6, 10, 11, 12], mercury: [6, 8, 9, 10, 11, 12],
    jupiter: [5, 6, 11, 12], venus: [6, 11, 12], saturn: [3, 5, 6, 11], lagna: [1, 3, 4, 6, 10, 11],
  },
};

export interface Ashtakavarga {
  /** bhinna[planet][sign-1] = bindus that planet's ashtakavarga gives the sign. */
  bhinna: Record<Planet7, number[]>;
  /** sarva[sign-1] = total bindus of all seven (Sarvashtakavarga). */
  sarva: number[];
}

/** `signs` = sign (1..12) of each planet and of the Lagna (or the Moon when time is unknown). */
export function ashtakavarga(signs: Record<Contributor, number>): Ashtakavarga {
  const bhinna = {} as Record<Planet7, number[]>;
  const sarva = new Array(12).fill(0);
  for (const p of PLANETS7) {
    const row = new Array(12).fill(0);
    for (const c of CONTRIBUTORS) {
      for (const h of BINDU_TABLE[p][c]) {
        const sign = ((signs[c] - 1 + h - 1) % 12) + 1;
        row[sign - 1] += 1;
      }
    }
    bhinna[p] = row;
    row.forEach((v, i) => (sarva[i] += v));
  }
  return { bhinna, sarva };
}
