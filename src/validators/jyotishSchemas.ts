// -----------------------------------------------------------------------------
// Jyotish Mitra round 1 — input validation for src/jyotishRegistry.ts.
// -----------------------------------------------------------------------------
import { z } from "zod";
import { isValidTimeZone, wallClockMs } from "../services/jyotish/birthTime.js";
import { JYOTISH_LANGUAGE_CODES } from "../services/jyotish/languages.js";
import { VASTU } from "../services/jyotish/vastu.js";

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

/** Ask Jyotish Mitra round 5: a typed question to match to the catalogue (never stored). */
export const askMatchBodySchema = z.object({
  text: z.string().trim().min(2, "Type a question").max(300, "That's a bit long. Try a shorter question."),
  lang: z.string().regex(/^[a-z]{2,3}$/).default("en"),
});

/** Ask Jyotish Mitra: a profile and a catalogue question id. */
export const askParamSchema = z.object({ id: z.string().regex(UUID_RE, "Invalid profile"), qid: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/, "Unknown question") });

export const profileBodySchema = z
  .object({
    name: z.string().trim().min(1, "Add a name").max(80),
    relation: z.enum(["self", "family", "friend", "child", "other"]),
    /** Round 40: optional, so older app versions keep working. */
    gender: z.enum(["male", "female", "other"]).nullable().optional(),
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

// ---- Round 6: Panchang ----

const PANCHANG_MIN_YEAR = 1900;
const PANCHANG_MAX_YEAR = 2100;
const placeQuery = {
  // Rounded to about a kilometre: enough for sunrise to the second, and it lets results be shared in the cache.
  lat: z.coerce.number().min(-60).max(60, "Panchang works up to 60° north or south").transform((v) => Math.round(v * 100) / 100),
  lon: z.coerce.number().min(-180).max(180).transform((v) => Math.round(v * 100) / 100),
  tz: z.string().trim().min(1).max(64).refine((tz) => isValidTimeZone(tz), "Unknown time zone"),
};

export const panchangQuerySchema = z
  .object({ date: dateSchema, ...placeQuery, profileId: z.string().regex(UUID_RE, "Invalid profile").optional() })
  .refine((q) => wallClockMs(q.date, "12:00") !== null, { message: "That date doesn't exist", path: ["date"] })
  .refine(
    (q) => {
      const y = Number(q.date.slice(0, 4));
      return y >= PANCHANG_MIN_YEAR && y <= PANCHANG_MAX_YEAR;
    },
    { message: `Year must be between ${PANCHANG_MIN_YEAR} and ${PANCHANG_MAX_YEAR}`, path: ["date"] },
  );

export const panchangMonthQuerySchema = z.object({
  year: z.coerce.number().int().min(PANCHANG_MIN_YEAR).max(PANCHANG_MAX_YEAR),
  month: z.coerce.number().int().min(1).max(12),
  ...placeQuery,
});

// ---- Round 7: festival calendar and Tithi birthday ----

export const calendarYearQuerySchema = z.object({
  year: z.coerce.number().int().min(PANCHANG_MIN_YEAR).max(PANCHANG_MAX_YEAR),
  ...placeQuery,
});

// ---- Round 8: dashas, transits, Varshaphal ----

export const atDateQuerySchema = z.object({
  at: dateSchema.refine((d) => wallClockMs(d, "12:00") !== null, "That date doesn't exist").optional(),
  years: z.coerce.number().int().min(1).max(12).default(5),
});

// 3D round J5: planet positions day by day for the moving transits view.
export const transitPathQuerySchema = z.object({
  from: dateSchema.refine((d) => wallClockMs(d, "12:00") !== null, "That date doesn't exist"),
  days: z.coerce.number().int().min(1).max(400).default(365),
  step: z.coerce.number().int().min(1).max(7).default(1),
});

export const varshaphalQuerySchema = z.object({
  year: z.coerce.number().int().min(PANCHANG_MIN_YEAR).max(PANCHANG_MAX_YEAR),
  lat: z.coerce.number().min(-66).max(66).optional(),
  lon: z.coerce.number().min(-180).max(180).optional(),
});

// ---- Round 9: horoscopes, day score, settings ----

const tzSchema = z.string().trim().min(1).max(64).refine((tz) => isValidTimeZone(tz), "Unknown time zone");

export const horoscopeQuerySchema = z
  .object({
    period: z.enum(["day", "week", "month", "year"]).default("day"),
    date: dateSchema,
    tz: tzSchema.default("Asia/Kolkata"),
  })
  .refine((q) => wallClockMs(q.date, "12:00") !== null, { message: "That date doesn't exist", path: ["date"] })
  .refine((q) => {
    const y = Number(q.date.slice(0, 4));
    return y >= PANCHANG_MIN_YEAR && y <= PANCHANG_MAX_YEAR;
  }, { message: `Year must be between ${PANCHANG_MIN_YEAR} and ${PANCHANG_MAX_YEAR}`, path: ["date"] });

export const dayScoreQuerySchema = z
  .object({ date: dateSchema, ...placeQuery })
  .refine((q) => wallClockMs(q.date, "12:00") !== null, { message: "That date doesn't exist", path: ["date"] });

export const monthScoresQuerySchema = panchangMonthQuerySchema;

/** Round 43: the personal horoscope for one saved person, at their chosen place. */
export const personalHoroscopeQuerySchema = z
  .object({ period: z.enum(["day", "week", "month", "year"]).default("day"), date: dateSchema, ...placeQuery })
  .refine((q) => wallClockMs(q.date, "12:00") !== null, { message: "That date doesn't exist", path: ["date"] })
  .refine((q) => {
    const y = Number(q.date.slice(0, 4));
    return y >= 1900 && y <= 2100;
  }, { message: "Choose a date between 1900 and 2100", path: ["date"] });

/** Round 47: twelve months from the month of `date`, at the person's chosen place. */
export const yearAheadQuerySchema = z
  .object({ date: dateSchema, ...placeQuery })
  .refine((q) => wallClockMs(q.date, "12:00") !== null, { message: "That date doesn't exist", path: ["date"] })
  .refine((q) => {
    const y = Number(q.date.slice(0, 4));
    return y >= 1900 && y <= 2099;
  }, { message: "Choose a date between 1900 and 2099", path: ["date"] });

export const settingsBodySchema = z.object({
  dailyPush: z.boolean(),
  profileId: z.string().regex(UUID_RE, "Invalid profile").nullable(),
  pushHour: z.number().int().min(0).max(23),
  timeZone: tzSchema,
});

// ---- Round 11: matching ----

export const matchBodySchema = z
  .object({
    groomProfileId: z.string().regex(UUID_RE, "Invalid profile"),
    brideProfileId: z.string().regex(UUID_RE, "Invalid profile"),
  })
  .refine((b) => b.groomProfileId !== b.brideProfileId, { message: "Pick two different people", path: ["brideProfileId"] });

/** Round 6b (Jan 2027): friendship, business or emotional match between two saved profiles. */
export const pairMatchBodySchema = z
  .object({
    aProfileId: z.string().regex(UUID_RE, "Invalid profile"),
    bProfileId: z.string().regex(UUID_RE, "Invalid profile"),
    kind: z.enum(["friendship", "business", "emotional"]),
  })
  .refine((b) => b.aProfileId !== b.bProfileId, { message: "Pick two different people", path: ["bProfileId"] });

// ---- Round 13: Muhurat and Prashna ----

const bodyPlace = {
  latitude: z.number().min(-60).max(60).transform((v) => Math.round(v * 100) / 100),
  longitude: z.number().min(-180).max(180).transform((v) => Math.round(v * 100) / 100),
  timeZone: tzSchema,
};

export const muhuratBodySchema = z
  .object({
    event: z.enum(["marriage", "griha_pravesh", "vehicle", "business", "namkaran", "travel", "property", "general"]),
    from: dateSchema,
    days: z.number().int().min(1).max(60).default(30),
    ...bodyPlace,
    profileIds: z.array(z.string().regex(UUID_RE, "Invalid profile")).max(2).default([]),
  })
  .refine((b) => wallClockMs(b.from, "12:00") !== null, { message: "That date doesn't exist", path: ["from"] })
  .refine((b) => {
    const y = Number(b.from.slice(0, 4));
    return y >= PANCHANG_MIN_YEAR && y <= PANCHANG_MAX_YEAR;
  }, { message: `Year must be between ${PANCHANG_MIN_YEAR} and ${PANCHANG_MAX_YEAR}`, path: ["from"] });

export const prashnaBodySchema = z.object({
  topic: z.enum(["marriage", "job", "health", "money", "lost", "travel", "property", "education", "legal", "general"]),
  latitude: z.number().min(-66).max(66),
  longitude: z.number().min(-180).max(180),
});

// ---- Round 14: numerology, Tarot ----

export const numerologyBodySchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    date: dateSchema,
    system: z.enum(["chaldean", "pythagorean"]).default("chaldean"),
  })
  .refine((b) => wallClockMs(b.date, "12:00") !== null, { message: "That date doesn't exist", path: ["date"] });

/** Round 6b (Jan 2027): name match; dates are optional and add the destiny numbers. */
export const nameMatchBodySchema = z
  .object({
    nameA: z.string().trim().min(1).max(80),
    nameB: z.string().trim().min(1).max(80),
    dateA: dateSchema.optional(),
    dateB: dateSchema.optional(),
    system: z.enum(["chaldean", "pythagorean"]).default("chaldean"),
  })
  .refine((b) => !b.dateA || wallClockMs(b.dateA, "12:00") !== null, { message: "That date doesn't exist", path: ["dateA"] })
  .refine((b) => !b.dateB || wallClockMs(b.dateB, "12:00") !== null, { message: "That date doesn't exist", path: ["dateB"] });

export const tarotBodySchema = z.object({ spread: z.enum(["one", "three", "choice", "five"]).default("three") });

// ---- Round 16: rolling out languages ----

export const exportQuerySchema = z.object({ lang: langSchema });

/** One spreadsheet row, already read by the app. Length limits are checked per row so one bad row doesn't fail the batch. */
const importRowSchema = z.object({
  key: textKeySchema,
  title: z.string().max(2000),
  simple: z.string().max(8000),
  detail: z.string().max(12000).nullable().optional(),
  tone: z
    .union([z.enum(["supportive", "mixed", "challenging"]), z.literal("")])
    .nullable()
    .optional()
    .transform((t) => (t ? t : null)),
});

export const importBodySchema = z.object({
  lang: langSchema.refine((l) => l !== "en", "English is written in the editor, not imported"),
  rows: z.array(importRowSchema).min(1, "No rows to import").max(200, "Send at most 200 rows at a time"),
});

export const approveAllBodySchema = z.object({
  lang: langSchema,
  expectedCount: z.number().int().min(1).max(100000),
});

// ---- Round 21: lucky times, marriage Nakshatras, house facing, place near me ----

/** The place and date are optional together: without them the lucky Horas are left out. */
export const extrasQuerySchema = z
  .object({
    date: dateSchema.optional(),
    lat: placeQuery.lat.optional(),
    lon: placeQuery.lon.optional(),
    tz: placeQuery.tz.optional(),
  })
  .refine((q) => [q.date, q.lat, q.lon, q.tz].every((v) => v === undefined) || [q.date, q.lat, q.lon, q.tz].every((v) => v !== undefined), {
    message: "Send the date, lat, lon and tz together",
  })
  .refine((q) => !q.date || wallClockMs(q.date, "12:00") !== null, { message: "That date doesn't exist", path: ["date"] });

/** A Nakshatra (1–27) and a sign it actually touches (1–12). */
export const nakshatraTableQuerySchema = z
  .object({
    nakshatra: z.coerce.number().int().min(1).max(27),
    rashi: z.coerce.number().int().min(1).max(12),
    side: z.enum(["groom", "bride"]).default("groom"),
  })
  .refine(
    (q) => {
      const start = (q.nakshatra - 1) * (360 / 27);
      const end = q.nakshatra * (360 / 27);
      return Math.floor(start / 30) + 1 === q.rashi || Math.floor((end - 1e-9) / 30) + 1 === q.rashi;
    },
    { message: "That Nakshatra isn't in that sign", path: ["rashi"] },
  );

export const facingQuerySchema = z.object({
  dir: z.enum(["N", "NE", "E", "SE", "S", "SW", "W", "NW"]),
  profileId: z.string().regex(UUID_RE, "Invalid profile").optional(),
});

/** Home Vastu check (Jan 2027): a home laid out on the compass grid. Nothing is stored. */
const vastuDir = z.enum(["N", "NE", "E", "SE", "S", "SW", "W", "NW"]);
const vastuRoom = z.string().refine((r) => Object.prototype.hasOwnProperty.call(VASTU, r), "Unknown part of the home");
const vastuCell = z.array(vastuRoom).max(8, "Too many rooms in one box");
export const vastuHomeBodySchema = z.object({
  kind: z.enum(["flat", "house", "plot"]),
  cells: z
    .object({ N: vastuCell, NE: vastuCell, E: vastuCell, SE: vastuCell, S: vastuCell, SW: vastuCell, W: vastuCell, NW: vastuCell, C: vastuCell })
    .partial()
    .strict(),
  missing: z.array(vastuDir).max(5, "At least four outer boxes must be part of the home").optional(),
  doorFacing: vastuDir.optional(),
  habits: z.object({ sleepHead: vastuDir.optional(), cookFacing: vastuDir.optional(), workFacing: vastuDir.optional() }).strict().optional(),
  plot: z
    .object({ higherSide: z.union([vastuDir, z.literal("flat")]).optional(), roads: z.array(z.enum(["N", "E", "S", "W"])).max(4).optional() })
    .strict()
    .optional(),
  lengthFt: z.number().positive().max(2000).optional(),
  widthFt: z.number().positive().max(2000).optional(),
  /** Round 4: the home drawn to scale (used instead of cells and missing). */
  detail: z
    .object({
      width: z.number().positive().max(5000),
      height: z.number().positive().max(5000),
      topBearing: z.number().min(0).max(360),
      boxes: z
        .array(
          z.object({
            room: z.union([vastuRoom, z.literal("cut")]),
            x: z.number().min(-5000).max(5000),
            y: z.number().min(-5000).max(5000),
            w: z.number().positive().max(5000),
            h: z.number().positive().max(5000),
          }).strict(),
        )
        .max(60, "Too many rooms"),
      door: z.object({ x: z.number().min(-5000).max(5000), y: z.number().min(-5000).max(5000) }).strict().optional(),
      roadHits: z.enum(["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"]).optional(),
    })
    .strict()
    .optional(),
  /** Round 3: a saved birth profile of the caller, for "does this home suit me?". */
  profileId: z.string().regex(UUID_RE, "Invalid profile").optional(),
}).strict();

/** The device's position, rounded to about a kilometre before use. */
export const nearPlaceQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90).transform((v) => Math.round(v * 100) / 100),
  lon: z.coerce.number().min(-180).max(180).transform((v) => Math.round(v * 100) / 100),
});

// ---- Round 27: KP horary and the KP birth-time check ----

export const kpHoraryQuerySchema = nearPlaceQuerySchema.extend({
  number: z.coerce.number().int("Pick a whole number").min(1, "Pick a number from 1 to 249").max(249, "Pick a number from 1 to 249"),
});
export const kpTimeCheckQuerySchema = nearPlaceQuerySchema;

// ---- Round 29: KP transits ----
const grahaIdSchema = z.enum(["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn", "rahu", "ketu"]);
export const kpTransitQuerySchema = z.object({
  planet: grahaIdSchema,
  days: z.coerce.number().int().min(1).max(1098).default(30),
  star: grahaIdSchema.optional(),
  sub: grahaIdSchema.optional(),
});

// ---- Round 22: names and baby names ----

export const nameQuerySchema = z.object({ name: z.string().trim().min(1, "Type a name").max(60) });
const genderSchema = z.enum(["boy", "girl", "any"]);
export const babyNamesQuerySchema = z.object({
  sounds: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 12)),
  gender: genderSchema.default("any"),
});
/** Round 44: the style of names to suggest; "any" shows every style. */
const nameStyleSchema = z.enum(["sanskrit", "hindi", "telugu", "tamil", "kannada", "modern", "any"]);
export const profileBabyNamesQuerySchema = z.object({ gender: genderSchema.default("any"), style: nameStyleSchema.default("any") });
/**
 * Round 44: names straight from a baby's birth details, with no saved profile.
 * Sent as a POST body so the birth details never appear in a web address.
 */
export const babyFromBirthBodySchema = z
  .object({
    date: dateSchema,
    time: timeSchema,
    latitude: z.number().min(-89.9).max(89.9),
    longitude: z.number().min(-180).max(180),
    timeZone: z.string().trim().min(1).max(64).refine((tz) => isValidTimeZone(tz), "Unknown time zone"),
    gender: z.enum(["male", "female", "other"]).nullable().optional(),
    style: nameStyleSchema.default("any"),
  })
  .refine((b) => wallClockMs(b.date, b.time) !== null, { message: "That date or time doesn't exist", path: ["date"] })
  .refine((b) => {
    const y = Number(b.date.slice(0, 4));
    return y >= MIN_BIRTH_YEAR && y <= MAX_BIRTH_YEAR;
  }, { message: "Choose a year we can work out", path: ["date"] });
export const babyNameBodySchema = z.object({
  name: z.string().trim().min(1).max(60),
  syllable: z.string().trim().min(1).max(8),
  gender: genderSchema.default("any"),
  meaning: z.string().trim().max(300).default(""),
  origin: z.string().trim().max(60).default(""),
  approved: z.boolean().default(false),
});
export const babyNameIdParamSchema = z.object({ id: z.string().regex(UUID_RE, "Invalid name") });
export const babyNameApproveBodySchema = z.object({ approved: z.boolean() });

// ---- Round 34: chakras (and later rounds' dated views) ----
/** Round 34: one day for the chakras (a different shape from the Dasha routes' `at` + `years`). */
export const chakraDateQuerySchema = z.object({
  /** A day (YYYY-MM-DD) to look at; today when left out. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional(),
});

// ---- Palmistry round P1 (Jan 2027): saved answers, never a photo ----

const palmOpt = <T extends readonly [string, ...string[]]>(values: T) => z.enum(values).nullable().default(null);
export const palmAnswersSchema = z.object({
  hand: z.enum(["left", "right"]),
  source: z.enum(["photo", "quiz"]),
  measures: z
    .object({
      palmRatio: z.number().min(0.6).max(2.2),
      fingerRatio: z.number().min(0.4).max(1.4),
      indexRing: z.number().min(0.7).max(1.3),
    })
    .nullable()
    .default(null),
  shape: palmOpt(["earth", "air", "fire", "water"] as const),
  life: palmOpt(["long_deep", "short", "faint", "broken", "chained", "double"] as const),
  head: palmOpt(["straight", "curved", "sloping", "short", "forked"] as const),
  heart: palmOpt(["curved_up", "straight", "short", "long_to_index", "broken"] as const),
  fate: palmOpt(["none", "strong", "from_life", "from_moon", "broken"] as const),
  sun: palmOpt(["none", "present", "strong"] as const),
  marriage: palmOpt(["none", "clear", "several"] as const),
  fingers: palmOpt(["index_long", "equal", "ring_long"] as const),
  thumb: palmOpt(["long", "medium", "short"] as const),
  mounts: z.array(z.enum(["jupiter", "saturn", "apollo", "mercury", "venus", "moon", "mars"])).max(3).default([]).transform((m) => [...new Set(m)]),
  // Lines the phone found on the photo by itself (round P4): names only, never pixels.
  auto: z.array(z.enum(["heart", "head", "life", "fate"])).max(4).default([]).transform((m) => [...new Set(m)]),
}).strict();
