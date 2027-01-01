// -----------------------------------------------------------------------------
// Jyotish Mitra round 10 — life-area reports and the full report.
//
// Each life area (career, money, marriage, health, education, children,
// home and property, travel abroad, spiritual life) looks at its houses,
// their lords (where they sit and how well), planets in and aspecting the
// houses, the area's natural significator (karaka), Sarvashtakavarga points
// and the Yogas that touch it, and whether the running Dasha involves it.
// From these it gives a lean (supportive, mixed or challenging) with the
// reasons, and the text keys the astrologer writes for it. No AI writes
// any words.
//
// fullReport() gathers everything the PDF shows in one answer.
// -----------------------------------------------------------------------------
import { norm360, siderealBodyLongitude, type GrahaId } from "./astro.js";
import { analyseChart, type BhavaRow, type ChartAnalysis } from "./analysis.js";
import type { BirthChart } from "./chartService.js";
import { currentVimshottari, vimshottari, type CurrentDasha, type Vimshottari } from "./dasha.js";
import type { Dignity, Planet7 } from "./dignity.js";
import { saturnSpells, type SaturnSpell } from "./gochar.js";
import { karanaName, PANCHANG_YOGA_NAMES, tithiName, VARAS } from "./panchang.js";
import { registerCatalogEntries } from "./textCatalog.js";

export interface AreaDef {
  id: string;
  label: string;
  houses: number[];
  karakas: GrahaId[];
}

export const LIFE_AREAS: AreaDef[] = [
  { id: "career", label: "Career and work", houses: [10, 6, 2], karakas: ["sun", "saturn", "mercury"] },
  { id: "money", label: "Money and savings", houses: [2, 11, 9], karakas: ["jupiter", "venus"] },
  { id: "marriage", label: "Marriage and partnership", houses: [7, 2, 11], karakas: ["venus", "jupiter"] },
  { id: "health", label: "Health and energy", houses: [1, 6, 8], karakas: ["sun", "moon", "mars"] },
  { id: "education", label: "Education and learning", houses: [4, 5, 9], karakas: ["mercury", "jupiter"] },
  { id: "children", label: "Children", houses: [5, 9], karakas: ["jupiter"] },
  { id: "property", label: "Home, property and vehicles", houses: [4, 11], karakas: ["mars", "venus", "moon"] },
  { id: "abroad", label: "Travel and life abroad", houses: [12, 9, 3], karakas: ["rahu", "moon"] },
  { id: "spiritual", label: "Spiritual life", houses: [9, 12, 5], karakas: ["jupiter", "ketu"] },
  // Round 21.
  { id: "business", label: "Business and trade", houses: [7, 10, 11, 3], karakas: ["mercury", "rahu"] },
  { id: "love", label: "Love and romance", houses: [5, 7, 11], karakas: ["venus", "moon"] },
];

/** Round 42: the parts of the printed report that open with a plain-words explanation. */
export const REPORT_SECTIONS = [
  "basics", "charts", "planets", "houses", "yogas", "shadbala", "areas", "vimshottari", "sade_sati",
  "doshas", "remedies", "yogini", "char", "sign_dashas", "kalachakra", "ashtottari", "ashtakavarga",
  "kp", "nadi", "lal_kitab", "forecast100", "transits", "varshaphal", "chakras", "functional",
  "argala", "nabhasa", "vargas", "lucky", "favourables", "jaimini", "upagrahas", "avasthas",
  "bhava_spashta", "strength_more", "dasha_support", "shodasha", "ghata",
  // Round 47.
  "year_ahead",
] as const;

registerCatalogEntries({ id: "life_area", label: "Life-area reports" }, [
  ...LIFE_AREAS.map((a) => ({ key: `area.${a.id}`, label: `Life area: ${a.label}`, hasTone: false })),
  ...LIFE_AREAS.flatMap((a) => (["supportive", "mixed", "challenging"] as const).map((t) => ({ key: `area.${a.id}.${t}`, label: `${a.label}: ${t} overall`, hasTone: false }))),
  ...Array.from({ length: 12 }, (_, h) =>
    Array.from({ length: 12 }, (_, k) => ({ key: `bhava_lord.${h + 1}.${k + 1}`, label: `Lord of house ${h + 1} in house ${k + 1}`, hasTone: true })),
  ).flat(),
  { key: "report.intro", label: "Full report: how to read it", hasTone: false },
  { key: "report.closing", label: "Full report: closing words", hasTone: false },
  // Round 42: a plain-words "what this means for you" opening for each part of the PDF.
  { key: "report.glance", label: "Full report: your chart at a glance", hasTone: false },
  // Round 48: which parts of the report are lifetime and which cover a set time.
  { key: "report.timespan", label: "Full report: which parts cover the whole life and which a set time", hasTone: false },
  { key: "report.areas_lifetime", label: "Full report: life areas are read for the whole life", hasTone: false },
  ...REPORT_SECTIONS.map((id) => ({ key: `report.why.${id}`, label: `Full report: what the ${id.replace(/_/g, " ")} part means`, hasTone: false })),
]);

const GOOD_DIGNITY = new Set<Dignity>(["exalted", "moolatrikona", "own", "great_friend", "friend"]);
const WEAK_DIGNITY = new Set<Dignity>(["debilitated", "great_enemy", "enemy"]);
const DUSTHANA = new Set([6, 8, 12]);
const KENDRA_TRIKONA = new Set([1, 4, 5, 7, 9, 10]);
const NATURAL_BENEFIC = new Set<GrahaId>(["jupiter", "venus", "mercury", "moon"]);

export interface AreaReport {
  id: string;
  label: string;
  tone: "supportive" | "mixed" | "challenging";
  points: number;
  reasons: Array<{ text: string; good: boolean; key: string }>;
  houses: BhavaRow[];
  karakas: Array<{ graha: GrahaId; house: number; dignity: Dignity | null }>;
  yogas: string[];
  /** Is the running Mahadasha or Antardasha lord tied to this area? */
  activeNow: boolean;
  /** Text keys for the astrologer's words (area intro, tone, lords, karakas). */
  keys: string[];
}

const ord = (n: number) => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"}`;

export function lifeAreas(chart: BirthChart, analysis: ChartAnalysis, current: CurrentDasha | null): AreaReport[] {
  return LIFE_AREAS.map((a) => scoreArea(a, chart, analysis, current));
}

/**
 * One life area's reading: the same points and reasons the report uses, for
 * any set of houses and significators. Ask Jyotish Mitra (Jan 2027) reads each
 * catalogue question through this with the question's own houses.
 */
export function scoreArea(a: AreaDef, chart: BirthChart, analysis: ChartAnalysis, current: CurrentDasha | null): AreaReport {
  const houseOf = Object.fromEntries(chart.grahas.map((g) => [g.id, g.house])) as Record<GrahaId, number>;
  {
    const reasons: AreaReport["reasons"] = [];
    let points = 0;
    const rows = a.houses.map((h) => analysis.bhavas.find((b) => b.house === h)!);
    rows.forEach((b, i) => {
      const weight = i === 0 ? 2 : 1;
      const lordKey = `bhava_lord.${b.house}.${b.lordHouse}`;
      if (GOOD_DIGNITY.has(b.lordDignity)) {
        points += weight;
        reasons.push({ text: `Lord of the ${ord(b.house)} house is well placed (${b.lordDignity.replace("_", " ")})`, good: true, key: `dignity.${b.lordDignity}` });
      } else if (WEAK_DIGNITY.has(b.lordDignity)) {
        points -= weight;
        reasons.push({ text: `Lord of the ${ord(b.house)} house is weak (${b.lordDignity.replace("_", " ")})`, good: false, key: `dignity.${b.lordDignity}` });
      }
      if (DUSTHANA.has(b.lordHouse) && !DUSTHANA.has(b.house)) {
        points -= weight;
        reasons.push({ text: `Lord of the ${ord(b.house)} house sits in the ${ord(b.lordHouse)}`, good: false, key: lordKey });
      } else if (KENDRA_TRIKONA.has(b.lordHouse)) {
        points += 1;
        reasons.push({ text: `Lord of the ${ord(b.house)} house sits in the ${ord(b.lordHouse)}, a strong house`, good: true, key: lordKey });
      }
      const benefics = b.aspectedBy.filter((g) => NATURAL_BENEFIC.has(g)).concat(b.occupants.filter((g) => NATURAL_BENEFIC.has(g)));
      if (i === 0 && benefics.includes("jupiter")) {
        points += 2;
        reasons.push({ text: `Jupiter blesses the ${ord(b.house)} house`, good: true, key: `graha_in_house.jupiter.${houseOf.jupiter}` });
      }
      if (i === 0) {
        if (b.sarvaPoints >= 30) {
          points += 1;
          reasons.push({ text: `The ${ord(b.house)} house has ${b.sarvaPoints} Ashtakavarga points (above average)`, good: true, key: "glossary.ashtakavarga" });
        } else if (b.sarvaPoints < 25) {
          points -= 1;
          reasons.push({ text: `The ${ord(b.house)} house has ${b.sarvaPoints} Ashtakavarga points (below average)`, good: false, key: "glossary.ashtakavarga" });
        }
      }
    });
    const karakas = a.karakas.map((g) => ({ graha: g, house: houseOf[g], dignity: g === "rahu" || g === "ketu" ? null : analysis.dignities[g as Planet7] }));
    for (const k of karakas) {
      if (k.dignity && GOOD_DIGNITY.has(k.dignity)) points += 1;
      if (k.dignity && WEAK_DIGNITY.has(k.dignity)) {
        points -= 1;
        reasons.push({ text: `${k.graha[0].toUpperCase()}${k.graha.slice(1)}, the natural significator, is weak`, good: false, key: `dignity.${k.dignity}` });
      }
    }
    const areaHouses = new Set(a.houses);
    const yogas = analysis.yogas.filter((y) => y.planets.some((p) => areaHouses.has(houseOf[p]) || rows.some((b) => b.lord === p))).map((y) => y.id);
    const lords = new Set<GrahaId>(rows.map((b) => b.lord));
    const tied = (g: GrahaId) => lords.has(g) || areaHouses.has(houseOf[g]) || a.karakas.includes(g);
    const activeNow = !!current && (tied(current.mahadasha.lord) || tied(current.antardasha.lord));
    const tone: AreaReport["tone"] = points >= 3 ? "supportive" : points <= -2 ? "challenging" : "mixed";
    const keys = [
      `area.${a.id}`,
      `area.${a.id}.${tone}`,
      ...rows.map((b) => `bhava_lord.${b.house}.${b.lordHouse}`),
      ...karakas.map((k) => `graha_in_house.${k.graha}.${k.house}`),
      ...yogas.map((y) => `yoga.${y}`),
    ];
    return { id: a.id, label: a.label, tone, points, reasons, houses: rows, karakas, yogas, activeNow, keys: [...new Set(keys)] };
  }
}

/** Tithi, Nakshatra, Yoga, Karana and weekday at a moment (the birth Panchang). */
export function limbsAt(utc: Date, localWeekday: number) {
  const sun = siderealBodyLongitude("sun", utc);
  const moon = siderealBodyLongitude("moon", utc);
  const elong = norm360(moon - sun);
  const t = Math.floor(elong / 12);
  const y = Math.floor((norm360(sun + moon) * 27) / 360) % 27;
  return {
    tithi: { number: t + 1, name: tithiName(t), paksha: t < 15 ? "shukla" : "krishna" },
    yoga: { number: y + 1, name: PANCHANG_YOGA_NAMES[y] },
    karana: { name: karanaName(Math.floor(elong / 6)) },
    vara: { index: localWeekday, ...VARAS[localWeekday] },
  };
}

export interface FullReport {
  generatedAt: string;
  chart: BirthChart;
  birthPanchang: ReturnType<typeof limbsAt>;
  analysis: ChartAnalysis;
  vimshottari: Vimshottari;
  current: CurrentDasha | null;
  saturn: SaturnSpell[];
  areas: AreaReport[];
  /** Every explanation key the report uses, for one text fetch in the chosen language. */
  keys: string[];
}

export function fullReport(chart: BirthChart, birthLocalDate: string, now = new Date()): FullReport {
  const analysis = analyseChart(chart);
  const moon = chart.grahas.find((g) => g.id === "moon")!.longitude;
  const birth = new Date(chart.birth.utc);
  const current = currentVimshottari(moon, birth, now.getTime());
  const areas = lifeAreas(chart, analysis, current);
  const weekday = new Date(`${birthLocalDate}T12:00:00Z`).getUTCDay();
  const keys = new Set<string>(["report.intro", "report.closing", "disclaimer.general", "report.glance"]);
  for (const id of REPORT_SECTIONS) keys.add(`report.why.${id}`);
  keys.add("report.timespan");
  keys.add("report.areas_lifetime");
  if (chart.lagna) keys.add(`lagna.${chart.lagna.rashi}`);
  keys.add(`rashi.${chart.summary.moonRashi}`);
  keys.add(`nakshatra.${chart.summary.birthNakshatra}`);
  for (const g of chart.grahas) {
    keys.add(`graha_in_house.${g.id}.${g.house}`);
    keys.add(`graha_in_rashi.${g.id}.${g.rashi}`);
  }
  for (const d of Object.values(analysis.dignities)) keys.add(`dignity.${d}`);
  for (const y of analysis.yogas) keys.add(`yoga.${y.id}`);
  for (const b of analysis.bhavas) keys.add(`bhava_lord.${b.house}.${b.lordHouse}`);
  if (current) {
    keys.add(`dasha_lord.${current.mahadasha.lord}`);
    keys.add(`antardasha.${current.mahadasha.lord}.${current.antardasha.lord}`);
  }
  keys.add("gochar.sade_sati");
  for (const a of areas) for (const k of a.keys) keys.add(k);
  return {
    generatedAt: now.toISOString(),
    chart,
    birthPanchang: limbsAt(birth, weekday),
    analysis,
    vimshottari: vimshottari(moon, birth),
    current,
    saturn: saturnSpells(chart, 100),
    areas,
    keys: [...keys],
  };
}
