// -----------------------------------------------------------------------------
// src/services/couplesGames/couplesSessionsService.ts
//
// Couples games round 2: play a Couples game with your partner online.
//
// One person invites someone they share a 1:1 chat with. Once the partner
// accepts, each phone sends its moves here and the server passes them to the
// other phone, in order (seq), live through pushToUser and also readable with
// GET …/moves?after= (so a phone that missed a push catches up). The server
// never looks inside a move: the game decides what a move means. Moves are
// game data, not chat, so they aren't end-to-end encrypted; they're deleted
// when the session ends.
//
// Who can play: both accounts 18+ by date of birth (same check as Truth or
// Dare's Couples pack), neither has blocked the other, and the game is a live
// Couples creator game that supports online play, or one of Skrim's own
// Couples games ("skrim:<id>").
// -----------------------------------------------------------------------------

import { pool } from "../../db/pool.js";
import { config } from "../../config.js";
import { logError } from "../../logger.js";
import { pushToUser } from "../../redis/userNotify.js";
import { areBlockedEitherDirection } from "../privacyService.js";
import { isAdult } from "../truthdarePartyService.js";
import { COUPLES_CATEGORY, getGameRow } from "../creatorGames/creatorGamesService.js";

/** Skrim's own Couples games that can be played online (skrimfront's starter games). */
export const SKRIM_COUPLES_GAMES: Record<string, string> = {
  knowme: "How Well Do You Know Me?",
  drawguess: "Draw and Guess",
  // Couples round 4 (Jan 2027): Truth or Dare with your partner (Couples or Spicy), and Memory Match.
  truthdare: "Truth or Dare: Couples",
  memory: "Memory Match",
};

export type SessionStatus = "invited" | "playing" | "ended" | "declined";

interface SessionRow {
  session_id: string;
  game_ref: string;
  conversation_id: string;
  host_user_id: string;
  guest_user_id: string;
  status: SessionStatus;
  move_count: number;
  expires_at: Date;
  ended_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface SessionPerson { userId: string; username: string | null; displayName: string | null; avatarUrl: string | null }

export interface ClientSession {
  sessionId: string;
  gameRef: string;
  /** "creator" (gameId is set) or "skrim" (skrimId is set). */
  kind: "creator" | "skrim";
  gameId: string | null;
  skrimId: string | null;
  title: string;
  conversationId: string;
  /** Your seat: 0 = you invited, 1 = you were invited. */
  seat: 0 | 1;
  /** invited · playing · ended · declined ("invited" past its time reads as ended). */
  status: SessionStatus;
  partner: SessionPerson;
  moveCount: number;
  expiresAt: string;
  createdAt: string;
}

export interface ClientMove { seq: number; fromMe: boolean; move: unknown }

export type SessionOutcome<T> =
  | { outcome: "ok"; value: T }
  | { outcome: "not_found" }
  | { outcome: "invalid"; reason: string }
  | { outcome: "conflict"; reason: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What a game_ref points at: a live Couples creator game with online play, or a Skrim Couples game. */
async function resolveGame(gameRef: string): Promise<{ kind: "creator" | "skrim"; title: string; ownerUserId: string | null } | null> {
  if (gameRef.startsWith("skrim:")) {
    const id = gameRef.slice("skrim:".length);
    const title = SKRIM_COUPLES_GAMES[id];
    return title ? { kind: "skrim", title, ownerUserId: null } : null;
  }
  if (!UUID_RE.test(gameRef)) return null;
  const g = await getGameRow(gameRef);
  if (!g || g.category !== COUPLES_CATEGORY) return null;
  const mode = g.two_player ?? "none";
  if (mode !== "online" && mode !== "both") return null;
  // Online play needs a live game (the partner can only open live games).
  if (g.status !== "live" || !g.live_version_id) return null;
  return { kind: "creator", title: g.title, ownerUserId: g.owner_user_id };
}

/** Marks an invite past its time, or a session with no move for idleHours, as ended. */
function effectiveStatus(s: SessionRow): SessionStatus {
  if (s.status === "invited" && new Date(s.expires_at).getTime() < Date.now()) return "ended";
  if (s.status === "playing" && new Date(s.updated_at).getTime() < Date.now() - config.couplesGames.idleHours * 60 * 60 * 1000) return "ended";
  return s.status;
}

async function personFor(userId: string): Promise<SessionPerson> {
  const r = await pool.query<{ username: string | null; display_name: string | null; avatar_url: string | null }>(
    `SELECT username, display_name, avatar_url FROM users WHERE user_id = $1`, [userId]);
  const u = r.rows[0];
  return { userId, username: u?.username ?? null, displayName: u?.display_name ?? null, avatarUrl: u?.avatar_url ?? null };
}

async function toClient(s: SessionRow, viewerUserId: string): Promise<ClientSession> {
  const seat: 0 | 1 = s.host_user_id === viewerUserId ? 0 : 1;
  const partnerId = seat === 0 ? s.guest_user_id : s.host_user_id;
  const skrim = s.game_ref.startsWith("skrim:");
  let title = skrim ? (SKRIM_COUPLES_GAMES[s.game_ref.slice(6)] ?? "Couples game") : "Couples game";
  if (!skrim) {
    const g = await getGameRow(s.game_ref);
    if (g) title = g.title;
  }
  return {
    sessionId: s.session_id,
    gameRef: s.game_ref,
    kind: skrim ? "skrim" : "creator",
    gameId: skrim ? null : s.game_ref,
    skrimId: skrim ? s.game_ref.slice(6) : null,
    title,
    conversationId: s.conversation_id,
    seat,
    status: effectiveStatus(s),
    partner: await personFor(partnerId),
    moveCount: s.move_count,
    expiresAt: new Date(s.expires_at).toISOString(),
    createdAt: new Date(s.created_at).toISOString(),
  };
}

function push(userId: string, payload: Record<string, unknown>): void {
  void pushToUser(userId, payload).catch((err: unknown) => {
    logError("Failed to push couples game event", { userId, type: String(payload.type), message: err instanceof Error ? err.message : String(err) });
  });
}

async function loadForMember(sessionId: string, userId: string): Promise<SessionRow | null> {
  if (!UUID_RE.test(sessionId)) return null;
  const r = await pool.query<SessionRow>(
    `SELECT * FROM couples_sessions WHERE session_id = $1 AND (host_user_id = $2 OR guest_user_id = $2)`, [sessionId, userId]);
  return r.rows[0] ?? null;
}

const NOT_ADULT = "Couples games are for accounts that are 18 or over. Add your date of birth in your profile to play.";

/** Invite the other person in a 1:1 chat to play. */
export async function createSession(hostUserId: string, input: { gameRef: string; conversationId: string }): Promise<SessionOutcome<ClientSession>> {
  if (!(await isAdult(hostUserId))) return { outcome: "invalid", reason: NOT_ADULT };
  const game = await resolveGame(input.gameRef);
  if (!game) return { outcome: "not_found" };

  const convo = await pool.query<{ is_group: boolean }>(`SELECT is_group FROM conversations WHERE conversation_id = $1`, [input.conversationId]);
  if (!convo.rows[0]) return { outcome: "not_found" };
  if (convo.rows[0].is_group) return { outcome: "invalid", reason: "Pick a one-to-one chat. Couples games are for two people." };
  const members = await pool.query<{ user_id: string }>(`SELECT user_id FROM conversation_members WHERE conversation_id = $1`, [input.conversationId]);
  const ids = members.rows.map((m) => m.user_id);
  if (!ids.includes(hostUserId)) return { outcome: "not_found" };
  const guestUserId = ids.find((id) => id !== hostUserId);
  if (!guestUserId) return { outcome: "invalid", reason: "There's nobody else in this chat to invite." };
  if (await areBlockedEitherDirection(hostUserId, guestUserId)) return { outcome: "not_found" };
  if (game.ownerUserId && game.ownerUserId !== hostUserId && (await areBlockedEitherDirection(guestUserId, game.ownerUserId))) return { outcome: "not_found" };
  if (!(await isAdult(guestUserId))) return { outcome: "invalid", reason: "Your partner can't play Couples games yet." };

  const open = await pool.query<{ n: string }>(
    `SELECT count(*) AS n FROM couples_sessions
      WHERE (host_user_id = $1 OR guest_user_id = $1)
        AND ((status = 'invited' AND expires_at > now()) OR (status = 'playing' AND updated_at > now() - make_interval(hours => $2)))`,
    [hostUserId, config.couplesGames.idleHours],
  );
  if (Number(open.rows[0]?.n ?? 0) >= config.couplesGames.maxOpenSessions) {
    return { outcome: "conflict", reason: `You have ${config.couplesGames.maxOpenSessions} Couples games open. Finish or leave one first.` };
  }

  // A new invite for the same game in the same chat replaces an older open one.
  await pool.query(
    `UPDATE couples_sessions SET status = 'ended', ended_at = now(), updated_at = now()
      WHERE conversation_id = $1 AND game_ref = $2 AND status IN ('invited','playing')`,
    [input.conversationId, input.gameRef],
  );
  const ins = await pool.query<SessionRow>(
    `INSERT INTO couples_sessions (game_ref, conversation_id, host_user_id, guest_user_id, expires_at)
     VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5)) RETURNING *`,
    [input.gameRef, input.conversationId, hostUserId, guestUserId, config.couplesGames.inviteMinutes],
  );
  const row = ins.rows[0];
  const forGuest = await toClient(row, guestUserId);
  push(guestUserId, { type: "couples-invite", session: forGuest });
  void (async () => {
    const { createNotification } = await import("../notificationsService.js");
    await createNotification({
      recipientUserId: guestUserId, actorUserId: hostUserId, type: "couples_game_invite", contentType: null, contentId: row.session_id,
      metadata: { sessionId: row.session_id, title: game.title, gameRef: input.gameRef },
    });
  })().catch(() => {});
  return { outcome: "ok", value: await toClient(row, hostUserId) };
}

/** Invites waiting for you, and games you're in. */
export async function listMySessions(userId: string): Promise<{ invites: ClientSession[]; playing: ClientSession[]; sent: ClientSession[] }> {
  const r = await pool.query<SessionRow>(
    `SELECT * FROM couples_sessions
      WHERE (host_user_id = $1 OR guest_user_id = $1) AND status IN ('invited','playing')
      ORDER BY created_at DESC LIMIT 50`,
    [userId],
  );
  const invites: ClientSession[] = [];
  const playing: ClientSession[] = [];
  const sent: ClientSession[] = [];
  for (const row of r.rows) {
    const status = effectiveStatus(row);
    if (status === "ended") continue;
    if (await areBlockedEitherDirection(row.host_user_id, row.guest_user_id)) continue;
    const s = await toClient(row, userId);
    if (status === "playing") playing.push(s);
    else if (row.guest_user_id === userId) invites.push(s);
    else sent.push(s);
  }
  return { invites, playing, sent };
}

export async function getSession(userId: string, sessionId: string): Promise<ClientSession | null> {
  const row = await loadForMember(sessionId, userId);
  return row ? toClient(row, userId) : null;
}

/** The invited person says yes. */
export async function acceptSession(userId: string, sessionId: string): Promise<SessionOutcome<ClientSession>> {
  const row = await loadForMember(sessionId, userId);
  if (!row || row.guest_user_id !== userId) return { outcome: "not_found" };
  if (effectiveStatus(row) !== "invited") return { outcome: "conflict", reason: "This invite has ended. Ask your partner to send a new one." };
  if (await areBlockedEitherDirection(row.host_user_id, row.guest_user_id)) return { outcome: "not_found" };
  const up = await pool.query<SessionRow>(
    `UPDATE couples_sessions SET status = 'playing', updated_at = now()
      WHERE session_id = $1 AND status = 'invited' AND expires_at > now() RETURNING *`,
    [sessionId],
  );
  const s = up.rows[0];
  if (!s) return { outcome: "conflict", reason: "This invite has ended. Ask your partner to send a new one." };
  push(s.host_user_id, { type: "couples-session", event: "accepted", session: await toClient(s, s.host_user_id) });
  return { outcome: "ok", value: await toClient(s, userId) };
}

/** The invited person says no. */
export async function declineSession(userId: string, sessionId: string): Promise<SessionOutcome<null>> {
  const row = await loadForMember(sessionId, userId);
  if (!row || row.guest_user_id !== userId) return { outcome: "not_found" };
  const up = await pool.query<SessionRow>(
    `UPDATE couples_sessions SET status = 'declined', ended_at = now(), updated_at = now()
      WHERE session_id = $1 AND status = 'invited' RETURNING *`,
    [sessionId],
  );
  if (up.rows[0]) push(row.host_user_id, { type: "couples-session", event: "declined", session: await toClient(up.rows[0], row.host_user_id) });
  return { outcome: "ok", value: null };
}

/** Either person leaves (or the game is over). The moves are deleted. */
export async function leaveSession(userId: string, sessionId: string): Promise<SessionOutcome<null>> {
  const row = await loadForMember(sessionId, userId);
  if (!row) return { outcome: "not_found" };
  const up = await pool.query<SessionRow>(
    `UPDATE couples_sessions SET status = 'ended', ended_at = now(), updated_at = now()
      WHERE session_id = $1 AND status IN ('invited','playing') RETURNING *`,
    [sessionId],
  );
  await pool.query(`DELETE FROM couples_session_moves WHERE session_id = $1`, [sessionId]);
  const otherId = row.host_user_id === userId ? row.guest_user_id : row.host_user_id;
  if (up.rows[0]) push(otherId, { type: "couples-session", event: "left", session: await toClient(up.rows[0], otherId) });
  return { outcome: "ok", value: null };
}

/** Send a move to your partner. The server keeps the order and passes it on. */
export async function sendMove(userId: string, sessionId: string, move: unknown): Promise<SessionOutcome<{ seq: number }>> {
  const text = JSON.stringify(move ?? null);
  if (Buffer.byteLength(text, "utf8") > config.couplesGames.maxMoveBytes) {
    return { outcome: "invalid", reason: `A move can be up to ${config.couplesGames.maxMoveBytes} bytes.` };
  }
  const row = await loadForMember(sessionId, userId);
  if (!row) return { outcome: "not_found" };
  if (effectiveStatus(row) !== "playing") return { outcome: "conflict", reason: "This game isn't running. Start a new one with your partner." };
  if (row.move_count >= config.couplesGames.maxMovesPerSession) return { outcome: "conflict", reason: "This game has reached its move limit. Start a new one." };

  const client = await pool.connect();
  let seq = 0;
  try {
    await client.query("BEGIN");
    const bump = await client.query<{ move_count: number }>(
      `UPDATE couples_sessions SET move_count = move_count + 1, updated_at = now()
        WHERE session_id = $1 AND status = 'playing' RETURNING move_count`,
      [sessionId],
    );
    if (!bump.rows[0]) { await client.query("ROLLBACK"); return { outcome: "conflict", reason: "This game isn't running. Start a new one with your partner." }; }
    seq = bump.rows[0].move_count;
    await client.query(`INSERT INTO couples_session_moves (session_id, seq, from_user_id, move) VALUES ($1, $2, $3, $4::json)`, [sessionId, seq, userId, text]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  const otherId = row.host_user_id === userId ? row.guest_user_id : row.host_user_id;
  push(otherId, { type: "couples-move", sessionId, seq, move: JSON.parse(text) as unknown });
  return { outcome: "ok", value: { seq } };
}

/** Moves after a seq, oldest first (for a phone catching up). */
export async function listMoves(userId: string, sessionId: string, after: number, limit: number): Promise<SessionOutcome<{ moves: ClientMove[]; status: SessionStatus }>> {
  const row = await loadForMember(sessionId, userId);
  if (!row) return { outcome: "not_found" };
  const r = await pool.query<{ seq: number; from_user_id: string; move: unknown }>(
    `SELECT seq, from_user_id, move FROM couples_session_moves WHERE session_id = $1 AND seq > $2 ORDER BY seq ASC LIMIT $3`,
    [sessionId, after, limit],
  );
  return {
    outcome: "ok",
    value: { moves: r.rows.map((m) => ({ seq: m.seq, fromMe: m.from_user_id === userId, move: m.move })), status: effectiveStatus(row) },
  };
}
