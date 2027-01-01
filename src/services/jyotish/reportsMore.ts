// -----------------------------------------------------------------------------
// Ask Jyotish Mitra round 6 (Jan 2027) — the catalogue's missing and partly
// built reports, in one bundle for a profile:
//
//   vargas      D2–D60: which planets are strong (own or exalted), weak
//               (debilitated) or Vargottama in each divisional chart, with
//               the existing "what this chart means" text (chart.<D>)
//   shani       the Saturn report: Saturn's place and strength, Shrapit
//               (Saturn with Rahu), Sade Sati / Dhaiya now and next
//   family      mother, father, siblings, harmony and friction at home
//   purpose     life purpose (Atmakaraka), strengths and talents
//   fiveYears   the next five years of the 100-year forecast
//   returns     Jupiter (about every 12 years) and Saturn (about every 29½)
//               coming back to their birth sign
//   remedies    yantra, pooja and temple for the planets that need support
//               (the two weakest and the running Mahadasha lord), next to the
//               existing mantra, charity, fasting and worship texts
//
// Tendencies only, like every reading; the Saturn texts never frighten.
// -----------------------------------------------------------------------------
import type { GrahaId, NodeType } from "./astro.js";
import { analyseChart } from "./analysis.js";
import type { BirthChart } from "./chartService.js";
import { currentVimshottari } from "./dasha.js";
import { dignityOf, PLANETS7, type Dignity, type Planet7 } from "./dignity.js";
import { forecast100, type ForecastYear } from "./forecast100.js";
import { saturnSpells, slowTransits, type SaturnSpell } from "./gochar.js";
import { scoreArea } from "./lifeAreas.js";
import { RECIPES } from "./ask.js";
import { runRule, type RuleResult } from "./askRules.js";
import { catalogEntry, registerCatalogEntries } from "./textCatalog.js";

const YEAR = 365.25 * 24 * 3600 * 1000;
const ORDER: GrahaId[] = ["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn", "rahu", "ketu"];
const STRONG = new Set<Dignity>(["exalted", "moolatrikona", "own"]);

registerCatalogEntries({ id: "more_reports", label: "More reports (Jan 2027)" }, [
  { key: "more.vargas", label: "More reports: reading the divisional charts", hasTone: false },
  { key: "more.shani", label: "More reports: the Saturn (Shani) report", hasTone: false },
  { key: "more.shani.shrapit", label: "More reports: Saturn with Rahu (Shrapit)", hasTone: false },
  { key: "more.family", label: "More reports: the family report", hasTone: false },
  { key: "more.purpose", label: "More reports: the life purpose report", hasTone: false },
  { key: "more.five_years", label: "More reports: the next five years", hasTone: false },
  { key: "more.returns", label: "More reports: planet returns", hasTone: false },
  { key: "more.returns.jupiter", label: "More reports: Jupiter return", hasTone: false },
  { key: "more.returns.saturn", label: "More reports: Saturn return", hasTone: false },
  { key: "more.remedies", label: "More reports: yantra, pooja and temple", hasTone: false },
  ...ORDER.flatMap((p) => (["yantra", "pooja", "temple"] as const).map((k) => ({ key: `more.${k}.${p}`, label: `${k[0].toUpperCase()}${k.slice(1)} for ${p[0].toUpperCase()}${p.slice(1)}`, hasTone: false }))),
]);

export interface VargaReading {
  varga: string;
  strong: GrahaId[];
  weak: GrahaId[];
  vargottama: GrahaId[];
  key: string;
}

export interface PlanetReturn {
  planet: "jupiter" | "saturn";
  start: string;
  end: string;
  ageFrom: number;
  ageTo: number;
}

export interface MoreReports {
  vargas: VargaReading[];
  shani: {
    house: number;
    dignity: Dignity;
    retrograde: boolean;
    shrapit: boolean;
    now: SaturnSpell | null;
    next: SaturnSpell | null;
  };
  family: { tone: "supportive" | "mixed" | "challenging"; rules: RuleResult[] };
  purpose: { rules: RuleResult[] };
  fiveYears: ForecastYear[];
  returns: PlanetReturn[];
  remedies: Array<{ planet: GrahaId; why: "weak" | "dasha" }>;
  keys: string[];
}

export function moreReports(chart: BirthChart, now = new Date(), nodeType: NodeType = "mean"): MoreReports {
  const a = analyseChart(chart);
  const birth = Date.parse(chart.birth.utc);
  const d1 = a.vargas.find((v) => v.varga === "D1")!;
  const keys = new Set<string>(["more.vargas", "more.shani", "more.family", "more.purpose", "more.five_years", "more.returns", "more.remedies", "disclaimer.general"]);

  // Divisional charts.
  const vargas: VargaReading[] = a.vargas.filter((v) => v.varga !== "D1").map((v) => {
    const signs = Object.fromEntries(PLANETS7.map((p) => [p, v.signs[p]])) as Record<Planet7, number>;
    const dig = (p: Planet7) => dignityOf(p, v.signs[p], null, signs);
    const r: VargaReading = {
      varga: v.varga,
      strong: PLANETS7.filter((p) => STRONG.has(dig(p))),
      weak: PLANETS7.filter((p) => dig(p) === "debilitated"),
      vargottama: ORDER.filter((p) => v.signs[p] === d1.signs[p]),
      key: `chart.${v.varga}`,
    };
    keys.add(r.key);
    return r;
  });

  // Saturn.
  const sat = chart.grahas.find((g) => g.id === "saturn")!;
  const rahu = chart.grahas.find((g) => g.id === "rahu")!;
  const spells = saturnSpells(chart, Math.ceil((now.getTime() - birth) / YEAR) + 40);
  const t = now.getTime();
  const shani = {
    house: sat.house,
    dignity: a.dignities.saturn,
    retrograde: sat.retrograde,
    shrapit: sat.rashi === rahu.rashi,
    now: spells.find((s) => Date.parse(s.start) <= t && Date.parse(s.end) > t) ?? null,
    next: spells.find((s) => Date.parse(s.start) > t) ?? null,
  };
  keys.add(`graha_in_house.saturn.${sat.house}`).add(`dignity.${shani.dignity}`).add("gochar.sade_sati");
  if (shani.shrapit) keys.add("more.shani.shrapit");

  // Family and purpose (the Ask rules, in one place).
  const moon = chart.grahas.find((g) => g.id === "moon")!.longitude;
  const current = currentVimshottari(moon, new Date(chart.birth.utc), t);
  const fam = RECIPES.family;
  const family = {
    tone: scoreArea({ id: fam.id, label: "Family", houses: fam.houses, karakas: fam.karakas }, chart, a, current).tone,
    rules: ["parents", "siblings", "family_disputes", "ancestral_property"].map((id) => runRule(id, chart, a)!),
  };
  const purpose = { rules: ["life_purpose", "strengths", "talents"].map((id) => runRule(id, chart, a)!) };
  for (const r of [...family.rules, ...purpose.rules]) for (const k of r.keys) keys.add(k);
  keys.add(`ask.tone.${family.tone}`);

  // Next five years.
  const age = Math.max(0, Math.floor((t - birth) / YEAR));
  const fiveYears = forecast100(chart, Math.min(age + 5, 110)).slice(age, age + 5);
  for (const y of fiveYears) for (const k of y.keys) keys.add(k);

  // Jupiter and Saturn returns, birth to 100.
  const natal = { jupiter: chart.grahas.find((g) => g.id === "jupiter")!.rashi, saturn: sat.rashi };
  const returns: PlanetReturn[] = slowTransits(chart, birth + 2 * YEAR, 98, nodeType)
    .filter((r): r is typeof r & { graha: "jupiter" | "saturn" } => (r.graha === "jupiter" || r.graha === "saturn") && r.rashi === natal[r.graha as "jupiter" | "saturn"])
    .map((r) => ({ planet: r.graha, start: r.start, end: r.end, ageFrom: Math.floor((Date.parse(r.start) - birth) / YEAR), ageTo: Math.floor((Date.parse(r.end) - birth) / YEAR) }));
  // Retrograde back-and-forth: join pieces of the same return that are less than a year apart.
  const joined: PlanetReturn[] = [];
  for (const r of returns) {
    const last = [...joined].reverse().find((x) => x.planet === r.planet);
    if (last && Date.parse(r.start) - Date.parse(last.end) < YEAR) {
      last.end = r.end;
      last.ageTo = r.ageTo;
    } else joined.push({ ...r });
  }
  // A planet that was near a sign edge at birth can dip back into its sign
  // within a year or three; that is not a return, so only count spans that
  // start at least three quarters of the cycle after birth.
  const FIRST = { jupiter: 9, saturn: 22 } as const;
  const realReturns = joined.filter((r) => r.ageFrom >= FIRST[r.planet as "jupiter" | "saturn"]);
  realReturns.sort((x, y) => x.start.localeCompare(y.start));
  keys.add("more.returns.jupiter").add("more.returns.saturn");

  // Yantra, pooja and temple: the two weakest planets and the running Mahadasha lord.
  const strengths = purpose.rules.find((r) => r.id === "strengths")!;
  const weak = strengths.planets.slice(2);
  const remedies: MoreReports["remedies"] = weak.map((p) => ({ planet: p, why: "weak" as const }));
  if (current && !weak.includes(current.mahadasha.lord)) remedies.push({ planet: current.mahadasha.lord, why: "dasha" });
  for (const r of remedies) for (const k of ["yantra", "pooja", "temple"]) keys.add(`more.${k}.${r.planet}`);

  return { vargas, shani, family, purpose, fiveYears, returns: realReturns, remedies, keys: [...keys].filter((k) => catalogEntry(k)) };
}
