// -----------------------------------------------------------------------------
// Skrim Rail — input validation for src/railRegistry.ts.
// -----------------------------------------------------------------------------
import { z } from "zod";

export const trainNumberSchema = z
  .string()
  .trim()
  .regex(/^[0-9A-Za-z]{3,6}$/, "Train number should be 3 to 6 letters or digits")
  .transform((s) => s.toUpperCase());

export const stationCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{1,6}$/, "Station code should be 1 to 6 letters or digits")
  .transform((s) => s.toUpperCase());

export const railSearchQuerySchema = z.object({
  q: z.string().trim().min(1, "Type a train number, a train name or a station").max(60),
});

export const trainParamSchema = z.object({ number: trainNumberSchema });
export const stationParamSchema = z.object({ code: stationCodeSchema });

export const runDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD");
export const liveQuerySchema = z.object({ date: runDateSchema.optional() });

// round 6: "I'm on this train"
export const startJourneySchema = z.object({
  trainNumber: trainNumberSchema,
  runDate: runDateSchema.optional(),
  fromCode: stationCodeSchema.optional(),
  toCode: stationCodeSchema.optional(),
  source: z.enum(["web", "android", "ios"]).default("web"),
  consentVersion: z.number().int().positive(),
});

export const journeyParamSchema = z.object({ id: z.string().uuid("Unknown journey") });

// round 14: a "cell" place may come as the tower's ids (no lat/lon); the server looks the tower up
export const cellIdsSchema = z.object({
  radio: z.enum(["GSM", "UMTS", "LTE", "NR", "CDMA", "gsm", "umts", "lte", "nr", "cdma"]),
  mcc: z.number().int().min(100).max(999),
  mnc: z.number().int().min(0).max(999),
  lac: z.number().int().min(0).max(16_777_215),
  cid: z.number().int().min(0).max(68_719_476_735),
});
export const pointSchema = z
  .object({
    lat: z.number().min(6).max(37.5).nullable().optional(),
    lon: z.number().min(68).max(97.5).nullable().optional(),
    accuracy: z.number().min(0).max(50_000).nullable().optional(),
    speed: z.number().min(0).max(150).nullable().optional(),
    heading: z.number().min(0).max(360).nullable().optional(),
    at: z.number().int().positive(),
    kind: z.enum(["gps", "cell"]).default("gps"),
    cell: cellIdsSchema.nullable().optional(),
  })
  .refine((p) => (p.lat != null && p.lon != null) || (p.kind === "cell" && !!p.cell), { message: "Each place needs lat and lon, or a phone tower" });

export const pointsBodySchema = z.object({ points: z.array(pointSchema).min(1).max(100) });
export const endJourneySchema = z.object({ reason: z.enum(["user", "arrived"]).default("user") });

// round 8
export const boardQuerySchema = z.object({ hours: z.coerce.number().int().min(1).max(8).default(2) });

// round 9
export const addWatchSchema = z.object({
  trainNumber: trainNumberSchema,
  runDate: runDateSchema.optional(),
  boardCode: stationCodeSchema.optional(),
  destCode: stationCodeSchema.optional(),
  lateAlertMin: z.number().int().min(0).max(600).default(15),
  nearStops: z.number().int().min(0).max(10).default(2),
});
export const watchParamSchema = z.object({ id: z.string().uuid("Unknown follow") });
export const updateWatchSchema = z
  .object({ lateAlertMin: z.number().int().min(0).max(600).optional(), nearStops: z.number().int().min(0).max(10).optional() })
  .refine((b) => b.lateAlertMin !== undefined || b.nearStops !== undefined, { message: "Nothing to change" });

// round 10
export const createShareSchema = z.object({
  trainNumber: trainNumberSchema,
  runDate: runDateSchema.optional(),
  fromCode: stationCodeSchema.optional(),
  toCode: stationCodeSchema.optional(),
});
export const shareTokenParamSchema = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{20,64}$/, "Unknown link") });

// round 11
export const addReportSchema = z.object({
  trainNumber: trainNumberSchema,
  runDate: runDateSchema.optional(),
  stationCode: stationCodeSchema,
  kind: z.enum(["platform", "arrived", "departed", "crowd"]),
  value: z.string().max(8).nullable().optional(),
});

// round 12
export const deleteMineSchema = z.object({ confirm: z.literal("DELETE", { errorMap: () => ({ message: "Confirm with DELETE" }) }) });
export const stopParamSchema = z.object({ number: trainNumberSchema, seq: z.coerce.number().int().min(1).max(500) });
const minuteSchema = z.number().int().min(0).max(10080).nullable();
export const correctionSchema = z.object({ arr: minuteSchema, dep: minuteSchema, note: z.string().trim().max(200).nullable().optional() });

// live-map round 5: the place comes in the body, so it never lands in a URL or an access log
export const passingSchema = z.object({
  lat: z.number().min(6).max(37.5),
  lon: z.number().min(68).max(97.5),
  radiusKm: z.number().min(0.5).max(15).default(5),
});

// live-map round 6: the travel log
export const addTripSchema = z.object({ trainNumber: trainNumberSchema, fromCode: stationCodeSchema, toCode: stationCodeSchema, boardedOn: runDateSchema })
  .refine((b) => { const d = new Date(`${b.boardedOn}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(b.boardedOn); }, { message: "That isn't a real date." });
export const tripParamSchema = z.object({ id: z.string().uuid("Unknown trip") });

// live-map round 8: Station Khoj
export const stationGuessSchema = z.object({ day: runDateSchema, code: stationCodeSchema });

// trains between two stations: the date is the day the rider boards
export const betweenQuerySchema = z
  .object({ from: stationCodeSchema, to: stationCodeSchema, date: runDateSchema.optional() })
  .refine((q) => q.from !== q.to, { message: "Pick two different stations." })
  .refine((q) => { if (!q.date) return true; const d = new Date(`${q.date}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(q.date); }, { message: "That isn't a real date." });

// "This time is wrong"
export const timeIssueSchema = z.object({ trainNumber: trainNumberSchema, stationCode: stationCodeSchema, note: z.string().trim().max(200).optional() });
export const timeIssueParamSchema = z.object({ id: z.string().uuid("Unknown note") });
