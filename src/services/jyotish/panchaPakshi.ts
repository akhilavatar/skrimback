// -----------------------------------------------------------------------------
// Jyotish Mitra round 14 — Pancha Pakshi (the five birds of Tamil tradition).
//
// The birth bird comes from the birth Nakshatra and whether the Moon was
// waxing (Shukla) or waning (Krishna) at birth. The daily activity table
// (ruling, eating, walking, sleeping, dying, by weekday and part of the day)
// differs between texts, so it is left for the astrologer to supply; until
// then only the birth bird and its meaning are shown.
// -----------------------------------------------------------------------------
import { norm360 } from "./astro.js";
import type { BirthChart } from "./chartService.js";
import { registerCatalogEntries } from "./textCatalog.js";

export const BIRDS = ["vulture", "owl", "crow", "cock", "peacock"] as const;
export type Bird = (typeof BIRDS)[number];

registerCatalogEntries({ id: "pancha_pakshi", label: "Pancha Pakshi" }, [
  { key: "pakshi.intro", label: "What Pancha Pakshi is", hasTone: false },
  ...BIRDS.map((b) => ({ key: `pakshi.${b}`, label: `Birth bird: ${b}`, hasTone: false })),
]);

/** Nakshatra 1–27 → group 0–4 (5, 6, 5, 5, 6 stars). */
function group(nak: number): number {
  if (nak <= 5) return 0;
  if (nak <= 11) return 1;
  if (nak <= 16) return 2;
  if (nak <= 21) return 3;
  return 4;
}

export function birthBird(chart: BirthChart): { bird: Bird; paksha: "shukla" | "krishna"; key: string } {
  const sun = chart.grahas.find((g) => g.id === "sun")!.longitude;
  const moon = chart.grahas.find((g) => g.id === "moon")!.longitude;
  const shukla = norm360(moon - sun) < 180;
  const gIdx = group(chart.summary.birthNakshatra);
  const bird = shukla ? BIRDS[gIdx] : BIRDS[4 - gIdx];
  return { bird, paksha: shukla ? "shukla" : "krishna", key: `pakshi.${bird}` };
}
