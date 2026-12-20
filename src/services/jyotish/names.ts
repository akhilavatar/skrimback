// -----------------------------------------------------------------------------
// Jyotish Mitra round 22 — names.
//
//   nameNakshatra   which Nakshatra pada (and so which Rashi) a name belongs
//                   to by its first sound, using the same pada table as the
//                   newborn report (naming.ts). Works on names written in
//                   English letters; the longest matching sound wins, and
//                   when two padas share a sound both are returned.
//   babyNames       the astrologer's list of names (empty until they add
//                   them), filtered by first sound and boy / girl / any.
//
// Name-based Rashi is a popular custom (Nama Rashi), separate from the
// birth Rashi; the app says so. Names are never logged.
// -----------------------------------------------------------------------------
import { pool } from "../../db/pool.js";
import { NAKSHATRAS } from "./chartService.js";
import { PADA_SYLLABLES } from "./naming.js";
import { registerCatalogEntries } from "./textCatalog.js";

registerCatalogEntries({ id: "names", label: "Names" }, [
  { key: "names.nama_rashi", label: "Nama Rashi: the sign of a name's first sound", hasTone: false },
  { key: "names.baby_intro", label: "Baby names: how the list is chosen", hasTone: false },
]);

/** Every sound in the table with its Nakshatra (1–27) and pada (1–4). "Ju / Khi" gives two sounds. */
const SOUNDS: Array<{ sound: string; nakshatra: number; pada: number }> = PADA_SYLLABLES.flatMap((padas, n) =>
  padas.flatMap((cell, p) => cell.split("/").map((x) => ({ sound: x.trim().toLowerCase(), nakshatra: n + 1, pada: p + 1 }))),
);

/** Pada → Rashi: 9 padas to a sign, from Ashwini's first pada in Mesha. */
export const padaRashi = (nakshatra: number, pada: number) => Math.floor(((nakshatra - 1) * 4 + (pada - 1)) / 9) + 1;

export interface NameNakshatra {
  /** True when the name starts with a joined consonant (Shr-, Kr-, Pr-…) read as its first letter with "a". */
  approximate: boolean;
  sound: string;
  nakshatra: number;
  nakshatraName: string;
  pada: number;
  rashi: number;
}

/** Light clean-up of English spellings: double vowels and "sh" / "ch" stay, everything else lower-case letters only. */
const clean = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "")
    .replace(/^aa/, "a")
    .replace(/^ee/, "i")
    .replace(/^oo/, "u");

function matchSounds(n: string): Array<(typeof SOUNDS)[number]> {
  let best = 0;
  for (const s of SOUNDS) if (n.startsWith(s.sound) && s.sound.length > best) best = s.sound.length;
  return best === 0 ? [] : SOUNDS.filter((s) => s.sound.length === best && n.startsWith(s.sound));
}

export function nameNakshatra(name: string): NameNakshatra[] {
  const n = clean(name);
  if (!n) return [];
  let hits = matchSounds(n);
  let approximate = false;
  // Joined consonants (Shreya, Krishna, Pratik, Swati): read the first consonant with "a".
  const joined = /^([bcdfghjklmnpqstvwxyz]+?h?)[rylvw](?=[aeiou])/.exec(n);
  if (joined && (hits.length === 0 || hits[0].sound.length < joined[1].length + 1)) {
    const alt = matchSounds(`${joined[1]}a`);
    if (alt.length) {
      hits = alt;
      approximate = true;
    }
  }
  return hits.map((s) => ({
    approximate,
    sound: PADA_SYLLABLES[s.nakshatra - 1][s.pada - 1],
    nakshatra: s.nakshatra,
    nakshatraName: NAKSHATRAS[s.nakshatra - 1].name,
    pada: s.pada,
    rashi: padaRashi(s.nakshatra, s.pada),
  }));
}

// ---- the astrologer's list ----

export type Gender = "boy" | "girl" | "any";

export interface BabyName {
  id: string;
  name: string;
  syllable: string;
  gender: Gender;
  meaning: string;
  origin: string;
  approved: boolean;
}

interface Row {
  id: string;
  name: string;
  syllable: string;
  gender: Gender;
  meaning: string;
  origin: string;
  approved: boolean;
}
const fromRow = (r: Row): BabyName => ({ id: r.id, name: r.name, syllable: r.syllable, gender: r.gender, meaning: r.meaning, origin: r.origin, approved: r.approved });

/** The sounds of one cell, for the list ("Ju / Khi" → ["ju", "khi"]). */
export const soundsOf = (cell: string) => cell.split("/").map((x) => x.trim().toLowerCase()).filter(Boolean);

/** Approved names starting with any of the sounds; "any" names show for both. */
export async function babyNames(sounds: string[], gender: Gender, limit = 200): Promise<BabyName[]> {
  const list = [...new Set(sounds.flatMap(soundsOf))];
  if (!list.length) return [];
  const r = await pool.query<Row>(
    `SELECT id, name, syllable, gender, meaning, origin, approved
       FROM jyotish_baby_names
      WHERE approved = true
        AND lower(syllable) = ANY($1::text[])
        AND ($2 = 'any' OR gender = $2 OR gender = 'any')
      ORDER BY name
      LIMIT $3`,
    [list, gender, limit],
  );
  return r.rows.map(fromRow);
}

/** Every name, for the editor screen. */
export async function allBabyNames(): Promise<BabyName[]> {
  const r = await pool.query<Row>(`SELECT id, name, syllable, gender, meaning, origin, approved FROM jyotish_baby_names ORDER BY lower(syllable), name LIMIT 5000`);
  return r.rows.map(fromRow);
}

export type SaveNameResult = { ok: true; name: BabyName } | { ok: false; reason: "duplicate" };

export async function addBabyName(by: string, n: { name: string; syllable: string; gender: Gender; meaning: string; origin: string; approved: boolean }): Promise<SaveNameResult> {
  const r = await pool.query<Row>(
    `INSERT INTO jyotish_baby_names (name, syllable, gender, meaning, origin, approved, created_by)
          VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT DO NOTHING
     RETURNING id, name, syllable, gender, meaning, origin, approved`,
    [n.name, n.syllable, n.gender, n.meaning, n.origin, n.approved, by],
  );
  return r.rows[0] ? { ok: true, name: fromRow(r.rows[0]) } : { ok: false, reason: "duplicate" };
}

export async function setBabyNameApproved(id: string, approved: boolean): Promise<BabyName | null> {
  const r = await pool.query<Row>(
    `UPDATE jyotish_baby_names SET approved = $2, updated_at = now() WHERE id = $1 RETURNING id, name, syllable, gender, meaning, origin, approved`,
    [id, approved],
  );
  return r.rows[0] ? fromRow(r.rows[0]) : null;
}

export async function removeBabyName(id: string): Promise<boolean> {
  const r = await pool.query(`DELETE FROM jyotish_baby_names WHERE id = $1`, [id]);
  return (r.rowCount ?? 0) > 0;
}

/** Is this one of the table's sounds? (The editor picks from them.) */
export const isKnownSound = (s: string) => SOUNDS.some((x) => x.sound === s.trim().toLowerCase());
