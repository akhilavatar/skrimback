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
