// -----------------------------------------------------------------------------
// Jyotish Mitra round 12 — doshas and remedies.
//
// Finds the commonly asked-about doshas in a birth chart: Kaal Sarp (with its
// twelve named kinds), Pitra, Grahan, Guru Chandal, Shrapit, Angarak, Vish,
// Kemadruma, Manglik, and Sade Sati running now. Weak planets (debilitated,
// or below the Shadbala needed) are listed too.
//
// Remedies are only text keys for the astrologer to write (mantra, charity,
// fasting, worship, daily habits, and gemstone with a caution). They are
// traditional practices, never cures: the app says so, sells nothing and
// links to nothing.
// -----------------------------------------------------------------------------
import { norm360, type GrahaId } from "./astro.js";
import { analyseChart } from "./analysis.js";
import type { BirthChart } from "./chartService.js";
import type { Planet7 } from "./dignity.js";
import { saturnSpells } from "./gochar.js";
import { manglik } from "./matching.js";
import { registerCatalogEntries } from "./textCatalog.js";

export const DOSHAS = [
  { id: "kaal_sarp", label: "Kaal Sarp dosha" },
  { id: "pitra", label: "Pitra dosha" },
  { id: "grahan", label: "Grahan dosha" },
  { id: "guru_chandal", label: "Guru Chandal dosha" },
  { id: "shrapit", label: "Shrapit dosha" },
  { id: "angarak", label: "Angarak dosha" },
  { id: "vish", label: "Vish dosha" },
  { id: "kemadruma", label: "Kemadruma dosha" },
  { id: "manglik", label: "Manglik dosha" },
  { id: "sade_sati", label: "Sade Sati (running now)" },
] as const;
export type DoshaId = (typeof DOSHAS)[number]["id"];

export const REMEDY_KINDS = ["mantra", "charity", "fasting", "worship", "habits"] as const;
const PLANET_REMEDY_KINDS = [...REMEDY_KINDS, "gemstone"] as const;

export const KAAL_SARP_KINDS = ["Anant", "Kulik", "Vasuki", "Shankhpal", "Padma", "Mahapadma", "Takshak", "Karkotak", "Shankhachud", "Ghatak", "Vishdhar", "Sheshnag"];

const PLANETS: Planet7[] = ["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn"];

registerCatalogEntries({ id: "doshas", label: "Doshas and remedies" }, [
  { key: "remedy.intro", label: "Remedies: what they are and what they are not", hasTone: false },
  { key: "remedy.gemstone_caution", label: "Before wearing any gemstone", hasTone: false },
  ...DOSHAS.map((d) => ({ key: `dosha.${d.id}`, label: d.label, hasTone: false })),
  ...KAAL_SARP_KINDS.map((k, i) => ({ key: `dosha.kaal_sarp.${i + 1}`, label: `${k} Kaal Sarp (Rahu in house ${i + 1})`, hasTone: false })),
  ...DOSHAS.flatMap((d) => REMEDY_KINDS.map((k) => ({ key: `remedy.${d.id}.${k}`, label: `${d.label}: ${k}`, hasTone: false }))),
  ...PLANETS.flatMap((p) => PLANET_REMEDY_KINDS.map((k) => ({ key: `remedy.graha.${p}.${k}`, label: `Weak ${p}: ${k}`, hasTone: false }))),
]);

export interface DoshaFound {
  id: DoshaId;
  label: string;
  present: boolean;
  /** Plain reason, or why it's absent. */
  detail: string;
  /** Things that lessen or cancel it, where the rules give some. */
  softenedBy: string[];
  keys: string[];
}

const same = (c: BirthChart, a: GrahaId, b: GrahaId) => c.grahas.find((g) => g.id === a)!.rashi === c.grahas.find((g) => g.id === b)!.rashi;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** All seven planets on one side of the Rahu–Ketu axis. */
export function kaalSarp(c: BirthChart): { present: boolean; partial: boolean; rahuHouse: number } {
  const rahu = c.grahas.find((g) => g.id === "rahu")!;
  const arcFromRahu = (lon: number) => norm360(lon - rahu.longitude);
  const sides = PLANETS.map((p) => arcFromRahu(c.grahas.find((g) => g.id === p)!.longitude) < 180);
  const forward = sides.filter(Boolean).length;
  return { present: forward === 7 || forward === 0, partial: forward === 6 || forward === 1, rahuHouse: rahu.house };
}

export interface DoshaReport {
  doshas: DoshaFound[];
  weakPlanets: Array<{ planet: Planet7; why: string; keys: string[] }>;
  notes: string[];
}

export function doshaReport(c: BirthChart, now = new Date()): DoshaReport {
  const out: DoshaFound[] = [];
  const remedyKeys = (id: DoshaId) => [`dosha.${id}`, ...REMEDY_KINDS.map((k) => `remedy.${id}.${k}`)];
  const add = (id: DoshaId, present: boolean, detail: string, softenedBy: string[] = [], extraKeys: string[] = []) =>
    out.push({ id, label: DOSHAS.find((d) => d.id === id)!.label, present, detail, softenedBy, keys: [...remedyKeys(id), ...extraKeys] });

  const ks = kaalSarp(c);
  add(
    "kaal_sarp",
    ks.present,
    ks.present
      ? `All seven planets are on one side of Rahu and Ketu: ${KAAL_SARP_KINDS[ks.rahuHouse - 1]} Kaal Sarp (Rahu in house ${ks.rahuHouse}).`
      : ks.partial
        ? "Six of the seven planets are on one side of Rahu and Ketu; some astrologers call this a partial Kaal Sarp."
        : "The planets are on both sides of Rahu and Ketu.",
    [],
    ks.present ? [`dosha.kaal_sarp.${ks.rahuHouse}`] : [],
  );

  const g = (id: GrahaId) => c.grahas.find((x) => x.id === id)!;
  const ninth = (id: GrahaId) => g(id).house === 9;
  const pitraWhy = [
    same(c, "sun", "rahu") ? "Sun with Rahu" : null,
    same(c, "sun", "ketu") ? "Sun with Ketu" : null,
    ninth("rahu") ? "Rahu in the 9th house" : null,
    ninth("ketu") ? "Ketu in the 9th house" : null,
    ninth("sun") && same(c, "sun", "saturn") ? "Sun and Saturn together in the 9th" : null,
  ].filter(Boolean) as string[];
  add("pitra", pitraWhy.length > 0, pitraWhy.length ? pitraWhy.join("; ") + "." : "No Sun–node link or node in the 9th house.");

  const grahanWhy = (["sun", "moon"] as GrahaId[]).flatMap((l) => (["rahu", "ketu"] as GrahaId[]).filter((n) => same(c, l, n)).map((n) => `${cap(l)} with ${cap(n)}`));
  add("grahan", grahanWhy.length > 0, grahanWhy.length ? grahanWhy.join("; ") + "." : "Sun and Moon are away from Rahu and Ketu.");

  const gc = (["rahu", "ketu"] as GrahaId[]).filter((n) => same(c, "jupiter", n));
  add("guru_chandal", gc.length > 0, gc.length ? `Jupiter with ${gc.map(cap).join(" and ")}.` : "Jupiter is away from Rahu and Ketu.", gc.length && [4, 9, 12].includes(g("jupiter").rashi) ? ["Jupiter is exalted or in its own sign, which softens it."] : []);
  add("shrapit", same(c, "saturn", "rahu"), same(c, "saturn", "rahu") ? "Saturn with Rahu." : "Saturn and Rahu are apart.");
  add("angarak", same(c, "mars", "rahu"), same(c, "mars", "rahu") ? "Mars with Rahu." : "Mars and Rahu are apart.");
  add("vish", same(c, "moon", "saturn"), same(c, "moon", "saturn") ? "Moon with Saturn." : "Moon and Saturn are apart.");

  const analysis = analyseChart(c);
  const kema = analysis.yogas.find((y) => y.id === "kemadruma");
  add("kemadruma", !!kema, kema ? kema.because : "The Moon has planets beside it or in a Kendra, so Kemadruma isn't formed.");

  const m = manglik(c);
  const from = [m.fromLagna ? "Lagna" : null, m.fromMoon ? "Moon" : null, m.fromVenus ? "Venus" : null].filter(Boolean).join(", ");
  const noneText = m.style === "bphs" ? "Mars is not in houses 1, 4, 7, 8 or 12 from the Lagna." : "Mars is not in houses 1, 2, 4, 7, 8 or 12 from Lagna, Moon or Venus.";
  const share = m.percent !== null ? `, ${m.percent}%` : "";
  add("manglik", m.level !== "none", m.level === "none" ? noneText : `Mars counts from ${from} (${m.level === "strong" ? "strong" : "mild"}${share}).`, m.cancelledBy);

  const spell = saturnSpells(c, 100).find((s) => s.kind === "sade_sati" && Date.parse(s.start) <= now.getTime() && Date.parse(s.end) > now.getTime());
  add("sade_sati", !!spell, spell ? `Sade Sati runs until ${spell.end.slice(0, 7)}.` : "Sade Sati is not running now.");

  const weakPlanets: DoshaReport["weakPlanets"] = [];
  for (const p of PLANETS) {
    const why: string[] = [];
    if (analysis.dignities[p] === "debilitated") why.push("debilitated");
    const sb = analysis.shadbala?.rows.find((r) => r.planet === p);
    if (sb && sb.ratio < 1) why.push(`Shadbala ${sb.rupas.toFixed(1)} of ${sb.requiredRupas} rupas needed`);
    if (why.length) weakPlanets.push({ planet: p, why: why.join("; "), keys: PLANET_REMEDY_KINDS.map((k) => `remedy.graha.${p}.${k}`) });
  }

  out.sort((a, b) => Number(b.present) - Number(a.present));
  return {
    doshas: out,
    weakPlanets,
    notes: [
      "Remedies are traditional practices for peace of mind. They are not cures and don't replace a doctor, lawyer or financial adviser.",
      "Please talk to a qualified astrologer before wearing any gemstone.",
      "Rules for these doshas differ between schools; this first version is for the astrologer to confirm.",
    ],
  };
}
