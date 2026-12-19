// -----------------------------------------------------------------------------
// Jyotish Mitra round 1 — input validation for src/jyotishRegistry.ts.
// -----------------------------------------------------------------------------
import { z } from "zod";
import { isValidTimeZone, wallClockMs } from "../services/jyotish/birthTime.js";
import { JYOTISH_LANGUAGE_CODES } from "../services/jyotish/languages.js";

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD");
const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, "time must be HH:MM (24-hour)");

/** Birth years the engine is checked for. */
export const MIN_BIRTH_YEAR = 1800;
export const MAX_BIRTH_YEAR = 2200;

export const chartRequestSchema = z
  .object({
    date: dateSchema,
    time: timeSchema.optional(),
    timeAccuracy: z.enum(["exact", "approximate", "unknown"]).default("exact"),
    timeWindowMinutes: z.number().int().min(5).max(240).optional(),
    latitude: z.number().min(-89.9).max(89.9),
    longitude: z.number().min(-180).max(180),
    timeZone: z.string().trim().min(1).max(64).refine((tz) => isValidTimeZone(tz), "Unknown time zone").optional(),
    utcOffsetMinutes: z.number().min(-14 * 60).max(14 * 60).optional(),
    nodeType: z.enum(["mean", "true"]).optional(),
  })
  .refine((b) => b.timeAccuracy === "unknown" || !!b.time, { message: "time is required unless timeAccuracy is unknown", path: ["time"] })
  .refine((b) => b.timeZone !== undefined || b.utcOffsetMinutes !== undefined, { message: "timeZone or utcOffsetMinutes is required", path: ["timeZone"] })
  .refine((b) => wallClockMs(b.date, b.time ?? "12:00") !== null, { message: "That date doesn't exist", path: ["date"] })
  .refine(
    (b) => {
      const y = Number(b.date.slice(0, 4));
      return y >= MIN_BIRTH_YEAR && y <= MAX_BIRTH_YEAR;
    },
    { message: `Birth year must be between ${MIN_BIRTH_YEAR} and ${MAX_BIRTH_YEAR}`, path: ["date"] },
  );

export const placeSearchQuerySchema = z.object({
  q: z.string().trim().min(2, "Type at least 2 letters").max(80),
});

// ---- Round 2: explanation library ----

const langSchema = z.string().trim().min(2).max(5).refine((l) => JYOTISH_LANGUAGE_CODES.has(l), "Unknown language");
const textKeySchema = z.string().trim().min(3).max(80).regex(/^[a-z0-9_.]+$/i, "Invalid text key");

export const textsQuerySchema = z
  .object({
    lang: langSchema.default("en"),
    keys: z
      .string()
      .max(8000)
      .optional()
      .transform((v) => (v ? v.split(",").map((k) => k.trim()).filter(Boolean) : [])),
    prefix: z.string().trim().max(40).regex(/^[a-z0-9_.]+$/i).optional(),
  })
  .refine((q) => q.keys.length > 0 || !!q.prefix, { message: "keys or prefix is required" })
  .refine((q) => q.keys.length <= 300, { message: "Ask for at most 300 texts at a time" });

export const editorLangQuerySchema = z.object({ lang: langSchema.default("en") });
export const editorKeyParamSchema = z.object({ key: textKeySchema });

export const saveDraftSchema = z.object({
  lang: langSchema,
  title: z.string().trim().min(1, "Add a title").max(120),
  simple: z.string().trim().min(1, "Add the plain explanation").max(2000),
  detail: z.string().trim().max(4000).nullable().optional(),
  tone: z.enum(["supportive", "mixed", "challenging"]).nullable().optional(),
});

export const langBodySchema = z.object({ lang: langSchema });

// ---- Round 3: birth profiles ----
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const profileIdParamSchema = z.object({ id: z.string().regex(UUID_RE, "Invalid profile") });

export const profileBodySchema = z
  .object({
    name: z.string().trim().min(1, "Add a name").max(80),
    relation: z.enum(["self", "family", "friend", "child", "other"]),
    date: dateSchema,
    time: timeSchema.nullable().optional(),
    timeAccuracy: z.enum(["exact", "approximate", "unknown"]),
    timeWindowMinutes: z.number().int().min(5).max(240).nullable().optional(),
    latitude: z.number().min(-89.9).max(89.9),
    longitude: z.number().min(-180).max(180),
    placeLabel: z.string().trim().max(160).nullable().optional(),
    timeZone: z.string().trim().min(1).max(64).refine((tz) => isValidTimeZone(tz), "Unknown time zone").nullable().optional(),
    utcOffsetMinutes: z.number().int().min(-14 * 60).max(14 * 60).nullable().optional(),
    consentConfirmed: z.boolean().optional(),
  })
  .refine((b) => b.timeAccuracy === "unknown" || !!b.time, { message: "Add the birth time, or choose 'I don't know'", path: ["time"] })
  .refine((b) => !!b.timeZone || typeof b.utcOffsetMinutes === "number", { message: "Pick the birth place again", path: ["timeZone"] })
  .refine((b) => wallClockMs(b.date, b.time ?? "12:00") !== null, { message: "That date doesn't exist", path: ["date"] })
  .refine((b) => {
    const y = Number(b.date.slice(0, 4));
    return y >= MIN_BIRTH_YEAR && y <= MAX_BIRTH_YEAR;
  }, { message: `Birth year must be between ${MIN_BIRTH_YEAR} and ${MAX_BIRTH_YEAR}`, path: ["date"] })
  .refine((b) => new Date(`${b.date}T00:00:00Z`).getTime() <= Date.now() + 86_400_000, { message: "The birth date can't be in the future", path: ["date"] })
  .refine((b) => b.relation === "self" || b.consentConfirmed === true, {
    message: "Please confirm you have this person's permission (or are their parent or guardian)",
    path: ["consentConfirmed"],
  });

export const profileChartQuerySchema = z.object({ nodeType: z.enum(["mean", "true"]).optional() });
