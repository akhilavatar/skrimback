// -----------------------------------------------------------------------------
// Jyotish Mitra round 5 — newborn naming syllables (Nakshatra pada aksharas).
// The common North Indian table: each of the 108 padas gives the first sound
// of the name. Regional traditions differ for a few padas (for example
// Shravana's Ju/Khi), so both are listed where they commonly appear. The
// astrologer confirms or changes this table (round 5 open item).
// -----------------------------------------------------------------------------
import type { BirthChart } from "./chartService.js";
import { registerCatalogEntries } from "./textCatalog.js";

export const PADA_SYLLABLES: string[][] = [
  ["Chu", "Che", "Cho", "La"], // Ashwini
  ["Li", "Lu", "Le", "Lo"], // Bharani
  ["A", "I", "U", "E"], // Krittika
  ["O", "Va", "Vi", "Vu"], // Rohini
  ["Ve", "Vo", "Ka", "Ki"], // Mrigashira
  ["Ku", "Gha", "Ng", "Chha"], // Ardra
  ["Ke", "Ko", "Ha", "Hi"], // Punarvasu
  ["Hu", "He", "Ho", "Da"], // Pushya
  ["Di", "Du", "De", "Do"], // Ashlesha
  ["Ma", "Mi", "Mu", "Me"], // Magha
  ["Mo", "Ta", "Ti", "Tu"], // Purva Phalguni
  ["Te", "To", "Pa", "Pi"], // Uttara Phalguni
  ["Pu", "Sha", "Na", "Tha"], // Hasta
  ["Pe", "Po", "Ra", "Ri"], // Chitra
  ["Ru", "Re", "Ro", "Ta"], // Swati
  ["Ti", "Tu", "Te", "To"], // Vishakha
  ["Na", "Ni", "Nu", "Ne"], // Anuradha
  ["No", "Ya", "Yi", "Yu"], // Jyeshtha
  ["Ye", "Yo", "Bha", "Bhi"], // Mula
  ["Bhu", "Dha", "Pha", "Dha"], // Purva Ashadha
  ["Bhe", "Bho", "Ja", "Ji"], // Uttara Ashadha
  ["Ju / Khi", "Je / Khu", "Jo / Khe", "Gha / Kho"], // Shravana
  ["Ga", "Gi", "Gu", "Ge"], // Dhanishta
  ["Go", "Sa", "Si", "Su"], // Shatabhisha
  ["Se", "So", "Da", "Di"], // Purva Bhadrapada
  ["Du", "Tha", "Jha", "Na"], // Uttara Bhadrapada
  ["De", "Do", "Cha", "Chi"], // Revati
];

registerCatalogEntries({ id: "naming", label: "Newborn report" }, [
  { key: "naming.intro", label: "Newborn report: how naming syllables work", hasTone: false },
]);

export interface NamingReport {
  nakshatra: number;
  pada: number;
  rashi: number;
  syllable: string;
  /** All four syllables of the Nakshatra, for families who prefer the Nakshatra over the pada. */
  nakshatraSyllables: string[];
}

export function namingReport(chart: BirthChart): NamingReport {
  const moon = chart.grahas.find((g) => g.id === "moon")!;
  return {
    nakshatra: moon.nakshatra,
    pada: moon.pada,
    rashi: moon.rashi,
    syllable: PADA_SYLLABLES[moon.nakshatra - 1][moon.pada - 1],
    nakshatraSyllables: PADA_SYLLABLES[moon.nakshatra - 1],
  };
}
