// -----------------------------------------------------------------------------
// Jyotish Mitra round 44 — the built-in list of baby names.
//
// About 1,450 Indian names with a short meaning written for this app, each
// marked boy, girl or either, and with the styles it is used in: Sanskrit
// (names used all over India), Hindi, Telugu, Tamil, Kannada and modern.
// Each name's Nakshatra padas are worked out once from its first sound with
// the same table as the newborn report, so the list needs no hand-made
// syllable column. An astrologer's own approved names (the editor's list)
// are shown first and override a built-in name with the same spelling.
// -----------------------------------------------------------------------------
import { NAMES_1 } from "./babyNameData1.js";
import { NAMES_2 } from "./babyNameData2.js";
import { NAMES_3 } from "./babyNameData3.js";
import { NAMES_4 } from "./babyNameData4.js";
import { NAMES_5 } from "./babyNameData5.js";
import { PADA_SYLLABLES } from "./naming.js";
import { nameNakshatra, type BabyName, type Gender } from "./names.js";

export const NAME_STYLES = ["sanskrit", "hindi", "telugu", "tamil", "kannada", "modern"] as const;
export type NameStyle = (typeof NAME_STYLES)[number] | "any";

const STYLE_CODE: Record<string, (typeof NAME_STYLES)[number]> = { s: "sanskrit", h: "hindi", t: "telugu", m: "tamil", k: "kannada", n: "modern" };
const GENDER_CODE: Record<string, Gender> = { b: "boy", g: "girl", a: "any" };

export interface BuiltInName {
  name: string;
  gender: Gender;
  meaning: string;
  styles: Array<(typeof NAME_STYLES)[number]>;
  /** Nakshatra (1–27) and pada (1–4) pairs the first sound belongs to. */
  padas: Array<{ nakshatra: number; pada: number }>;
  /** True when the first sound is read approximately (a joined consonant such as Shr- or Pr-). */
  approximate: boolean;
}

function parse(raw: string): BuiltInName[] {
  const out: BuiltInName[] = [];
  for (const line of raw.split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("//")) continue;
    const [name, g, meaning, codes] = t.split("|");
    if (!name || !GENDER_CODE[g] || !meaning) continue;
    const styles = [...new Set((codes || "s").split("").map((c) => STYLE_CODE[c]).filter(Boolean))];
    // Tamil and Telugu spellings often write the soft T as "th" (Thenmozhi, Thilak): read it as T.
    let hits = nameNakshatra(name);
    if (!hits.length && /^th[eiou]/i.test(name)) hits = nameNakshatra(`T${name.slice(2)}`);
    out.push({
      name,
      gender: GENDER_CODE[g],
      meaning,
      styles,
      padas: hits.map((h) => ({ nakshatra: h.nakshatra, pada: h.pada })),
      approximate: hits.some((h) => h.approximate),
    });
  }
  return out;
}

let cache: BuiltInName[] | null = null;
/** The whole built-in list (parsed once). */
export function builtInNames(): BuiltInName[] {
  if (!cache) {
    const seen = new Set<string>();
    cache = [NAMES_1, NAMES_2, NAMES_3, NAMES_4, NAMES_5]
      .flatMap(parse)
      .filter((n) => {
        const k = n.name.toLowerCase();
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
  }
  return cache;
}

/** Does a name fit the chosen style? Sanskrit names are used in every Indian language; Modern stands alone. */
export function fitsStyle(n: Pick<BuiltInName, "styles">, style: NameStyle): boolean {
  if (style === "any") return true;
  if (style === "modern") return n.styles.includes("modern");
  if (style === "sanskrit") return n.styles.includes("sanskrit");
  return n.styles.includes(style) || n.styles.includes("sanskrit");
}

const fitsGender = (g: Gender, want: Gender) => want === "any" || g === want || g === "any";

/**
 * Built-in names whose first sound falls in any of the given padas, for a
 * boy, a girl or either, in a style. Names from the chosen regional style
 * come first, then Sanskrit names, each alphabetical.
 */
export function builtInBabyNames(padas: Array<{ nakshatra: number; pada: number }>, gender: Gender, style: NameStyle, limit = 300): BuiltInName[] {
  const want = new Set(padas.map((p) => `${p.nakshatra}.${p.pada}`));
  const regional = style !== "any" && style !== "sanskrit" && style !== "modern";
  return builtInNames()
    .filter((n) => fitsGender(n.gender, gender) && fitsStyle(n, style) && n.padas.some((p) => want.has(`${p.nakshatra}.${p.pada}`)))
    .sort((a, b) => {
      if (regional) {
        const ra = a.styles.includes(style as (typeof NAME_STYLES)[number]) ? 0 : 1;
        const rb = b.styles.includes(style as (typeof NAME_STYLES)[number]) ? 0 : 1;
        if (ra !== rb) return ra - rb;
      }
      return a.name.localeCompare(b.name);
    })
    .slice(0, limit);
}

/** The four padas of a Nakshatra. */
export const padasOf = (nakshatra: number) => [1, 2, 3, 4].map((pada) => ({ nakshatra, pada }));

/** How many built-in names each of the 108 padas has (for checks). */
export function padaCoverage(): Map<string, number> {
  const m = new Map<string, number>();
  for (const n of builtInNames()) for (const p of n.padas) m.set(`${p.nakshatra}.${p.pada}`, (m.get(`${p.nakshatra}.${p.pada}`) ?? 0) + 1);
  return m;
}

/** A name as the app shows it: the editor's own (approved) or a built-in one. */
export interface ShownName extends BabyName {
  builtIn: boolean;
  styles: string[];
}

/**
 * The editor's approved names first, then built-in names not already given
 * by the editor (same spelling), each with the pada sound it starts with.
 */
export function mergeNames(editor: BabyName[], builtIn: BuiltInName[], padas: Array<{ nakshatra: number; pada: number }>): ShownName[] {
  const want = new Set(padas.map((p) => `${p.nakshatra}.${p.pada}`));
  const taken = new Set(editor.map((n) => n.name.toLowerCase()));
  return [
    ...editor.map((n) => ({ ...n, builtIn: false, styles: n.origin ? [n.origin] : [] })),
    ...builtIn
      .filter((n) => !taken.has(n.name.toLowerCase()))
      .map((n) => {
        const p = n.padas.find((x) => want.has(`${x.nakshatra}.${x.pada}`)) ?? n.padas[0];
        return {
          id: `builtin:${n.name.toLowerCase()}`,
          name: n.name,
          syllable: p ? PADA_SYLLABLES[p.nakshatra - 1][p.pada - 1] : "",
          gender: n.gender,
          meaning: n.meaning,
          origin: n.styles.join(", "),
          approved: true,
          builtIn: true,
          styles: n.styles,
        };
      }),
  ];
}
