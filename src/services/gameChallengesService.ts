// -----------------------------------------------------------------------------
// src/services/gameChallengesService.ts
//
// Real data logic behind src/gameChallengesRegistry.ts's REST routes
// (migration 1735900000000_connect-real-features.cjs: game_challenges).
// Root cause: Game Challenge had a fully local-only UI in main-app, with no
// delivery to the actual recipient at all.
//
// HONEST SCOPING NOTE, ORIGINAL (Connect real-features pass) — CORRECTED
// below by the real score-persistence pass, migration
// 1736200000000_game-scores-sessions.cjs: this originally made the
// CHALLENGE SOCIAL LAYER real (sending, accepting, declining, expiring)
// but did NOT validate real game scores at all — Discover's games were
// local-only single-player with no scoring backend anywhere, so
// `scoreToBeat` was trusted as given from the challenger, exactly as it
// already displayed before this task.
//
// CORRECTION (real score-persistence pass): for the two game types that
// now have a real, persisted score record (gamesSchemas.ts's GAME_TYPES —
// 'snake'/'emoji_guess', a narrower set than this file's own 5-value
// GameType), `createChallenge` below now looks up the CALLER'S real
// stored best via gamesService.ts's `getMyBest` and uses THAT as
// `scoreToBeat`, server-side — never a client-supplied number for those
// two. A challenge for one of the other three game types
// (tic_tac_toe/quiz_battle/snakes_ladders) still uses the ORIGINAL
// trusted-as-given behavior unchanged — there is no real backing data to
// check those against yet, and this pass does not fabricate any. See
// gamesSchemas.ts's own doc comment for why its GAME_TYPES is
// deliberately narrower than this file's.
//
// Also new in this pass: `winner_user_id` (migration 1736200000000) — the
// first real challenge-outcome verification. Set by
// gamesService.ts's `submitScore`, not by anything in this file, the
// moment a genuine score submission for the same game type beats an
// `accepted` challenge's `score_to_beat` in a conversation the scorer is
// actually a member of. This file's own `respondToChallenge`/
// `listChallengesForConversation` simply read/return whatever value is
// there (null until won).
//
// Deliberately 1:1-conversation-only, same scope boundary
// conversationStreakService.ts uses and for the same reason: "the
// recipient" of a challenge is only unambiguous for a 1:1 (the OTHER
// member of `conversation_members`). There is no `recipient_user_id`
// column on `game_challenges` — see the migration's doc comment for why
// that's a deliberate choice, not an oversight.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { areBlockedEitherDirection } from "./privacyService.js";
import { pushToUser } from "../redis/userNotify.js";
import { logError } from "../logger.js";
import type { GameType } from "../validators/gameChallengeSchemas.js";
import { DEFAULT_EXPIRES_IN_SECONDS } from "../validators/gameChallengeSchemas.js";
import { GAME_TYPES as REAL_SCORE_GAME_TYPES } from "../validators/gamesSchemas.js";
import { getMyBest } from "./gamesService.js";

export type ChallengeStatus = "pending" | "accepted" | "declined" | "expired";

export interface GameChallenge {
  id: string;
  conversationId: string;
  challengerUserId: string;
  gameType: GameType;
  challengeMessage: string | null;
  scoreToBeat: number | null;
  status: ChallengeStatus;
  expiresAt: string;
  createdAt: string;
  respondedAt: string | null;
  /** Who won: set by a real score that beat score_to_beat, a finished multiplayer room, or recordChallengeResult below. */
  winnerUserId: string | null;
  /** When the result was recorded and shared with both players (null: not finished yet). */
  completedAt: string | null;
  challengerScore: number | null;
  opponentScore: number | null;
  forfeitedBy: string | null;
}

interface GameChallengeDbRow {
  id: string;
  conversation_id: string;
  challenger_user_id: string;
  game_type: GameType;
  challenge_message: string | null;
  score_to_beat: number | null;
  status: ChallengeStatus;
  expires_at: string;
  created_at: string;
  responded_at: string | null;
  winner_user_id: string | null;
  completed_at: string | null;
  challenger_score: number | null;
  opponent_score: number | null;
  forfeited_by: string | null;
}

const GAME_CHALLENGE_COLUMNS =
  "id, conversation_id, challenger_user_id, game_type, challenge_message, score_to_beat, status, expires_at, created_at, responded_at, winner_user_id, completed_at, challenger_score, opponent_score, forfeited_by";

function mapChallenge(row: GameChallengeDbRow): GameChallenge {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    challengerUserId: row.challenger_user_id,
    gameType: row.game_type,
    challengeMessage: row.challenge_message,
    scoreToBeat: row.score_to_beat,
    status: row.status,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    respondedAt: row.responded_at,
    winnerUserId: row.winner_user_id,
    completedAt: row.completed_at,
    challengerScore: row.challenger_score,
    opponentScore: row.opponent_score,
    forfeitedBy: row.forfeited_by,
  };
}

/** Whether `gameType` is one of gamesSchemas.ts's real-score-backed types (snake/emoji_guess) — see this file's module doc comment for why only those two get a server-computed scoreToBeat. */
function hasRealScoreBacking(gameType: GameType): gameType is Extract<GameType, (typeof REAL_SCORE_GAME_TYPES)[number]> {
  return (REAL_SCORE_GAME_TYPES as readonly string[]).includes(gameType);
}

/** The other member of a 1:1 `conversation_members` roster — undefined if `userId` isn't a member, or the conversation doesn't have exactly one other member (should not happen for a real 1:1). */
async function findOtherMember(conversationId: string, userId: string): Promise<string | undefined> {
  const result = await pool.query<{ user_id: string }>(
    "SELECT user_id FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2",
    [conversationId, userId],
  );
  return result.rows[0]?.user_id;
}

export type CreateChallengeOutcome =
  | { outcome: "created"; challenge: GameChallenge }
  | { outcome: "not_found" }
  | { outcome: "invalid"; reason: string }
  | { outcome: "forbidden" }
  | { outcome: "blocked" };

export async function createChallenge(
  challengerId: string,
  input: { conversationId: string; gameType: GameType; challengeMessage?: string; scoreToBeat?: number; expiresInSeconds?: number },
): Promise<CreateChallengeOutcome> {
  const conversationRow = await pool.query<{ is_group: boolean }>("SELECT is_group FROM conversations WHERE conversation_id = $1", [
    input.conversationId,
  ]);
  const conversation = conversationRow.rows[0];
  if (!conversation) return { outcome: "not_found" };
  if (conversation.is_group) return { outcome: "invalid", reason: "Game Challenge only supports 1:1 conversations." };

  const memberCheck = await pool.query("SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", [
    input.conversationId,
    challengerId,
  ]);
  if ((memberCheck.rowCount ?? 0) === 0) return { outcome: "forbidden" };

  const recipientId = await findOtherMember(input.conversationId, challengerId);
  if (!recipientId) return { outcome: "invalid", reason: "This conversation has no other participant to challenge." };

  if (await areBlockedEitherDirection(challengerId, recipientId)) return { outcome: "blocked" };

  // CORRECTION (real score-persistence pass): for a game type with a real,
  // persisted score record, scoreToBeat is the CALLER'S real stored best
  // (gamesService.ts's getMyBest) — server-computed, never the client-
  // supplied value, even if one was sent. For every other game type,
  // input.scoreToBeat remains trusted-as-given, unchanged from this
  // file's original behavior — see this file's module doc comment.
  const scoreToBeat = hasRealScoreBacking(input.gameType) ? await getMyBest(challengerId, input.gameType) : (input.scoreToBeat ?? null);

  const expiresInSeconds = input.expiresInSeconds ?? DEFAULT_EXPIRES_IN_SECONDS;
  const result = await pool.query<GameChallengeDbRow>(
    `INSERT INTO game_challenges (conversation_id, challenger_user_id, game_type, challenge_message, score_to_beat, status, expires_at)
     VALUES ($1, $2, $3, $4, $5, 'pending', now() + ($6 || ' seconds')::interval)
     RETURNING ${GAME_CHALLENGE_COLUMNS}`,
    [input.conversationId, challengerId, input.gameType, input.challengeMessage ?? null, scoreToBeat, expiresInSeconds],
  );
  const challenge = mapChallenge(result.rows[0]);

  // Real-time delivery — same dedicated pushToUser mechanism the Veil
  // invite protocol already established (src/services/veilInvitesService.ts),
  // not the general notifications table: this is a fire-and-forget, best-
  // effort push, harmless if the recipient has no live connection right
  // now (pushToUser itself no-ops in that case).
  void pushToUser(recipientId, { type: "game-challenge-received", challenge }).catch((err: unknown) => {
    logError("Failed to push game-challenge-received", {
      recipientId,
      challengeId: challenge.id,
      message: err instanceof Error ? err.message : String(err),
    });
  });

  // Also a Signal notification, so it's seen even if the app was closed.
  void (async () => {
    const { createNotification } = await import("./notificationsService.js");
    await createNotification({
      recipientUserId: recipientId, actorUserId: challengerId, type: "game_challenge", contentType: null, contentId: challenge.id,
      metadata: { challengeId: challenge.id, conversationId: input.conversationId, gameType: input.gameType, scoreToBeat },
    });
  })().catch(() => {});

  return { outcome: "created", challenge };
}

export type RespondToChallengeOutcome =
  | { outcome: "accepted" | "declined"; challenge: GameChallenge }
  | { outcome: "not_found" }
  | { outcome: "forbidden" }
  | { outcome: "conflict"; status: ChallengeStatus };

/**
 * Recipient-only: the challenger themselves is rejected forbidden (same
 * posture as conversationsService.ts's respondToMessageRequest), and
 * anyone who isn't a member of the challenge's own conversation is
 * rejected forbidden too — since the challenger is already excluded by
 * that point, a passing member-check here can only be the real recipient.
 *
 * Lazy expiry (no background sweep job — see the migration's doc comment):
 * a `pending` challenge whose `expires_at` has already passed is patched
 * to `expired` right here, at the moment anyone tries to respond to it,
 * and reported as a `conflict` with `status: "expired"` rather than
 * silently accepted/declined.
 */
export async function respondToChallenge(challengeId: string, callerId: string, accept: boolean): Promise<RespondToChallengeOutcome> {
  const existing = await pool.query<GameChallengeDbRow>("SELECT * FROM game_challenges WHERE id = $1", [challengeId]);
  const row = existing.rows[0];
  if (!row) return { outcome: "not_found" };
  if (row.challenger_user_id === callerId) return { outcome: "forbidden" };

  const memberCheck = await pool.query("SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", [
    row.conversation_id,
    callerId,
  ]);
  if ((memberCheck.rowCount ?? 0) === 0) return { outcome: "forbidden" };

  if (row.status !== "pending") return { outcome: "conflict", status: row.status };

  if (new Date(row.expires_at).getTime() < Date.now()) {
    await pool.query("UPDATE game_challenges SET status = 'expired' WHERE id = $1 AND status = 'pending'", [challengeId]);
    return { outcome: "conflict", status: "expired" };
  }

  const newStatus: ChallengeStatus = accept ? "accepted" : "declined";
  const updateResult = await pool.query<GameChallengeDbRow>(
    `UPDATE game_challenges SET status = $2, responded_at = now() WHERE id = $1 AND status = 'pending'
     RETURNING ${GAME_CHALLENGE_COLUMNS}`,
    [challengeId, newStatus],
  );
  if ((updateResult.rowCount ?? 0) === 0) return { outcome: "conflict", status: "pending" };

  const challenge = mapChallenge(updateResult.rows[0]);

  void pushToUser(challenge.challengerUserId, { type: `game-challenge-${newStatus}`, challenge }).catch((err: unknown) => {
    logError(`Failed to push game-challenge-${newStatus}`, {
      challengerUserId: challenge.challengerUserId,
      challengeId: challenge.id,
      message: err instanceof Error ? err.message : String(err),
    });
  });

  return { outcome: newStatus, challenge };
}

export type ListChallengesOutcome = { outcome: "success"; challenges: GameChallenge[] } | { outcome: "not_found" } | { outcome: "forbidden" };

/** Membership-gated — same "can't see what you're not part of" posture as every other room/conversation read in this repo. Lazily expires any past-due pending rows for this conversation before reading, so a stale "pending" never lingers in the list. */
export async function listChallengesForConversation(conversationId: string, callerId: string): Promise<ListChallengesOutcome> {
  const conversationRow = await pool.query("SELECT 1 FROM conversations WHERE conversation_id = $1", [conversationId]);
  if ((conversationRow.rowCount ?? 0) === 0) return { outcome: "not_found" };

  const memberCheck = await pool.query("SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", [conversationId, callerId]);
  if ((memberCheck.rowCount ?? 0) === 0) return { outcome: "forbidden" };

  await pool.query("UPDATE game_challenges SET status = 'expired' WHERE conversation_id = $1 AND status = 'pending' AND expires_at < now()", [
    conversationId,
  ]);

  const result = await pool.query<GameChallengeDbRow>(
    `SELECT ${GAME_CHALLENGE_COLUMNS}
     FROM game_challenges WHERE conversation_id = $1 ORDER BY created_at DESC`,
    [conversationId],
  );
  return { outcome: "success", challenges: result.rows.map(mapChallenge) };
}


// -----------------------------------------------------------------------------
// POST /game-challenges/:challengeId/result — fix round 10 (CON-B38)
// -----------------------------------------------------------------------------

const MULTIPLAYER_CHALLENGE_TYPES = new Set<GameType>(["tic_tac_toe", "snakes_ladders", "quiz_battle"] as GameType[]);

export type RecordResultOutcome =
  | { outcome: "recorded" | "already_recorded"; challenge: GameChallenge }
  | { outcome: "not_found" }
  | { outcome: "forbidden" }
  | { outcome: "conflict"; reason: string };

/**
 * Records how an accepted challenge ended and sends the same result to both
 * players ("game-challenge-completed"). The result comes from the server's
 * own records, never from the caller's numbers:
 * - multiplayer games: the finished room's winner;
 * - score games (snake, emoji_guess): the opponent's best real score since
 *   accepting, against score_to_beat;
 * - forfeit: the other player wins.
 * Recording twice returns the first result unchanged.
 */
export async function recordChallengeResult(challengeId: string, callerId: string, input: { forfeit?: boolean }): Promise<RecordResultOutcome> {
  const existing = await pool.query<GameChallengeDbRow>(`SELECT ${GAME_CHALLENGE_COLUMNS} FROM game_challenges WHERE id = $1`, [challengeId]);
  const row = existing.rows[0];
  if (!row) return { outcome: "not_found" };
  const member = await pool.query("SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", [row.conversation_id, callerId]);
  if ((member.rowCount ?? 0) === 0) return { outcome: "not_found" };
  if (row.completed_at) return { outcome: "already_recorded", challenge: mapChallenge(row) };
  if (row.status !== "accepted") return { outcome: "conflict", reason: `This challenge is ${row.status}.` };

  const challenger = row.challenger_user_id;
  const opponent = await findOtherMember(row.conversation_id, challenger);
  if (!opponent) return { outcome: "conflict", reason: "The other player isn't in this chat any more." };

  let winner: string | null = null;
  let challengerScore: number | null = null;
  let opponentScore: number | null = null;
  let forfeitedBy: string | null = null;

  if (input.forfeit) {
    forfeitedBy = callerId;
    winner = callerId === challenger ? opponent : challenger;
  } else if (MULTIPLAYER_CHALLENGE_TYPES.has(row.game_type)) {
    const room = await pool.query<{ status: string; winner_user_id: string | null }>(
      `SELECT status, winner_user_id FROM multiplayer_rooms WHERE source_challenge_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [challengeId],
    );
    const r = room.rows[0];
    if (!r || r.status !== "completed") return { outcome: "conflict", reason: "The game hasn't finished yet." };
    winner = r.winner_user_id; // null = draw
  } else {
    // Score games: only the opponent plays to beat the challenger's score.
    if (callerId !== opponent) return { outcome: "forbidden" };
    const best = await pool.query<{ best: number | null }>(
      `SELECT MAX(score)::int AS best FROM game_scores WHERE user_id = $1 AND game_type = $2 AND created_at >= COALESCE($3::timestamptz, $4::timestamptz)`,
      [opponent, row.game_type, row.responded_at, row.created_at],
    );
    const score = best.rows[0]?.best ?? null;
    if (score === null) return { outcome: "conflict", reason: "Play a round first." };
    opponentScore = score;
    challengerScore = row.score_to_beat;
    winner = row.winner_user_id ?? (row.score_to_beat !== null && score > row.score_to_beat ? opponent : challenger);
  }

  const updated = await pool.query<GameChallengeDbRow>(
    `UPDATE game_challenges
     SET completed_at = now(), winner_user_id = COALESCE(winner_user_id, $2), challenger_score = $3, opponent_score = $4, forfeited_by = $5
     WHERE id = $1 AND completed_at IS NULL
     RETURNING ${GAME_CHALLENGE_COLUMNS}`,
    [challengeId, winner, challengerScore, opponentScore, forfeitedBy],
  );
  if ((updated.rowCount ?? 0) === 0) {
    const again = await pool.query<GameChallengeDbRow>(`SELECT ${GAME_CHALLENGE_COLUMNS} FROM game_challenges WHERE id = $1`, [challengeId]);
    return { outcome: "already_recorded", challenge: mapChallenge(again.rows[0]) };
  }
  const challenge = mapChallenge(updated.rows[0]);
  for (const userId of [challenger, opponent]) {
    void pushToUser(userId, { type: "game-challenge-completed", challenge }).catch((err: unknown) => {
      logError("Failed to push game-challenge-completed", { userId, challengeId, message: err instanceof Error ? err.message : String(err) });
    });
  }
  return { outcome: "recorded", challenge };
}
