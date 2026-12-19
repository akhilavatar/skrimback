// -----------------------------------------------------------------------------
// Jyotish Mitra round 1 — input validation for src/jyotishRegistry.ts.
// -----------------------------------------------------------------------------
import { z } from "zod";
import { isValidTimeZone, wallClockMs } from "../services/jyotish/birthTime.js";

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
