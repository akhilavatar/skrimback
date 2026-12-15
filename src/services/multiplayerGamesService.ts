// -----------------------------------------------------------------------------
// Real, server-authoritative multiplayer for Discover's "2 Player" games
// (Tic Tac Toe, Snakes & Ladders, Quiz Battle). Root cause: these three
// games had no real networking at all — confirmed in an earlier audit as
// "SIMULATION MOCK." This is a genuinely new subsystem, deliberately
// SEPARATE from gamesService.ts's real solo-game score persistence (Snake,
// Emoji Guess — single-player, a server-verified score) and layered on TOP
// of gameChallengesService.ts's existing invite/accept social layer
// (Phase 15) rather than replacing it — a Game Challenge is still how two
// known users agree to play; POST /multiplayer/from-challenge/:challengeId
// is the ONE new bridge between an accepted challenge and a real room.
//
// Reuses this repo's EXISTING per-user WS push mechanism
// (src/redis/userNotify.ts's pushToUser — the same one gameChallengesService.ts/
// veilInvitesService.ts already use) for all real-time delivery
// ('multiplayer:matched', 'multiplayer:state_update') — no second
// WebSocket system, no new server-sent message types registered anywhere
// in server.ts's own WS handler, since a client never SENDS a move over
// the WS connection (moves are plain REST — see multiplayerGamesRegistry.ts);
// only server -> client push uses the WS layer here.
//
// Per-game move validation/win-detection lives in the three dedicated
// engine modules (multiplayerTicTacToeEngine.ts/
// multiplayerSnakesLaddersEngine.ts/multiplayerQuizBattleEngine.ts) — this
// file is the orchestrator: matchmaking, room lifecycle, the real
// optimistic-concurrency guard (rooms.move_version), reward payout, and
// real-time delivery. `dispatchXxx` helpers below are the ONE place that
// switches on game_type to call into the right engine module; nothing
// downstream of them needs to know which specific game is being played.
//
// CONCURRENCY — the two places this actually matters, both handled with a
// real Postgres row lock inside a transaction, never a read-then-write:
//   1. Matchmaking (attemptMatch): two users queueing at nearly the same
//      moment must never both end up matched against the SAME third user,
//      and a user already being grabbed as someone else's opponent must
//      never ALSO independently grab a different opponent for themselves.
//      Solved by locking the caller's OWN queue row first (serializes any
//      other transaction trying to use them as a candidate — see
//      attemptMatch's own doc comment), then a `FOR UPDATE SKIP LOCKED`
//      search for an opponent (skips any row a concurrent match attempt
//      already has locked, so two concurrent searches never pick the same
//      candidate).
//   2. Every real state change (submitMove, forfeitRoom, and Quiz
//      Battle's lazy auto-resolution, which can also happen inside
//      getRoom) — `SELECT ... FOR UPDATE` on the room row for the whole
//      transaction, so two near-simultaneous moves against the same room
//      are fully serialized, never interleaved.
// -----------------------------------------------------------------------------

import type { PoolClient } from "pg";
import { pool } from "../db/pool.js";
import { config } from "../config.js";
import { logAudit, logError } from "../logger.js";
import { pushToUser } from "../redis/userNotify.js";
import { creditCoins } from "./coinsService.js";
import { awardPulseScore } from "./userStatsService.js";
import { MULTIPLAYER_GAME_TYPES } from "../validators/multiplayerGamesSchemas.js";
import type { MultiplayerGameType } from "../validators/multiplayerGamesSchemas.js";
import type { MultiplayerMoveResult, Seat } from "./multiplayerGameTypes.js";
import * as ticTacToeEngine from "./multiplayerTicTacToeEngine.js";
import type { TicTacToeState } from "./multiplayerTicTacToeEngine.js";
import * as snakesLaddersEngine from "./multiplayerSnakesLaddersEngine.js";
import type { SnakesLaddersState } from "./multiplayerSnakesLaddersEngine.js";
import * as quizBattleEngine from "./multiplayerQuizBattleEngine.js";
import type { QuizBattleState } from "./multiplayerQuizBattleEngine.js";

const PG_UNIQUE_VIOLATION = "23505";

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: unknown }).code === PG_UNIQUE_VIOLATION;
}

// -----------------------------------------------------------------------------
// Per-game dispatch — the only place that switches on game_type.
// -----------------------------------------------------------------------------

function isTurnBased(gameType: MultiplayerGameType): boolean {
  return gameType !== "quiz_battle";
}

function createInitialRoomState(gameType: MultiplayerGameType, player0Id: string): { state: Record<string, unknown>; turnUserId: string | null } {
  if (gameType === "tic_tac_toe") {
    const { state, turnUserId } = ticTacToeEngine.createInitialState(player0Id);
    return { state: state as unknown as Record<string, unknown>, turnUserId };
  }
  if (gameType === "snakes_ladders") {
    const { state, turnUserId } = snakesLaddersEngine.createInitialState(player0Id);
    return { state: state as unknown as Record<string, unknown>, turnUserId };
  }
  const { state, turnUserId } = quizBattleEngine.createInitialState(config.quizBattle);
  return { state: state as unknown as Record<string, unknown>, turnUserId };
}

function applyEngineMove(
  gameType: MultiplayerGameType,
  state: Record<string, unknown>,
  seat: Seat,
  move: Record<string, unknown>,
  player0Id: string,
  player1Id: string,
): MultiplayerMoveResult {
  if (gameType === "tic_tac_toe") return ticTacToeEngine.applyMove(state as unknown as TicTacToeState, seat, move, player0Id, player1Id);
  if (gameType === "snakes_ladders") return snakesLaddersEngine.applyMove(state as unknown as SnakesLaddersState, seat, move, player0Id, player1Id);
  return quizBattleEngine.applyMove(state as unknown as QuizBattleState, seat, move, player0Id, player1Id, config.quizBattle);
}

interface AutoResolveResult {
  state: Record<string, unknown>;
  changed: boolean;
  ended: boolean;
  winnerUserId?: string | null;
}

/** A no-op for the two turn-based games — see multiplayerQuizBattleEngine.ts's maybeAutoResolve doc comment for what this does for Quiz Battle. */
function maybeAutoResolveState(gameType: MultiplayerGameType, state: Record<string, unknown>, player0Id: string, player1Id: string): AutoResolveResult {
  if (gameType !== "quiz_battle") return { state, changed: false, ended: false };
  const result = quizBattleEngine.maybeAutoResolve(state as unknown as QuizBattleState, player0Id, player1Id, config.quizBattle);
  return { state: result.state as unknown as Record<string, unknown>, changed: result.changed, ended: result.ended, winnerUserId: result.winnerUserId };
}

/** Identity for the two turn-based (symmetric-state) games; per-viewer redaction for Quiz Battle — see multiplayerQuizBattleEngine.ts's buildPublicQuizState. */
function buildPublicState(
  gameType: MultiplayerGameType,
  state: Record<string, unknown>,
  viewerUserId: string,
  player0Id: string,
  player1Id: string,
): Record<string, unknown> {
  if (gameType !== "quiz_battle") return state;
  const viewerSeat: Seat = viewerUserId === player0Id ? 0 : 1;
  return quizBattleEngine.buildPublicQuizState(state as unknown as QuizBattleState, viewerSeat) as unknown as Record<string, unknown>;
}

// -----------------------------------------------------------------------------
// DB row shapes / mapping
// -----------------------------------------------------------------------------

type RoomStatus = "waiting" | "active" | "completed" | "abandoned";

interface MultiplayerRoomDbRow {
  id: string;
  game_type: MultiplayerGameType;
  status: RoomStatus;
  state: Record<string, unknown>;
  turn_user_id: string | null;
  move_version: number;
  last_move_at: string | null;
  winner_user_id: string | null;
  source_challenge_id: string | null;
  created_at: string;
  ended_at: string | null;
}

interface RoomPlayerDbRow {
  room_id: string;
  user_id: string;
  seat: number;
  joined_at: string;
  left_at: string | null;
  forfeit: boolean;
}

export interface MultiplayerRoomPlayer {
  userId: string;
  seat: Seat;
  forfeit: boolean;
}

interface RoomInternal {
  id: string;
  gameType: MultiplayerGameType;
  status: RoomStatus;
  state: Record<string, unknown>;
  turnUserId: string | null;
  moveVersion: number;
  winnerUserId: string | null;
  sourceChallengeId: string | null;
  createdAt: string;
  endedAt: string | null;
  players: MultiplayerRoomPlayer[];
}

export interface MultiplayerRoom {
  roomId: string;
  gameType: MultiplayerGameType;
  status: RoomStatus;
  /** The PUBLIC view of the room's state, already redacted for `viewerUserId` where applicable (Quiz Battle only — see buildPublicState). */
  state: Record<string, unknown>;
  moveVersion: number;
  turnUserId: string | null;
  winnerUserId: string | null;
  players: MultiplayerRoomPlayer[];
  createdAt: string;
  endedAt: string | null;
}

const ROOM_COLUMNS =
  "id, game_type, status, state, turn_user_id, move_version, last_move_at, winner_user_id, source_challenge_id, created_at, ended_at";

function mapRoomRow(row: MultiplayerRoomDbRow): Omit<RoomInternal, "players"> {
  return {
    id: row.id,
    gameType: row.game_type,
    status: row.status,
    state: row.state,
    turnUserId: row.turn_user_id,
    moveVersion: row.move_version,
    winnerUserId: row.winner_user_id,
    sourceChallengeId: row.source_challenge_id,
    createdAt: row.created_at,
    endedAt: row.ended_at,
  };
}

function mapPlayerRow(row: RoomPlayerDbRow): MultiplayerRoomPlayer {
  return { userId: row.user_id, seat: row.seat as Seat, forfeit: row.forfeit };
}

/** What a player sees in place of the other player's real account id. */
export const OPPONENT_ALIAS = "opponent";
function maskUserId(id: string | null, viewerUserId: string): string | null {
  return id && id !== viewerUserId ? OPPONENT_ALIAS : id;
}

/** A room with no move for this long is ended as abandoned (no winner, no coins). */
export const ROOM_IDLE_MINUTES = 15;
/** A matchmaking entry not renewed for this long is dropped (the phone renews it while waiting). */
export const QUEUE_ENTRY_TTL_SECONDS = 120;

/** Ends rooms nobody has moved in for ROOM_IDLE_MINUTES, so a player who closed the app doesn't leave the room open. */
export async function abandonIdleRooms(): Promise<number> {
  const r = await pool.query<{ id: string; game_type: string }>(
    `UPDATE multiplayer_rooms SET status = 'abandoned', ended_at = now(), turn_user_id = NULL
     WHERE status = 'active' AND COALESCE(last_move_at, created_at) < now() - make_interval(mins => $1)
     RETURNING id, game_type`,
    [ROOM_IDLE_MINUTES],
  );
  for (const row of r.rows) logAudit("multiplayer_room_abandoned_idle", { roomId: row.id, gameType: row.game_type }, true);
  return r.rowCount ?? 0;
}

function buildRoomViewFromInternal(room: RoomInternal, viewerUserId: string): MultiplayerRoom {
  const player0 = room.players.find((p) => p.seat === 0);
  const player1 = room.players.find((p) => p.seat === 1);
  const publicState = player0 && player1 ? buildPublicState(room.gameType, room.state, viewerUserId, player0.userId, player1.userId) : room.state;
  return {
    roomId: room.id,
    gameType: room.gameType,
    status: room.status,
    state: publicState,
    moveVersion: room.moveVersion,
    turnUserId: maskUserId(room.turnUserId, viewerUserId),
    winnerUserId: maskUserId(room.winnerUserId, viewerUserId),
    players: room.players.map((p) => ({ ...p, userId: maskUserId(p.userId, viewerUserId) as string })),
    createdAt: room.createdAt,
    endedAt: room.endedAt,
  };
}

async function fetchPlayersRows(executor: Pick<PoolClient, "query">, roomId: string): Promise<RoomPlayerDbRow[]> {
  const result = await executor.query<RoomPlayerDbRow>(
    "SELECT room_id, user_id, seat, joined_at, left_at, forfeit FROM multiplayer_room_players WHERE room_id = $1",
    [roomId],
  );
  return result.rows;
}

async function buildRoomView(roomId: string, viewerUserId: string): Promise<MultiplayerRoom | undefined> {
  const roomRowResult = await pool.query<MultiplayerRoomDbRow>(`SELECT ${ROOM_COLUMNS} FROM multiplayer_rooms WHERE id = $1`, [roomId]);
  const roomRow = roomRowResult.rows[0];
  if (!roomRow) return undefined;
  const players = await fetchPlayersRows(pool, roomId);
  const internalRoom: RoomInternal = { ...mapRoomRow(roomRow), players: players.map(mapPlayerRow) };
  return buildRoomViewFromInternal(internalRoom, viewerUserId);
}

async function persistRoomUpdate(
  client: PoolClient,
  roomId: string,
  params: { state: Record<string, unknown>; moveVersion: number; turnUserId: string | null; ended: boolean; winnerUserId: string | null },
): Promise<MultiplayerRoomDbRow> {
  const result = await client.query<MultiplayerRoomDbRow>(
    `UPDATE multiplayer_rooms
     SET state = $2, move_version = $3, turn_user_id = $4, last_move_at = now(),
         status = CASE WHEN $5 THEN 'completed' ELSE status END,
         winner_user_id = CASE WHEN $5 THEN $6 ELSE winner_user_id END,
         ended_at = CASE WHEN $5 THEN now() ELSE ended_at END
     WHERE id = $1
     RETURNING ${ROOM_COLUMNS}`,
    [roomId, JSON.stringify(params.state), params.moveVersion, params.turnUserId, params.ended, params.winnerUserId],
  );
  return result.rows[0];
}

async function createRoomInTransaction(
  client: PoolClient,
  gameType: MultiplayerGameType,
  player0Id: string,
  player1Id: string,
  sourceChallengeId: string | null,
): Promise<RoomInternal> {
  const { state, turnUserId } = createInitialRoomState(gameType, player0Id);
  const roomResult = await client.query<MultiplayerRoomDbRow>(
    `INSERT INTO multiplayer_rooms (game_type, status, state, turn_user_id, move_version, source_challenge_id)
     VALUES ($1, 'active', $2, $3, 0, $4)
     RETURNING ${ROOM_COLUMNS}`,
    [gameType, JSON.stringify(state), turnUserId, sourceChallengeId],
  );
  const roomRow = roomResult.rows[0];

  await client.query("INSERT INTO multiplayer_room_players (room_id, user_id, seat) VALUES ($1, $2, 0), ($1, $3, 1)", [
    roomRow.id,
    player0Id,
    player1Id,
  ]);

  return {
    ...mapRoomRow(roomRow),
    players: [
      { userId: player0Id, seat: 0, forfeit: false },
      { userId: player1Id, seat: 1, forfeit: false },
    ],
  };
}

// -----------------------------------------------------------------------------
// Real-time delivery — fire-and-forget, best-effort, same posture every
// other pushToUser call site in this repo already established (a failed
// push is logged, never allowed to fail the HTTP response that triggered
// it).
// -----------------------------------------------------------------------------

function notifyMatchedFireAndForget(room: RoomInternal, player0Id: string, player1Id: string): void {
  const pairs: [string, string][] = [
    [player0Id, player1Id],
    [player1Id, player0Id],
  ];
  for (const [selfId] of pairs) {
    const mySeat = room.players.find((p) => p.userId === selfId)?.seat ?? 0;
    void pushToUser(selfId, {
      type: "multiplayer:matched",
      roomId: room.id,
      gameType: room.gameType,
      opponentUserId: OPPONENT_ALIAS,
      seat: mySeat,
      moveVersion: room.moveVersion,
      turnUserId: maskUserId(room.turnUserId, selfId),
    }).catch((err: unknown) => {
      logError("Failed to push multiplayer:matched", { roomId: room.id, userId: selfId, message: err instanceof Error ? err.message : String(err) });
    });
  }
}

function notifyStateUpdateFireAndForget(room: RoomInternal): void {
  for (const player of room.players) {
    const view = buildRoomViewFromInternal(room, player.userId);
    void pushToUser(player.userId, {
      type: "multiplayer:state_update",
      roomId: room.id,
      gameType: room.gameType,
      state: view.state,
      moveVersion: room.moveVersion,
      turnUserId: view.turnUserId,
      status: room.status,
      winnerUserId: view.winnerUserId,
    }).catch((err: unknown) => {
      logError("Failed to push multiplayer:state_update", { roomId: room.id, userId: player.userId, message: err instanceof Error ? err.message : String(err) });
    });
  }
}

/**
 * Real coin/Pulse Score payout on a genuine game end — see
 * MultiplayerRewardConfig's doc comment (src/config.ts) for the full
 * formula reasoning. Called after the room's own state-change transaction
 * has already committed (same "reward payout is a separate, already-atomic
 * step, not nested inside the room-lock transaction" posture
 * gamesService.ts's submitScore already established for its own
 * creditCoins/awardPulseScore calls) — deliberately NOT wrapped in a
 * try/catch here either, matching that same precedent: if a reward call
 * throws, the room's own state change is already durably committed either
 * way, and the request that triggered this (a move, a forfeit, or even a
 * passive GET that happened to trigger Quiz Battle's lazy auto-resolution)
 * surfaces the failure as a 500, consistent with how this repo already
 * treats a reward-crediting failure elsewhere.
 */
async function payoutGameEnd(room: RoomInternal, winnerUserId: string | null, sourceChallengeId: string | null): Promise<void> {
  const isDraw = winnerUserId === null;

  if (isDraw) {
    for (const player of room.players) {
      if (config.multiplayerReward.coinsForDraw > 0) {
        await creditCoins(player.userId, config.multiplayerReward.coinsForDraw, `multiplayer_draw_${room.gameType}`);
      }
      await awardPulseScore(player.userId, "game_played", config.multiplayerReward.pulseScorePoints);
    }
  } else {
    if (config.multiplayerReward.coinsForWin > 0) {
      await creditCoins(winnerUserId, config.multiplayerReward.coinsForWin, `multiplayer_win_${room.gameType}`);
    }
    await awardPulseScore(winnerUserId, "game_played", config.multiplayerReward.pulseScorePoints);

    if (sourceChallengeId) {
      await pool.query("UPDATE game_challenges SET winner_user_id = $1 WHERE id = $2 AND winner_user_id IS NULL", [winnerUserId, sourceChallengeId]);
    }
  }

  logAudit("multiplayer_game_ended", { roomId: room.id, gameType: room.gameType, winnerUserId, isDraw }, true);
}

// -----------------------------------------------------------------------------
// POST /multiplayer/:gameType/queue
// -----------------------------------------------------------------------------

async function findActiveRoomIdForUser(gameType: MultiplayerGameType, userId: string): Promise<string | undefined> {
  const result = await pool.query<{ id: string }>(
    `SELECT r.id FROM multiplayer_rooms r
     JOIN multiplayer_room_players p ON p.room_id = r.id
     WHERE p.user_id = $1 AND r.game_type = $2 AND r.status = 'active'
     ORDER BY r.created_at DESC
     LIMIT 1`,
    [userId, gameType],
  );
  return result.rows[0]?.id;
}

/**
 * Race-safe matchmaking — see this file's own module doc comment
 * ("CONCURRENCY", item 1) for the full design. Locking the CALLER's own
 * queue row first, before searching for an opponent, is what prevents a
 * user from being independently matched twice under concurrent match
 * attempts (once as a "searcher" against one opponent, once as a
 * "candidate" grabbed by someone else's search) — any other transaction's
 * own opponent search uses `FOR UPDATE SKIP LOCKED`, which will skip this
 * user's row for as long as this transaction holds its lock.
 */
async function attemptMatch(userId: string, gameType: MultiplayerGameType): Promise<{ matched: boolean; room?: MultiplayerRoom }> {
  const client = await pool.connect();
  let matchedRoom: RoomInternal | null = null;
  let opponentForPush: string | null = null;

  try {
    await client.query("BEGIN");

    const selfRow = await client.query("SELECT 1 FROM multiplayer_matchmaking_queue WHERE user_id = $1 AND game_type = $2 FOR UPDATE", [
      userId,
      gameType,
    ]);
    if ((selfRow.rowCount ?? 0) === 0) {
      // Already matched by someone else's concurrent attempt (or never queued at all) — nothing to do.
      await client.query("COMMIT");
      return { matched: false };
    }

    const candidateRow = await client.query<{ user_id: string }>(
      `SELECT user_id FROM multiplayer_matchmaking_queue
       WHERE game_type = $1 AND user_id <> $2 AND queued_at > now() - make_interval(secs => $3)
       ORDER BY queued_at ASC
       LIMIT 1
       FOR UPDATE SKIP LOCKED`,
      [gameType, userId, QUEUE_ENTRY_TTL_SECONDS],
    );
    const opponentId = candidateRow.rows[0]?.user_id;
    if (!opponentId) {
      await client.query("COMMIT");
      return { matched: false };
    }

    await client.query("DELETE FROM multiplayer_matchmaking_queue WHERE game_type = $1 AND user_id = ANY($2::text[])", [
      gameType,
      [userId, opponentId],
    ]);

    // Random seat assignment — a real coin flip once, at match time.
    const [player0Id, player1Id] = Math.random() < 0.5 ? [userId, opponentId] : [opponentId, userId];
    matchedRoom = await createRoomInTransaction(client, gameType, player0Id, player1Id, null);
    opponentForPush = opponentId;

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  if (matchedRoom && opponentForPush) {
    const player0 = matchedRoom.players.find((p) => p.seat === 0)!;
    const player1 = matchedRoom.players.find((p) => p.seat === 1)!;
    notifyMatchedFireAndForget(matchedRoom, player0.userId, player1.userId);
    logAudit("multiplayer_room_matched", { roomId: matchedRoom.id, gameType, player0UserId: player0.userId, player1UserId: player1.userId }, true);
    return { matched: true, room: buildRoomViewFromInternal(matchedRoom, userId) };
  }

  return { matched: false };
}

export type JoinQueueOutcome =
  | { outcome: "queued" }
  | { outcome: "matched"; room: MultiplayerRoom }
  | { outcome: "already_in_room"; room: MultiplayerRoom };

/**
 * If the caller already has an active room for this game_type, that room
 * is returned immediately rather than queueing them a second time (a
 * best-effort UX nicety, not a strict invariant — attemptMatch's own
 * row-locking is what actually guarantees correctness under concurrency,
 * this check just avoids an unnecessary queue insert in the common case).
 */
export async function joinQueue(userId: string, gameType: MultiplayerGameType): Promise<JoinQueueOutcome> {
  await abandonIdleRooms();
  await pool.query("DELETE FROM multiplayer_matchmaking_queue WHERE queued_at < now() - make_interval(secs => $1)", [QUEUE_ENTRY_TTL_SECONDS]);
  const existingRoomId = await findActiveRoomIdForUser(gameType, userId);
  if (existingRoomId) {
    const room = await buildRoomView(existingRoomId, userId);
    if (room) return { outcome: "already_in_room", room };
  }

  // Joining again while already waiting renews the entry (the phone does this while it waits).
  await pool.query("INSERT INTO multiplayer_matchmaking_queue (user_id, game_type) VALUES ($1, $2) ON CONFLICT (user_id, game_type) DO UPDATE SET queued_at = now()", [
    userId,
    gameType,
  ]);

  const matchResult = await attemptMatch(userId, gameType);
  if (matchResult.matched && matchResult.room) {
    return { outcome: "matched", room: matchResult.room };
  }
  return { outcome: "queued" };
}

// -----------------------------------------------------------------------------
// DELETE /multiplayer/:gameType/queue
// -----------------------------------------------------------------------------

export async function leaveQueue(userId: string, gameType: MultiplayerGameType): Promise<void> {
  await pool.query("DELETE FROM multiplayer_matchmaking_queue WHERE user_id = $1 AND game_type = $2", [userId, gameType]);
}

// -----------------------------------------------------------------------------
// GET /multiplayer/queue-status
// -----------------------------------------------------------------------------

export interface MultiplayerQueueStatus {
  queuedGameTypes: MultiplayerGameType[];
  activeRooms: { roomId: string; gameType: MultiplayerGameType; opponentUserId: string; moveVersion: number }[];
}

/**
 * Deliberately simple, per this task's own explicit invitation to accept a
 * simpler behavior for now: this reports "are you currently queued" and
 * "which active room(s) are you currently seated in" — NOT a one-shot
 * "matched since your last poll" flag with its own acknowledgment state.
 * A client polling this after calling POST /multiplayer/:gameType/queue
 * will see its new room appear here the moment matchmaking succeeds, and
 * keeps seeing it for as long as the room stays 'active' — idempotent,
 * with no extra "have I already told this client about this room" state
 * to track. True push-while-disconnected (so a client doesn't need to
 * poll this at all) is a real gap this task explicitly flagged as an
 * acceptable future enhancement via Web Push (the existing
 * src/services/webPushClient.ts), not built here.
 */
export async function getQueueStatus(userId: string): Promise<MultiplayerQueueStatus> {
  await abandonIdleRooms();
  const queueRows = await pool.query<{ game_type: MultiplayerGameType }>(
    "SELECT game_type FROM multiplayer_matchmaking_queue WHERE user_id = $1",
    [userId],
  );
  const roomRows = await pool.query<{ id: string; game_type: MultiplayerGameType; move_version: number; opponent_user_id: string }>(
    `SELECT r.id, r.game_type, r.move_version, p2.user_id AS opponent_user_id
     FROM multiplayer_rooms r
     JOIN multiplayer_room_players p1 ON p1.room_id = r.id AND p1.user_id = $1
     JOIN multiplayer_room_players p2 ON p2.room_id = r.id AND p2.user_id <> $1
     WHERE r.status = 'active'`,
    [userId],
  );
  return {
    queuedGameTypes: queueRows.rows.map((r) => r.game_type),
    activeRooms: roomRows.rows.map((r) => ({ roomId: r.id, gameType: r.game_type, opponentUserId: OPPONENT_ALIAS, moveVersion: r.move_version })),
  };
}

// -----------------------------------------------------------------------------
// POST /multiplayer/from-challenge/:challengeId
// -----------------------------------------------------------------------------

export type ConvertChallengeOutcome =
  | { outcome: "created"; room: MultiplayerRoom }
  | { outcome: "already_converted"; room: MultiplayerRoom }
  | { outcome: "not_found" }
  | { outcome: "forbidden" }
  | { outcome: "invalid"; reason: string };

/**
 * Alternative entry point to a real room, bypassing the anonymous
 * matchmaking queue entirely — both parties are already known and have
 * already agreed to play via Phase 15's existing challenge accept flow
 * (gameChallengesService.ts's respondToChallenge), so they're seated
 * immediately, same posture as the matchmaking path.
 */
export async function convertChallengeToRoom(challengeId: string, callerId: string): Promise<ConvertChallengeOutcome> {
  const challengeResult = await pool.query<{
    id: string;
    conversation_id: string;
    challenger_user_id: string;
    game_type: string;
    status: string;
  }>("SELECT id, conversation_id, challenger_user_id, game_type, status FROM game_challenges WHERE id = $1", [challengeId]);
  const challenge = challengeResult.rows[0];
  if (!challenge) return { outcome: "not_found" };

  if (!(MULTIPLAYER_GAME_TYPES as readonly string[]).includes(challenge.game_type)) {
    return {
      outcome: "invalid",
      reason: `'${challenge.game_type}' is a solo game with its own score-persistence flow (GET /games/${challenge.game_type}/leaderboard), not a real multiplayer room.`,
    };
  }
  const gameType = challenge.game_type as MultiplayerGameType;

  if (challenge.status !== "accepted") {
    return { outcome: "invalid", reason: `This challenge is '${challenge.status}', not 'accepted'.` };
  }

  const otherMemberResult = await pool.query<{ user_id: string }>(
    "SELECT user_id FROM conversation_members WHERE conversation_id = $1 AND user_id <> $2",
    [challenge.conversation_id, challenge.challenger_user_id],
  );
  const recipientId = otherMemberResult.rows[0]?.user_id;
  if (!recipientId) return { outcome: "invalid", reason: "This challenge's conversation has no other participant." };

  if (callerId !== challenge.challenger_user_id && callerId !== recipientId) {
    return { outcome: "forbidden" };
  }

  const existing = await pool.query<{ id: string }>("SELECT id FROM multiplayer_rooms WHERE source_challenge_id = $1", [challengeId]);
  if (existing.rows[0]) {
    const room = await buildRoomView(existing.rows[0].id, callerId);
    if (room) return { outcome: "already_converted", room };
  }

  const client = await pool.connect();
  let createdRoom: RoomInternal | null = null;
  try {
    await client.query("BEGIN");
    createdRoom = await createRoomInTransaction(client, gameType, challenge.challenger_user_id, recipientId, challengeId);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    if (isUniqueViolation(err)) {
      // Lost a race to convert the same challenge concurrently — the
      // winner's room is the real one; return that instead of erroring.
      const raced = await pool.query<{ id: string }>("SELECT id FROM multiplayer_rooms WHERE source_challenge_id = $1", [challengeId]);
      if (raced.rows[0]) {
        const room = await buildRoomView(raced.rows[0].id, callerId);
        if (room) return { outcome: "already_converted", room };
      }
    }
    throw err;
  } finally {
    client.release();
  }

  notifyMatchedFireAndForget(createdRoom, challenge.challenger_user_id, recipientId);
  logAudit(
    "multiplayer_challenge_converted",
    { roomId: createdRoom.id, challengeId, gameType, challengerUserId: challenge.challenger_user_id, recipientUserId: recipientId },
    true,
  );

  return { outcome: "created", room: buildRoomViewFromInternal(createdRoom, callerId) };
}

// -----------------------------------------------------------------------------
// GET /multiplayer/rooms/:roomId
// -----------------------------------------------------------------------------

export type GetRoomOutcome = { outcome: "success"; room: MultiplayerRoom } | { outcome: "not_found" } | { outcome: "forbidden" };

/**
 * Applies Quiz Battle's lazy time-based auto-resolution (see
 * multiplayerQuizBattleEngine.ts's maybeAutoResolve) before building the
 * response, inside the same real row-lock transaction submitMove uses —
 * so a read never observes (or fails to apply) a round whose deadline has
 * already passed, without needing a background sweep job.
 */
export async function getRoom(roomId: string, userId: string): Promise<GetRoomOutcome> {
  await abandonIdleRooms();
  const client = await pool.connect();
  let internalRoom: RoomInternal | null = null;
  let endedInfo: { winnerUserId: string | null; sourceChallengeId: string | null } | null = null;

  try {
    await client.query("BEGIN");

    const roomRowResult = await client.query<MultiplayerRoomDbRow>(`SELECT ${ROOM_COLUMNS} FROM multiplayer_rooms WHERE id = $1 FOR UPDATE`, [
      roomId,
    ]);
    let roomRow = roomRowResult.rows[0];
    if (!roomRow) {
      await client.query("COMMIT");
      return { outcome: "not_found" };
    }

    const players = await fetchPlayersRows(client, roomId);
    const me = players.find((p) => p.user_id === userId);
    if (!me) {
      await client.query("COMMIT");
      return { outcome: "forbidden" };
    }

    if (roomRow.status === "active") {
      const player0 = players.find((p) => p.seat === 0)!;
      const player1 = players.find((p) => p.seat === 1)!;
      const auto = maybeAutoResolveState(roomRow.game_type, roomRow.state, player0.user_id, player1.user_id);
      if (auto.changed) {
        roomRow = await persistRoomUpdate(client, roomId, {
          state: auto.state,
          moveVersion: roomRow.move_version + 1,
          turnUserId: null,
          ended: auto.ended,
          winnerUserId: auto.ended ? (auto.winnerUserId ?? null) : null,
        });
        if (auto.ended) endedInfo = { winnerUserId: auto.winnerUserId ?? null, sourceChallengeId: roomRow.source_challenge_id };
      }
    }

    await client.query("COMMIT");
    internalRoom = { ...mapRoomRow(roomRow), players: players.map(mapPlayerRow) };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  if (endedInfo) {
    notifyStateUpdateFireAndForget(internalRoom);
    await payoutGameEnd(internalRoom, endedInfo.winnerUserId, endedInfo.sourceChallengeId);
  }

  return { outcome: "success", room: buildRoomViewFromInternal(internalRoom, userId) };
}

// -----------------------------------------------------------------------------
// POST /multiplayer/rooms/:roomId/move
// -----------------------------------------------------------------------------

export type SubmitMoveOutcome =
  | { outcome: "applied"; room: MultiplayerRoom }
  | { outcome: "not_found" }
  | { outcome: "forbidden" }
  | { outcome: "room_not_active" }
  | { outcome: "not_your_turn" }
  | { outcome: "state_out_of_date"; currentMoveVersion: number }
  | { outcome: "invalid"; reason: string };

/**
 * The one entry point every real move goes through. See this file's own
 * module doc comment ("CONCURRENCY", item 2) for the row-locking design.
 * Order of checks, deliberately in this sequence (matching this task's own
 * explicit ordering): room active -> caller is a seated player -> (if
 * turn-based) it's the caller's turn -> moveVersion matches the room's
 * CURRENT version (evaluated AFTER Quiz Battle's lazy auto-resolution may
 * have already bumped it — see below) -> the move is legal for this
 * game_type's current state.
 *
 * Quiz Battle's lazy auto-resolution runs FIRST, unconditionally, whenever
 * the room is 'active' — regardless of whether the caller turns out to be
 * a valid seated player or their move turns out to be accepted. Any
 * resulting state change is persisted in the SAME transaction as (or
 * instead of) the caller's own move, and both players are pushed a fresh
 * state_update if anything actually changed, even when the caller's own
 * submitted move is ultimately rejected.
 */
export async function submitMove(roomId: string, userId: string, moveVersion: number, move: Record<string, unknown>): Promise<SubmitMoveOutcome> {
  await abandonIdleRooms();
  const client = await pool.connect();
  let internalRoom: RoomInternal | null = null;
  let outcome: SubmitMoveOutcome | null = null;
  let endedInfo: { winnerUserId: string | null; sourceChallengeId: string | null } | null = null;
  let roomChanged = false;

  try {
    await client.query("BEGIN");

    const roomRowResult = await client.query<MultiplayerRoomDbRow>(`SELECT ${ROOM_COLUMNS} FROM multiplayer_rooms WHERE id = $1 FOR UPDATE`, [
      roomId,
    ]);
    let roomRow = roomRowResult.rows[0];
    if (!roomRow) {
      await client.query("COMMIT");
      return { outcome: "not_found" };
    }

    const players = await fetchPlayersRows(client, roomId);
    const player0 = players.find((p) => p.seat === 0)!;
    const player1 = players.find((p) => p.seat === 1)!;
    const me = players.find((p) => p.user_id === userId);

    if (roomRow.status === "active") {
      const auto = maybeAutoResolveState(roomRow.game_type, roomRow.state, player0.user_id, player1.user_id);
      if (auto.changed) {
        roomRow = await persistRoomUpdate(client, roomId, {
          state: auto.state,
          moveVersion: roomRow.move_version + 1,
          turnUserId: null,
          ended: auto.ended,
          winnerUserId: auto.ended ? (auto.winnerUserId ?? null) : null,
        });
        roomChanged = true;
        if (auto.ended) endedInfo = { winnerUserId: auto.winnerUserId ?? null, sourceChallengeId: roomRow.source_challenge_id };
      }
    }

    if (!me) {
      outcome = { outcome: "forbidden" };
    } else if (roomRow.status !== "active") {
      outcome = { outcome: "room_not_active" };
    } else if (isTurnBased(roomRow.game_type) && roomRow.turn_user_id !== userId) {
      outcome = { outcome: "not_your_turn" };
    } else if (moveVersion !== roomRow.move_version) {
      outcome = { outcome: "state_out_of_date", currentMoveVersion: roomRow.move_version };
    } else {
      const result = applyEngineMove(roomRow.game_type, roomRow.state, me.seat as Seat, move, player0.user_id, player1.user_id);
      if (!result.ok) {
        outcome = { outcome: "invalid", reason: result.reason };
      } else {
        roomRow = await persistRoomUpdate(client, roomId, {
          state: result.state,
          moveVersion: roomRow.move_version + 1,
          turnUserId: result.turnUserId,
          ended: result.ended,
          winnerUserId: result.ended ? (result.winnerUserId ?? null) : null,
        });
        roomChanged = true;
        if (result.ended) endedInfo = { winnerUserId: result.winnerUserId ?? null, sourceChallengeId: roomRow.source_challenge_id };
        outcome = { outcome: "applied", room: null as unknown as MultiplayerRoom }; // filled in below, after commit
      }
    }

    await client.query("COMMIT");
    internalRoom = { ...mapRoomRow(roomRow), players: players.map(mapPlayerRow) };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  if (roomChanged) {
    notifyStateUpdateFireAndForget(internalRoom);
  }
  if (endedInfo) {
    await payoutGameEnd(internalRoom, endedInfo.winnerUserId, endedInfo.sourceChallengeId);
  }

  if (outcome!.outcome === "applied") {
    return { outcome: "applied", room: buildRoomViewFromInternal(internalRoom, userId) };
  }
  return outcome!;
}

// -----------------------------------------------------------------------------
// POST /multiplayer/rooms/:roomId/forfeit
// -----------------------------------------------------------------------------

export type ForfeitOutcome =
  | { outcome: "forfeited"; room: MultiplayerRoom }
  | { outcome: "not_found" }
  | { outcome: "forbidden" }
  | { outcome: "room_not_active" };

export async function forfeitRoom(roomId: string, userId: string): Promise<ForfeitOutcome> {
  const client = await pool.connect();
  let internalRoom: RoomInternal | null = null;
  let outcome: ForfeitOutcome | null = null;
  let winnerUserId: string | null = null;
  let sourceChallengeId: string | null = null;

  try {
    await client.query("BEGIN");

    const roomRowResult = await client.query<MultiplayerRoomDbRow>(`SELECT ${ROOM_COLUMNS} FROM multiplayer_rooms WHERE id = $1 FOR UPDATE`, [
      roomId,
    ]);
    const roomRow = roomRowResult.rows[0];
    if (!roomRow) {
      await client.query("COMMIT");
      return { outcome: "not_found" };
    }

    const players = await fetchPlayersRows(client, roomId);
    const me = players.find((p) => p.user_id === userId);
    if (!me) {
      await client.query("COMMIT");
      return { outcome: "forbidden" };
    }
    if (roomRow.status !== "active") {
      await client.query("COMMIT");
      return { outcome: "room_not_active" };
    }

    const other = players.find((p) => p.user_id !== userId)!;
    winnerUserId = other.user_id;
    sourceChallengeId = roomRow.source_challenge_id;

    await client.query("UPDATE multiplayer_room_players SET forfeit = true, left_at = now() WHERE room_id = $1 AND user_id = $2", [roomId, userId]);
    const updatedRoomResult = await client.query<MultiplayerRoomDbRow>(
      `UPDATE multiplayer_rooms SET status = 'completed', winner_user_id = $2, ended_at = now() WHERE id = $1 RETURNING ${ROOM_COLUMNS}`,
      [roomId, winnerUserId],
    );

    await client.query("COMMIT");

    const updatedPlayers = players.map((p) => (p.user_id === userId ? { ...p, forfeit: true } : p));
    internalRoom = { ...mapRoomRow(updatedRoomResult.rows[0]), players: updatedPlayers.map(mapPlayerRow) };
    outcome = { outcome: "forfeited", room: buildRoomViewFromInternal(internalRoom, userId) };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  if (internalRoom) {
    notifyStateUpdateFireAndForget(internalRoom);
    await payoutGameEnd(internalRoom, winnerUserId, sourceChallengeId);
    logAudit("multiplayer_room_forfeited", { roomId, actorUserId: userId, winnerUserId }, true);
  }

  return outcome!;
}
