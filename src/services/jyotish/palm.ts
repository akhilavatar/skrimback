// -----------------------------------------------------------------------------
// Jyotish Mitra palmistry round P1 (Jan 2027): rules and saved answers.
//
// The app measures the hand on the phone (MediaPipe Hand Landmarker, round P2)
// and sends only numbers: palm length / width, middle finger / palm length,
// index / ring finger. The line shapes come from a picture quiz (round P3).
// The photo is never uploaded or saved.
//
// Safety: the life line is read as energy and vitality of spirit, never as
// length of life; nothing here reads health or disease; marriage lines are
// tendencies, never counts or dates. Own hand only (the "self" profile).
// -----------------------------------------------------------------------------
import { pool } from "../../db/pool.js";
import { registerCatalogEntries } from "./textCatalog.js";

export const PALM_OPTIONS = {
  shape: ["earth", "air", "fire", "water"],
  life: ["long_deep", "short", "faint", "broken", "chained", "double"],
  head: ["straight", "curved", "sloping", "short", "forked"],
  heart: ["curved_up", "straight", "short", "long_to_index", "broken"],
  fate: ["none", "strong", "from_life", "from_moon", "broken"],
  sun: ["none", "present", "strong"],
  marriage: ["none", "clear", "several"],
  fingers: ["index_long", "equal", "ring_long"],
  thumb: ["long", "medium", "short"],
  mounts: ["jupiter", "saturn", "apollo", "mercury", "venus", "moon", "mars"],
} as const;
type Opt = typeof PALM_OPTIONS;
export type PalmLineField = "life" | "head" | "heart" | "fate" | "sun" | "marriage";
const LINE_FIELDS: PalmLineField[] = ["life", "head", "heart", "fate", "sun", "marriage"];
/** Lines the phone can find on the photo by itself (round P4). */
export const PALM_AUTO_FIELDS = ["heart", "head", "life", "fate"] as const;

export interface PalmMeasures {
  /** Palm length / palm width (wrist to middle-finger base, across the knuckles). */
  palmRatio: number;
  /** Middle finger length / palm length. */
  fingerRatio: number;
  /** Index finger length / ring finger length. */
  indexRing: number;
}

export interface PalmAnswers {
  hand: "left" | "right";
  source: "photo" | "quiz";
  measures: PalmMeasures | null;
  shape: Opt["shape"][number] | null;
  life: Opt["life"][number] | null;
  head: Opt["head"][number] | null;
  heart: Opt["heart"][number] | null;
  fate: Opt["fate"][number] | null;
  sun: Opt["sun"][number] | null;
  marriage: Opt["marriage"][number] | null;
  fingers: Opt["fingers"][number] | null;
  thumb: Opt["thumb"][number] | null;
  mounts: Array<Opt["mounts"][number]>;
  /** Lines the phone found on the photo (round P4); the rest were picked by the user or left empty. */
  auto?: Array<(typeof PALM_AUTO_FIELDS)[number]>;
}

export const PALM_SECTIONS = ["nature", "mind", "love", "work", "energy"] as const;
export type PalmSection = (typeof PALM_SECTIONS)[number];

registerCatalogEntries({ id: "palmistry", label: "Palmistry" }, [
  { key: "palm.intro", label: "Palmistry: how it works here", hasTone: false },
  { key: "palm.disclaimer", label: "Palmistry: disclaimer", hasTone: false },
  { key: "palm.life_note", label: "Palmistry: the life line is not length of life", hasTone: false },
  { key: "palm.privacy", label: "Palmistry: the photo stays on the phone", hasTone: false },
  ...PALM_SECTIONS.map((s) => ({ key: `palm.section.${s}`, label: `Palmistry section: ${s}`, hasTone: false })),
  ...(Object.entries(PALM_OPTIONS) as Array<[keyof Opt, readonly string[]]>).flatMap(([field, values]) =>
    values.map((v) => ({ key: `palm.${field}.${v}`, label: `Palmistry: ${field} ${v.replace(/_/g, " ")}`, hasTone: false })),
  ),
  ...LINE_FIELDS.map((f) => ({ key: `palm.general.${f}`, label: `Palmistry: ${f} line in general (not picked)`, hasTone: false })),
]);

/** The traditional hand type from measurements: square or long palm, short or long fingers. */
export function shapeFromMeasures(m: PalmMeasures): Opt["shape"][number] {
  const longPalm = m.palmRatio >= 1.15;
  const longFingers = m.fingerRatio >= 0.8;
  if (!longPalm) return longFingers ? "air" : "earth";
  return longFingers ? "water" : "fire";
}

/** Index against ring finger, with a small margin for "about equal". */
export function fingersFromMeasures(m: PalmMeasures): Opt["fingers"][number] {
  if (m.indexRing > 1.03) return "index_long";
  if (m.indexRing < 0.97) return "ring_long";
  return "equal";
}

export interface PalmReading {
  shape: PalmAnswers["shape"];
  fingers: PalmAnswers["fingers"];
  sections: Array<{ id: PalmSection; keys: string[] }>;
  keys: string[];
  /** Quiz answers still empty (the app nudges to finish). */
  missing: string[];
  /** Lines not picked, shown with their general meaning so no part is empty (round P4). */
  general: PalmLineField[];
}

export function palmReading(a: PalmAnswers): PalmReading {
  const shape = a.shape ?? (a.measures ? shapeFromMeasures(a.measures) : null);
  const fingers = a.fingers ?? (a.measures ? fingersFromMeasures(a.measures) : null);
  const k = (field: string, v: string | null) => (v ? [`palm.${field}.${v}`] : []);
  // A line the user was not sure about shows its general meaning, marked as general.
  const general = LINE_FIELDS.filter((f) => !a[f]);
  const line = (f: PalmLineField) => (a[f] ? [`palm.${f}.${a[f]}`] : [`palm.general.${f}`]);
  const sections: PalmReading["sections"] = [
    { id: "nature", keys: [...k("shape", shape), ...k("thumb", a.thumb), ...k("fingers", fingers)] },
    { id: "mind", keys: [...line("head"), ...a.mounts.filter((m) => m === "mercury" || m === "moon").map((m) => `palm.mounts.${m}`)] },
    { id: "love", keys: [...line("heart"), ...line("marriage"), ...a.mounts.filter((m) => m === "venus").map((m) => `palm.mounts.${m}`)] },
    { id: "work", keys: [...line("fate"), ...line("sun"), ...a.mounts.filter((m) => m === "jupiter" || m === "saturn" || m === "apollo" || m === "mars").map((m) => `palm.mounts.${m}`)] },
    { id: "energy", keys: [...line("life"), "palm.life_note"] },
  ];
  const missing: string[] = (["shape", "life", "head", "heart", "fate", "sun", "marriage", "thumb"] as const).filter((f) => (f === "shape" ? !shape : !a[f]));
  if (!fingers) missing.push("fingers");
  const keys = ["palm.intro", ...PALM_SECTIONS.map((s) => `palm.section.${s}`), ...sections.flatMap((s) => s.keys), "palm.privacy", "palm.disclaimer"];
  return { shape, fingers, sections, keys: [...new Set(keys)], missing, general };
}

// ---- storage (answers only, never a photo) ----

export async function getPalmAnswers(ownerId: string, profileId: string): Promise<PalmAnswers | null> {
  const { rows } = await pool.query<{ answers: PalmAnswers }>(`SELECT answers FROM jyotish_palm_answers WHERE owner_user_id = $1 AND profile_id = $2`, [ownerId, profileId]);
  return rows[0]?.answers ?? null;
}

export async function savePalmAnswers(ownerId: string, profileId: string, a: PalmAnswers): Promise<void> {
  await pool.query(
    `INSERT INTO jyotish_palm_answers (profile_id, owner_user_id, answers, updated_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (profile_id) DO UPDATE SET answers = EXCLUDED.answers, updated_at = now()
     WHERE jyotish_palm_answers.owner_user_id = EXCLUDED.owner_user_id`,
    [profileId, ownerId, JSON.stringify(a)],
  );
}

export async function deletePalmAnswers(ownerId: string, profileId: string): Promise<boolean> {
  const r = await pool.query(`DELETE FROM jyotish_palm_answers WHERE owner_user_id = $1 AND profile_id = $2`, [ownerId, profileId]);
  return (r.rowCount ?? 0) > 0;
}
