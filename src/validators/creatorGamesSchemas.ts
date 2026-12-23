// Creator round 4: creator-made games — request shapes.
import { z } from "zod";
import { GAME_CATEGORIES } from "../services/creatorGames/creatorGamesService.js";

const httpsUrl = z.string().trim().max(2048).url().refine((u) => u.startsWith("https://"), { message: "Use an https:// link" });

export const createGameSchema = z.object({
  title: z.string().trim().min(1, "Give your game a name").max(80),
  description: z.string().trim().max(1000).optional(),
  category: z.enum(GAME_CATEGORIES).optional(),
  orientation: z.enum(["any", "portrait", "landscape"]).optional(),
  coverUrl: httpsUrl.nullable().optional(),
});

export const updateGameSchema = createGameSchema.partial().refine((v) => Object.keys(v).length > 0, { message: "Nothing to update" });

export const gameIdParamSchema = z.object({ gameId: z.string().uuid() });

// Creator round 5: plays and scores.
export const playIdParamSchema = z.object({ playId: z.string().uuid() });
export const endPlaySchema = z.object({
  score: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
});
