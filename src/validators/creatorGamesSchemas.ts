// Creator round 4: creator-made games — request shapes.
import { z } from "zod";
import { GAME_CATEGORIES, REPORT_REASONS, TWO_PLAYER_MODES } from "../services/creatorGames/creatorGamesService.js";

const httpsUrl = z.string().trim().max(2048).url().refine((u) => u.startsWith("https://"), { message: "Use an https:// link" });

export const createGameSchema = z.object({
  title: z.string().trim().min(1, "Give your game a name").max(80),
  description: z.string().trim().max(1000).optional(),
  category: z.enum(GAME_CATEGORIES).optional(),
  orientation: z.enum(["any", "portrait", "landscape"]).optional(),
  coverUrl: httpsUrl.nullable().optional(),
  // Couples round 1: none · same_phone · online · both.
  twoPlayer: z.enum(TWO_PLAYER_MODES).optional(),
});

export const updateGameSchema = createGameSchema.partial().refine((v) => Object.keys(v).length > 0, { message: "Nothing to update" });

export const gameIdParamSchema = z.object({ gameId: z.string().uuid() });

// Creator round 5: plays and scores.
export const playIdParamSchema = z.object({ playId: z.string().uuid() });
export const endPlaySchema = z.object({
  score: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
});

// Creator round 6: review and reports.
export const versionIdParamSchema = z.object({ versionId: z.string().uuid() });
export const approveSchema = z.object({ note: z.string().trim().max(500).nullable().optional() });
export const rejectSchema = z.object({ note: z.string().trim().min(1, "Say what to fix, so the creator knows").max(500) });
export const hideSchema = z.object({ note: z.string().trim().min(1, "Say why it's hidden").max(500) });
export const reportGameSchema = z.object({
  reason: z.enum(REPORT_REASONS),
  details: z.string().trim().max(500).nullable().optional(),
});

// Creator round 7: Discover list.
export const listGamesQuerySchema = z.object({
  sort: z.enum(["popular", "new"]).default("popular"),
  category: z.enum(GAME_CATEGORIES).optional(),
  q: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(5000).default(0),
});
