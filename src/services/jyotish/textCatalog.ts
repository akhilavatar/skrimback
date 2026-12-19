// -----------------------------------------------------------------------------
// Jyotish Mitra round 2 — the list of every explanation the app can show.
//
// Each entry is a key the app asks for ("nakshatra.21") plus an English label
// the editor shows ("Uttara Ashadha"), so the astrologer sees exactly what is
// still missing in each language. The texts themselves are written or
// approved by the astrologer in the editor; nothing here is shown to users.
// Later rounds add their own groups (yogas, doshas, Panchang terms, …).
// -----------------------------------------------------------------------------
import { GRAHA_ORDER } from "./astro.js";
import { GRAHA_NAMES, NAKSHATRAS, RASHIS } from "./chartService.js";

export interface CatalogEntry {
  key: string;
  group: string;
  label: string;
  /** Placement texts carry a tone: supportive, mixed or challenging. */
  hasTone: boolean;
}

export const TEXT_GROUPS: Array<{ id: string; label: string }> = [
  { id: "basics", label: "Notes shown everywhere" },
  { id: "glossary", label: "Glossary (Learn section)" },
  { id: "graha", label: "The nine grahas" },
  { id: "rashi", label: "The twelve Rashis (Moon sign)" },
  { id: "lagna", label: "The twelve Lagnas (rising sign)" },
  { id: "nakshatra", label: "The 27 Nakshatras" },
  { id: "house", label: "The twelve houses" },
  { id: "graha_in_house", label: "Graha in a house" },
  { id: "graha_in_rashi", label: "Graha in a Rashi" },
  { id: "chart", label: "What each chart means" },
  { id: "dasha_lord", label: "Dasha of each graha" },
];

export const GLOSSARY_TERMS: Array<[string, string]> = [
  ["kundli", "Kundli (birth chart)"], ["lagna", "Lagna (rising sign)"], ["rashi", "Rashi (Moon sign)"], ["nakshatra", "Nakshatra"],
  ["pada", "Pada (quarter of a Nakshatra)"], ["graha", "Graha (planet)"], ["bhava", "Bhava (house)"], ["ayanamsha", "Ayanamsha"],
  ["retrograde", "Retrograde (vakri)"], ["combust", "Combust (asta)"], ["rahu_ketu", "Rahu and Ketu"], ["dasha", "Dasha"],
  ["antardasha", "Antardasha"], ["pratyantar", "Pratyantar dasha"], ["gochar", "Gochar (transit)"], ["sade_sati", "Sade Sati"],
  ["dhaiya", "Dhaiya"], ["yoga", "Yoga (in a chart)"], ["dosha", "Dosha"], ["varga", "Divisional chart (varga)"],
  ["navamsa", "Navamsa (D9)"], ["dasamsa", "Dasamsa (D10)"], ["shadbala", "Shadbala (planet strength)"], ["ashtakavarga", "Ashtakavarga"],
  ["panchang", "Panchang"], ["tithi", "Tithi"], ["karana", "Karana"], ["nitya_yoga", "Yoga (of the day)"],
  ["rahu_kalam", "Rahu Kalam"], ["muhurat", "Muhurat"], ["hora", "Hora"], ["choghadiya", "Choghadiya"],
  ["tarabalam", "Tarabalam"], ["chandrabalam", "Chandrabalam"], ["varshaphal", "Varshaphal (yearly chart)"], ["muntha", "Muntha"],
  ["kp", "KP system"], ["guna_milan", "Guna Milan"], ["manglik", "Manglik (Kuja dosha)"], ["lal_kitab", "Lal Kitab"],
];

export const CHART_KINDS: Array<[string, string]> = [
  ["D1", "Rashi chart (D1)"], ["D2", "Hora (D2), wealth"], ["D3", "Drekkana (D3), siblings"], ["D4", "Chaturthamsa (D4), home"],
  ["D7", "Saptamsa (D7), children"], ["D9", "Navamsa (D9), marriage and strength"], ["D10", "Dasamsa (D10), career"],
  ["D12", "Dwadasamsa (D12), parents"], ["D16", "Shodasamsa (D16), vehicles and comforts"], ["D20", "Vimsamsa (D20), spiritual life"],
  ["D24", "Chaturvimsamsa (D24), education"], ["D27", "Bhamsa (D27), strengths"], ["D30", "Trimsamsa (D30), troubles"],
  ["D40", "Khavedamsa (D40)"], ["D45", "Akshavedamsa (D45)"], ["D60", "Shashtiamsa (D60)"],
];

const HOUSE_LABELS = [
  "1st house: self, body", "2nd house: money, family, speech", "3rd house: courage, siblings", "4th house: home, mother",
  "5th house: children, learning", "6th house: health, rivals, debts", "7th house: marriage, partners", "8th house: change, long life",
  "9th house: luck, father, faith", "10th house: work, status", "11th house: gains, friends", "12th house: loss, travel abroad, rest",
];

function build(): CatalogEntry[] {
  const out: CatalogEntry[] = [];
  const add = (key: string, group: string, label: string, hasTone = false) => out.push({ key, group, label, hasTone });
  add("disclaimer.general", "basics", "Disclaimer shown with every reading");
  add("note.single_placement", "basics", "Note: one placement is never the whole picture");
  add("note.unknown_time", "basics", "Note: birth time unknown, chart counted from the Moon");
  add("note.old_clock", "basics", "Note: born in India before 1956, check which clock was used");
  for (const [id, label] of GLOSSARY_TERMS) add(`glossary.${id}`, "glossary", label);
  for (const g of GRAHA_ORDER) add(`graha.${g}`, "graha", `${GRAHA_NAMES[g].name} (${GRAHA_NAMES[g].english})`);
  for (const r of RASHIS) add(`rashi.${r.id}`, "rashi", `Moon in ${r.name} (${r.english})`);
  for (const r of RASHIS) add(`lagna.${r.id}`, "lagna", `${r.name} (${r.english}) Lagna`);
  for (const n of NAKSHATRAS) add(`nakshatra.${n.id}`, "nakshatra", n.name);
  HOUSE_LABELS.forEach((label, i) => add(`house.${i + 1}`, "house", label));
  for (const g of GRAHA_ORDER) for (let h = 1; h <= 12; h++) add(`graha_in_house.${g}.${h}`, "graha_in_house", `${GRAHA_NAMES[g].name} in house ${h}`, true);
  for (const g of GRAHA_ORDER) for (const r of RASHIS) add(`graha_in_rashi.${g}.${r.id}`, "graha_in_rashi", `${GRAHA_NAMES[g].name} in ${r.name}`, true);
  for (const [id, label] of CHART_KINDS) add(`chart.${id}`, "chart", label);
  for (const g of GRAHA_ORDER) add(`dasha_lord.${g}`, "dasha_lord", `${GRAHA_NAMES[g].name} Mahadasha`, true);
  return out;
}

const extraEntries: CatalogEntry[] = [];
let cache: CatalogEntry[] | null = null;
let byKey: Map<string, CatalogEntry> | null = null;

/** Later rounds register their own groups and keys here at import time. */
export function registerCatalogEntries(group: { id: string; label: string }, entries: Array<Omit<CatalogEntry, "group">>): void {
  if (!TEXT_GROUPS.some((g) => g.id === group.id)) TEXT_GROUPS.push(group);
  for (const e of entries) extraEntries.push({ ...e, group: group.id });
  cache = null;
  byKey = null;
}

export function textCatalog(): CatalogEntry[] {
  if (!cache) {
    cache = [...build(), ...extraEntries];
    byKey = new Map(cache.map((e) => [e.key, e]));
  }
  return cache;
}

export function catalogEntry(key: string): CatalogEntry | undefined {
  textCatalog();
  return byKey!.get(key);
}

