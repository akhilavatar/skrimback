// -----------------------------------------------------------------------------
// Input validation for the engagement-stats REST routes
// (src/userStatsRegistry.ts). Same conventions as src/validators/
// calendarSchemas.ts/coinsSchemas.ts: plain zod object schemas, safeParse.
// -----------------------------------------------------------------------------

import { z } from "zod";
import { MISSION_KEYS } from "../services/userStatsService.js";

/** POST /daily-missions/:missionKey/claim — missionKey is a fixed, small set (see userStatsService.ts's MISSION_DEFINITIONS), not a free-text param. */
export const missionKeyParamSchema = z.object({
  missionKey: z.enum(MISSION_KEYS),
});

export type MissionKeyParam = z.infer<typeof missionKeyParamSchema>;
