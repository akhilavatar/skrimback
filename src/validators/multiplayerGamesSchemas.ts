// -----------------------------------------------------------------------------
// Input validation for the real multiplayer REST routes
// (src/multiplayerGamesRegistry.ts). Same conventions as every other
// validator in this repo: plain zod object schemas, safeParse'd at the
// registry layer.
//
// MULTIPLAYER_GAME_TYPES is the real 2-player subset of
// gameChallengeSchemas.ts's own 5-value GAME_TYPES (which also includes
// 'snake'/'emoji_guess' — the solo, session-token-gated games covered by
// gamesSchemas.ts/gamesRegistry.ts, a completely separate subsystem from
// this file's real multiplayer rooms).
//
// `move` is deliberately a loose z.record here, NOT a per-game-typed
// union — the three games' move shapes are genuinely different
// ({cellIndex} / {action: "roll"} / {questionIndex, answerIndex}), and
// this repo's own established convention for this exact situation
// (world_posts.content, whose shape also varies by type) is to validate
// the STRUCTURE at the zod layer only loosely and let the per-game engine
// module (multiplayerTicTacToeEngine.ts/multiplayerSnakesLaddersEngine.ts/
// multiplayerQuizBattleEngine.ts) do the real, game-specific shape and
// legality validation — the same "DB/business-rule validation lives in the
// service, not the schema" split this repo already uses for e.g.
// commentsService.ts's reply-threading rules.
// -----------------------------------------------------------------------------

import { z } from "zod";

export const MULTIPLAYER_GAME_TYPES = ["tic_tac_toe", "snakes_ladders", "quiz_battle"] as const;
export type MultiplayerGameType = (typeof MULTIPLAYER_GAME_TYPES)[number];

export const multiplayerGameTypeParamSchema = z.object({
  gameType: z.enum(MULTIPLAYER_GAME_TYPES, { message: `gameType must be one of: ${MULTIPLAYER_GAME_TYPES.join(", ")}` }),
});

export const multiplayerRoomIdParamSchema = z.object({
  roomId: z.string().uuid("roomId must be a valid UUID"),
});

/** Loose on purpose — see this file's module doc comment for why per-game shape/legality validation lives in the engine modules, not here. */
export const submitMultiplayerMoveSchema = z.object({
  moveVersion: z.number().int().nonnegative(),
  move: z.record(z.string(), z.unknown()),
});

export type MultiplayerGameTypeParam = z.infer<typeof multiplayerGameTypeParamSchema>;
export type MultiplayerRoomIdParam = z.infer<typeof multiplayerRoomIdParamSchema>;
export type SubmitMultiplayerMoveInput = z.infer<typeof submitMultiplayerMoveSchema>;
