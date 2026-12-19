// -----------------------------------------------------------------------------
// Jyotish Mitra round 15 — Lal Kitab.
//
// Lal Kitab reads the birth chart with fixed houses: the 1st house is always
// treated as Mesha, so each planet is read by its house from the Lagna.
// This first version gives:
//   - each planet's house, and whether it sits in its own permanent house
//     (Pakka Ghar)
//   - sleeping planets (a planet whose house of sight holds no planet) and
//     sleeping houses (a house no planet looks at), using Lal Kitab's own
//     sight rules (1→7, 2→6, 3→9 and 11, 4→10, 5→9, 6→12, 8→2)
//   - text keys for each planet-in-house reading and its upay (remedy)
// The yearly Lal Kitab chart (Varshphal table) and the debts (Rin) are left
// for the astrologer to supply. Upay are simple traditional practices, not cures.
// -----------------------------------------------------------------------------
import type { GrahaId } from "./astro.js";
import type { BirthChart } from "./chartService.js";
import { registerCatalogEntries } from "./textCatalog.js";

const GRAHAS: GrahaId[] = ["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn", "rahu", "ketu"];
export const PAKKA_GHAR: Record<GrahaId, number[]> = {
  sun: [1], moon: [4], mars: [3, 8], mercury: [7], jupiter: [2, 5, 9, 12], venus: [7], saturn: [8, 10], rahu: [12], ketu: [6],
};
/** Lal Kitab sight: house → houses it looks at. */
export const LK_SIGHT: Record<number, number[]> = { 1: [7], 2: [6], 3: [9, 11], 4: [10], 5: [9], 6: [12], 8: [2] };

registerCatalogEntries({ id: "lal_kitab", label: "Lal Kitab" }, [
  { key: "lalkitab.intro", label: "What Lal Kitab is", hasTone: false },
  { key: "lalkitab.sleeping_planet", label: "Lal Kitab: a sleeping planet", hasTone: false },
  { key: "lalkitab.sleeping_house", label: "Lal Kitab: a sleeping house", hasTone: false },
  { key: "lalkitab.pakka_ghar", label: "Lal Kitab: Pakka Ghar (permanent house)", hasTone: false },
  ...GRAHAS.flatMap((g) =>
    Array.from({ length: 12 }, (_, h) => [
      { key: `lalkitab.${g}.${h + 1}`, label: `Lal Kitab: ${g} in house ${h + 1}`, hasTone: true },
      { key: `lalkitab_upay.${g}.${h + 1}`, label: `Lal Kitab upay: ${g} in house ${h + 1}`, hasTone: false },
    ]).flat(),
  ),
]);

export interface LalKitabReport {
  planets: Array<{ graha: GrahaId; house: number; pakkaGhar: boolean; sleeping: boolean; keys: string[] }>;
  sleepingHouses: number[];
  notes: string[];
}

export function lalKitab(chart: BirthChart): LalKitabReport | null {
  if (!chart.lagna) return null;
  const houseOf = Object.fromEntries(chart.grahas.map((g) => [g.id, g.house])) as Record<GrahaId, number>;
  const occupied = new Set(Object.values(houseOf));
  const looked = new Set<number>();
  for (const h of occupied) for (const t of LK_SIGHT[h] ?? []) looked.add(t);
  const planets = GRAHAS.map((g) => {
    const house = houseOf[g];
    const sight = LK_SIGHT[house] ?? [];
    const sleeping = sight.length > 0 ? sight.every((t) => !occupied.has(t)) : false;
    return { graha: g, house, pakkaGhar: PAKKA_GHAR[g].includes(house), sleeping, keys: [`lalkitab.${g}.${house}`, `lalkitab_upay.${g}.${house}`] };
  });
  const sleepingHouses = Array.from({ length: 12 }, (_, i) => i + 1).filter((h) => !looked.has(h) && !occupied.has(h));
  return {
    planets,
    sleepingHouses,
    notes: [
      "Lal Kitab needs the birth time, because every reading is by house.",
      "Upay are simple traditional practices, not cures. Don't stop any medicine or treatment for them.",
      "The yearly Lal Kitab chart and the debts (Rin) will come once the astrologer gives the tables they follow.",
    ],
  };
}
