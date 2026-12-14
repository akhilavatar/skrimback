// -----------------------------------------------------------------------------
// Input validation for the Data Retention settings REST routes
// (src/dataRetentionRegistry.ts). Same conventions as
// src/validators/privacySchemas.ts/calendarSchemas.ts: plain zod object
// schemas, safeParse.
//
// `DATA_RETENTION_CONTENT_TYPES`/`RETENTION_DURATION_DAYS` are the single
// source of truth for the valid category/duration literal sets — imported
// from src/services/dataRetentionSettingsService.ts (not redefined here) so
// the DB CHECK constraints (migration 1735200000000), this validator, and
// the settings/job code can never drift apart on what's valid.
// -----------------------------------------------------------------------------

import { z } from "zod";
import { DATA_RETENTION_CONTENT_TYPES, RETENTION_DURATION_DAYS } from "../services/dataRetentionSettingsService.js";

export const updateRetentionSettingSchema = z.object({
  contentType: z.enum(DATA_RETENTION_CONTENT_TYPES),
  retentionDays: z.coerce.number().refine((v): v is (typeof RETENTION_DURATION_DAYS)[number] => (RETENTION_DURATION_DAYS as readonly number[]).includes(v), {
    message: `retentionDays must be one of: ${RETENTION_DURATION_DAYS.join(", ")}`,
  }),
});

export type UpdateRetentionSettingBody = z.infer<typeof updateRetentionSettingSchema>;
