// -----------------------------------------------------------------------------
// Input validation for the Game Challenge REST routes
// (src/gameChallengesRegistry.ts). Same conventions as every other
// validator in this repo: a plain zod object schema, safeParse'd at the
// registry layer.
// -----------------------------------------------------------------------------

import { z } from "zod";

/** Same charset/length convention as conversationSchemas.ts's CONVERSATION_ID_RE. */
const CONVERSATION_ID_RE = /^[A-Za-z0-9_.:-]{1,260}$/;

export const conversationIdParamSchema = z.object({
  conversationId: z.string().regex(CONVERSATION_ID_RE, "conversationId contains invalid characters or is too long"),
});

export const challengeIdParamSchema = z.object({
  challengeId: z.string().uuid("challengeId must be a valid UUID"),
});

/**
 * Matches main-app's existing Discover games list (confirmed real, finite
 * set — see migration 1735900000000's doc comment for why this is a real
 * CHECK enum, not an open string).
 */
export const GAME_TYPES = ["snake", "emoji_guess", "tic_tac_toe", "quiz_battle", "snakes_ladders"] as const;
const gameTypeSchema = z.enum(GAME_TYPES);

const MIN_EXPIRES_IN_SECONDS = 60;
const MAX_EXPIRES_IN_SECONDS = 7 * 24 * 60 * 60; // 7 days
const DEFAULT_EXPIRES_IN_SECONDS = 24 * 60 * 60; // 24h

export const createGameChallengeSchema = z.object({
  conversationId: z.string().regex(CONVERSATION_ID_RE, "conversationId contains invalid characters or is too long"),
  gameType: gameTypeSchema,
  challengeMessage: z.string().max(500).optional(),
  /** Trusted as given from the challenger — see migration 1735900000000's doc comment for why this repo has no real score-verification mechanism to check it against. */
  scoreToBeat: z.number().int().nonnegative().optional(),
  expiresInSeconds: z.number().int().min(MIN_EXPIRES_IN_SECONDS).max(MAX_EXPIRES_IN_SECONDS).optional(),
});

export { DEFAULT_EXPIRES_IN_SECONDS };

export type ConversationIdParam = z.infer<typeof conversationIdParamSchema>;
export type ChallengeIdParam = z.infer<typeof challengeIdParamSchema>;
export type CreateGameChallengeInput = z.infer<typeof createGameChallengeSchema>;
export type GameType = (typeof GAME_TYPES)[number];
