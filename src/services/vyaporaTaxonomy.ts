// -----------------------------------------------------------------------------
// src/services/vyaporaTaxonomy.ts — the shared Vyapora category catalogue.
//
// Lives in the database (migration 1739300000000_vyapora-categories) and is
// cached here for a minute. Users never change it; they only choose what
// THEY see (vyaporaPrefsService). Names come in 13 Indian languages; ids
// never change, so a listing's category stays stable whatever the language.
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";

export const VYAPORA_LANGUAGES = [
  { id: "en", name: "English" }, { id: "hi", name: "हिन्दी" }, { id: "te", name: "తెలుగు" }, { id: "ta", name: "தமிழ்" },
  { id: "kn", name: "ಕನ್ನಡ" }, { id: "ml", name: "മലയാളം" }, { id: "mr", name: "मराठी" }, { id: "bn", name: "বাংলা" },
  { id: "gu", name: "ગુજરાતી" }, { id: "pa", name: "ਪੰਜਾਬੀ" }, { id: "or", name: "ଓଡ଼ିଆ" }, { id: "as", name: "অসমীয়া" }, { id: "ur", name: "اردو" },
] as const;
export const LANG_IDS = new Set<string>(VYAPORA_LANGUAGES.map((l) => l.id));
export const LISTING_TYPES = ["b2b", "b2c", "rental", "service"] as const;
export type ListingType = (typeof LISTING_TYPES)[number];

interface CategoryRow { id: string; group_id: string; emoji: string; position: number; kind: "product" | "service"; listing_types: ListingType[]; attributes: string[]; is_active: boolean; replaced_by: string | null }
interface SubRow { id: string; category_id: string; position: number; is_active: boolean }
interface AttrRow { key: string; type: "text" | "number" | "select"; unit: string | null; options: string[] }
interface PresetRow { id: string; position: number; category_ids: string[] }

export interface Taxonomy {
  groups: { id: string; position: number }[];
  categories: CategoryRow[];
  byId: Map<string, CategoryRow>;
  subs: SubRow[];
  subById: Map<string, SubRow>;
  attrs: Map<string, AttrRow>;
  presets: PresetRow[];
  /** labels[kind][ref][lang] */
  labels: Map<string, Map<string, Record<string, string>>>;
  /** lowercased label (any language) → category ids, for search */
  searchIndex: { text: string; categoryId: string; subId?: string }[];
}

let cache: { at: number; t: Taxonomy } | null = null;
const TTL_MS = 60_000;

export function clearTaxonomyCache() { cache = null; }

/**
 * VYA-B11: search text is compared without the Hindi nukta (so "सब्जि" finds
 * "सब्ज़ियाँ") and in one Unicode form.
 */
export function normSearch(s: string): string {
  return String(s || "").normalize("NFD").replace(/[\u093C\u09BC\u0A3C\u0ABC\u0B3C]/g, "").normalize("NFC").toLowerCase().trim();
}

/**
 * Improvements round 10 (VYA-I08): common Roman spellings of Hindi and Telugu
 * words for things sold on Vyapora, so "tamatar" finds tomato listings and
 * "kapde" finds clothes. Keys are lower case; each maps to English words that
 * also appear in category names or in sellers' titles.
 */
export const ROMAN_ALIASES: Record<string, string[]> = {
  tamatar: ["tomato"], tamata: ["tomato"], tamatoes: ["tomato"], tomatar: ["tomato"],
  pyaz: ["onion"], pyaaz: ["onion"], kanda: ["onion"], ullipaya: ["onion"], ulli: ["onion"],
  aloo: ["potato"], alu: ["potato"], bangaladumpa: ["potato"],
  mirchi: ["chilli"], mirch: ["chilli"], mirapakaya: ["chilli"], mirapa: ["chilli"],
  sabzi: ["vegetable"], sabji: ["vegetable"], subzi: ["vegetable"], kuragayalu: ["vegetable"],
  aam: ["mango"], mamidi: ["mango"], kela: ["banana"], arati: ["banana"],
  chawal: ["rice"], chaval: ["rice"], dhaan: ["paddy"], dhan: ["paddy"], biyyam: ["rice"], vadlu: ["paddy"],
  gehu: ["wheat"], gehun: ["wheat"], godhumalu: ["wheat"], makka: ["maize"], makkai: ["maize"], mokkajonna: ["maize"],
  dal: ["pulses", "dal"], daal: ["pulses", "dal"], pappu: ["pulses", "dal"],
  haldi: ["turmeric"], pasupu: ["turmeric"], dhaniya: ["coriander"], dhania: ["coriander"], kali: ["pepper"], miriyalu: ["pepper"],
  doodh: ["milk"], dudh: ["milk"], palu: ["milk"], dahi: ["curd"], perugu: ["curd"], ghee: ["ghee"], neyyi: ["ghee"],
  gaay: ["cow"], gai: ["cow"], bhains: ["buffalo"], bakri: ["goat"], meka: ["goat"], murgi: ["poultry", "chicken"], kodi: ["poultry", "chicken"], anda: ["egg"], ande: ["egg"], guddu: ["egg"],
  beej: ["seed"], vittanalu: ["seed"], khaad: ["fertilizer", "manure"], khad: ["fertilizer", "manure"],
  kapde: ["clothes", "wear", "saree", "fabric"], kapda: ["clothes", "wear", "saree", "fabric"], kapada: ["clothes", "wear", "fabric"], battalu: ["clothes", "wear", "saree"],
  sadi: ["saree"], saadi: ["saree"], cheera: ["saree"], kurta: ["wear"],
  mitti: ["pottery"], matka: ["pottery"], kundalu: ["pottery"], baans: ["bamboo"], veduru: ["bamboo"],
  cement: ["cement"], ret: ["sand"], reth: ["sand"], isuka: ["sand"], eent: ["brick"], itukalu: ["brick"], sariya: ["steel", "tmt"],
  gaadi: ["vehicle", "truck"], gadi: ["vehicle", "truck"], bandi: ["vehicle"],
};

/** The words to search for: what was typed, plus English words for any Roman spelling in it. */
export function searchTerms(q: string): string[] {
  const typed = normSearch(q);
  const terms = new Set<string>(typed ? [typed] : []);
  for (const word of typed.split(/[^\p{L}\p{N}]+/u)) {
    for (const alias of ROMAN_ALIASES[word] || []) terms.add(alias);
  }
  return [...terms].slice(0, 6);
}

export async function getTaxonomy(): Promise<Taxonomy> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.t;
  const [g, c, s, a, p, l] = await Promise.all([
    pool.query<{ id: string; position: number }>(`SELECT id, position FROM vyapora_category_groups ORDER BY position`),
    pool.query<CategoryRow>(`SELECT * FROM vyapora_categories ORDER BY position`),
    pool.query<SubRow>(`SELECT * FROM vyapora_subcategories ORDER BY category_id, position`),
    pool.query<AttrRow>(`SELECT * FROM vyapora_attributes`),
    pool.query<PresetRow>(`SELECT * FROM vyapora_presets ORDER BY position`),
    pool.query<{ kind: string; ref: string; lang: string; label: string }>(`SELECT kind, ref, lang, label FROM vyapora_labels`),
  ]);
  const labels = new Map<string, Map<string, Record<string, string>>>();
  for (const r of l.rows) {
    const byRef = labels.get(r.kind) || labels.set(r.kind, new Map()).get(r.kind)!;
    (byRef.get(r.ref) || byRef.set(r.ref, {}).get(r.ref)!)[r.lang] = r.label;
  }
  const searchIndex: Taxonomy["searchIndex"] = [];
  for (const [ref, names] of labels.get("category") || []) for (const v of Object.values(names)) searchIndex.push({ text: normSearch(v), categoryId: ref });
  for (const [ref, names] of labels.get("subcategory") || []) for (const v of Object.values(names)) searchIndex.push({ text: normSearch(v), categoryId: ref.split(".")[0], subId: ref });
  const t: Taxonomy = {
    groups: g.rows, categories: c.rows, byId: new Map(c.rows.map((x) => [x.id, x])), subs: s.rows, subById: new Map(s.rows.map((x) => [x.id, x])),
    attrs: new Map(a.rows.map((x) => [x.key, x])), presets: p.rows, labels, searchIndex,
  };
  cache = { at: Date.now(), t };
  return t;
}

export function normLang(lang: unknown): string {
  const v = String(lang || "").toLowerCase().slice(0, 5);
  return LANG_IDS.has(v) ? v : "en";
}

/** Label in the chosen language, falling back to English (then the id). */
export function label(t: Taxonomy, kind: string, ref: string, lang: string): string {
  const names = t.labels.get(kind)?.get(ref);
  return names?.[lang] || names?.en || ref;
}

/** The whole catalogue in one language — what GET /vyapora/catalog returns. */
export async function catalogFor(langIn: unknown) {
  const t = await getTaxonomy();
  const lang = normLang(langIn);
  const L = (kind: string, ref: string) => label(t, kind, ref, lang);
  const En = (kind: string, ref: string) => label(t, kind, ref, "en");
  return {
    language: lang,
    languages: VYAPORA_LANGUAGES,
    groups: t.groups.map((g) => ({ id: g.id, label: L("group", g.id) })),
    listingTypes: LISTING_TYPES.map((id) => ({ id, label: L("listing_type", id), labelEn: En("listing_type", id) })),
    categories: t.categories.filter((c) => c.is_active).map((c) => ({
      id: c.id, group: c.group_id, emoji: c.emoji, kind: c.kind, label: L("category", c.id), labelEn: En("category", c.id),
      listingTypes: c.listing_types,
      subcategories: t.subs.filter((s) => s.category_id === c.id && s.is_active).map((s) => ({ id: s.id, label: L("subcategory", s.id), labelEn: En("subcategory", s.id) })),
      attributes: c.attributes.map((k) => t.attrs.get(k)).filter(Boolean).map((a) => ({
        key: a!.key, type: a!.type, unit: a!.unit, label: L("attribute", a!.key),
        options: a!.options.map((o) => ({ id: o, label: L("option", `${a!.key}.${o}`) })),
      })),
    })),
    presets: t.presets.map((p) => ({ id: p.id, label: L("preset", p.id), categoryIds: p.category_ids.filter((id) => t.byId.get(id)?.is_active) })),
  };
}

export class TaxonomyError extends Error {
  constructor(message: string) { super(message); }
}

/** An active official category (or throws). Retired ones point buyers/sellers to their replacement. */
export async function requireCategory(id: string) {
  const t = await getTaxonomy();
  const c = t.byId.get(id);
  if (!c) throw new TaxonomyError("Choose a category.");
  if (!c.is_active) throw new TaxonomyError(c.replaced_by ? "This category has changed. Please choose it again." : "This category is no longer available.");
  return c;
}

/**
 * Checks a listing's category, listing type, sub-category and detail fields
 * against the catalogue and returns the cleaned values.
 */
export async function validateListingTaxonomy(input: { category: string; listingType?: string | null; subcategory?: string | null; attributes?: Record<string, unknown> | null }) {
  const t = await getTaxonomy();
  const cat = await requireCategory(input.category);
  // Not chosen: retail if the category allows it (most common), else its first allowed type.
  const listingType = (input.listingType || (cat.listing_types.includes("b2c") ? "b2c" : cat.listing_types[0])) as ListingType;
  if (!cat.listing_types.includes(listingType)) {
    throw new TaxonomyError(`This category allows: ${cat.listing_types.map((x) => label(t, "listing_type", x, "en")).join(", ")}.`);
  }
  let subcategory: string | null = null;
  if (input.subcategory) {
    const s = t.subById.get(input.subcategory);
    if (!s || s.category_id !== cat.id || !s.is_active) throw new TaxonomyError("Choose a sub-category from the list.");
    subcategory = s.id;
  }
  const attributes: Record<string, string | number> = {};
  for (const [k, raw] of Object.entries(input.attributes || {})) {
    if (raw === null || raw === undefined || raw === "") continue;
    if (!cat.attributes.includes(k)) continue; // ignore fields this category doesn't use
    const a = t.attrs.get(k)!;
    if (a.type === "number") {
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0 || n > 10_000_000) throw new TaxonomyError(`${label(t, "attribute", k, "en")} should be a number.`);
      attributes[k] = Math.round(n * 100) / 100;
    } else if (a.type === "select") {
      if (!a.options.includes(String(raw))) throw new TaxonomyError(`Choose ${label(t, "attribute", k, "en").toLowerCase()} from the list.`);
      attributes[k] = String(raw);
    } else {
      const v = String(raw).trim().slice(0, 60);
      if (v) attributes[k] = v;
    }
  }
  return { cat, listingType, subcategory, attributes, kind: (listingType === "b2b" || listingType === "b2c" ? "product" : "service") as "product" | "service" };
}

/** Categories / sub-categories whose name in ANY language contains the search text. */
export async function categoriesMatching(q: string): Promise<{ categories: string[]; subs: string[] }> {
  const needles = searchTerms(q).filter((n) => n.length >= 2);
  if (needles.length === 0) return { categories: [], subs: [] };
  const t = await getTaxonomy();
  const categories = new Set<string>();
  const subs = new Set<string>();
  for (const e of t.searchIndex) {
    if (!needles.some((needle) => e.text.includes(needle))) continue;
    if (e.subId) subs.add(e.subId);
    else categories.add(e.categoryId);
  }
  return { categories: [...categories], subs: [...subs] };
}
