// -----------------------------------------------------------------------------
// Tic Tac Toe party rooms (2 friends, online, private) — same design as
// snlPartyService.ts / ludoPartyService.ts, with the Tic Tac Toe engine.
//
// - The host creates a room and gets a 6-letter code; one friend joins with
//   the code (or an invite link carrying it).
// - The host picks the board (3×3, 4×4, 5×5, 7×7 or Ultimate) and starts.
//   Players send "play square i"; the server checks it's their turn and that
//   the square is legal. Seat 0 = ⚡ (mark 1), seat 1 = 💜 (mark 2).
// - After a game ends the host can start the next one ("play again"): the
//   score (`wins`) is kept and who starts swaps each game.
// - Every change bumps `version`; phones poll GET /party/tictactoe/... .
// - If the player whose turn it is goes quiet for 40 s, the other one can
//   "nudge": the server plays the best square for them.
// - Leaving: in the lobby you just leave (host passes on); during a game the
//   other player wins.
// No coins or scores are paid for party games.
// -----------------------------------------------------------------------------
import { randomInt, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "../db/pool.js";
import { bestMove, leavePlayer, legalMoves, move, newFriendsGame, VARIANTS, type Ev, type State } from "./tttParty/engine.js";

export const PARTY_MAX = 2;
const LOG_KEEP = 80;
const IDLE_MS = 40_000;
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export class PartyError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

interface Stored {
  game: State;          // events stripped (kept in log)
  log: Ev[];
  evTotal: number;
  order: string[];      // userId per player index
  variant: string;
  games: number;        // games started in this room
  wins: number[];       // games won per seat
}
interface RoomRow { id: string; code: string; host_id: string; status: "lobby" | "playing" | "ended"; state: Stored | null; version: number; updated_at: Date }
interface PlayerRow { user_id: string; seat: number; name: string; left_at: Date | null }

export interface PartyView {
  roomId: string; code: string; hostId: string; status: RoomRow["status"]; version: number; updatedAt: string;
  players: { userId: string; name: string; seat: number; left: boolean }[];
  /** your player index in the game (-1 = not playing) */
  me: number;
  game: (Omit<State, "seed" | "events" | "cfg"> & { variant: string; games: number; wins: number[] }) | null;
  events: Ev[]; evTotal: number;
  /** the player whose turn it is has been idle long enough to be nudged */
  canNudge: boolean;
}

const cleanName = (n: unknown) => String(n ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 24) || "Player";

function view(room: RoomRow, players: PlayerRow[], me: string): PartyView {
  const st = room.state;
  let game: PartyView["game"] = null;
  if (st) {
    const { seed: _s, events: _e, cfg: _c, ...rest } = st.game; void _s; void _e; void _c;
    game = { ...rest, variant: st.variant, games: st.games, wins: st.wins };
  }
  const idle = Date.now() - new Date(room.updated_at).getTime() > IDLE_MS;
  return {
    roomId: room.id, code: room.code, hostId: room.host_id, status: room.status, version: room.version, updatedAt: new Date(room.updated_at).toISOString(),
    players: players.sort((a, b) => a.seat - b.seat).map((p) => ({ userId: p.user_id, name: p.name, seat: p.seat, left: !!p.left_at })),
    me: st ? st.order.indexOf(me) : -1,
    game, events: st ? st.log : [], evTotal: st ? st.evTotal : 0,
    canNudge: room.status === "playing" && idle,
  };
}

async function load(c: Pick<PoolClient, "query">, roomId: string, lock = false) {
  const r = await c.query(`SELECT id, code, host_id, status, state, version, updated_at FROM ttt_party_rooms WHERE id=$1${lock ? " FOR UPDATE" : ""}`, [roomId]);
  const room = r.rows[0] as RoomRow | undefined;
  if (!room) throw new PartyError(404, "Room not found.");
  const p = await c.query(`SELECT user_id, seat, name, left_at FROM ttt_party_players WHERE room_id=$1`, [roomId]);
  return { room, players: p.rows as PlayerRow[] };
}
function isMember(players: PlayerRow[], userId: string) { return players.some((p) => p.user_id === userId); }

async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try { await c.query("BEGIN"); const out = await fn(c); await c.query("COMMIT"); return out; }
  catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
  finally { c.release(); }
}

function newCode() { let s = ""; for (let i = 0; i < 6; i++) s += CODE_CHARS[randomInt(CODE_CHARS.length)]; return s; }

export async function createParty(userId: string, name: string): Promise<PartyView> {
  return tx(async (c) => {
    // one open lobby per host
    await c.query(`UPDATE ttt_party_rooms SET status='ended', updated_at=now() WHERE host_id=$1 AND status='lobby'`, [userId]);
    for (let attempt = 0; attempt < 5; attempt++) {
      const id = randomUUID(), code = newCode();
      const ins = await c.query(`INSERT INTO ttt_party_rooms (id, code, host_id) VALUES ($1,$2,$3) ON CONFLICT (code) DO NOTHING RETURNING id`, [id, code, userId]);
      if (!ins.rowCount) continue;
      await c.query(`INSERT INTO ttt_party_players (room_id, user_id, seat, name) VALUES ($1,$2,0,$3)`, [id, userId, cleanName(name)]);
      const { room, players } = await load(c, id);
      return view(room, players, userId);
    }
    throw new PartyError(500, "Could not create a room. Try again.");
  });
}

export async function joinParty(userId: string, code: string, name: string): Promise<PartyView> {
  const clean = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  return tx(async (c) => {
    const r = await c.query(`SELECT id FROM ttt_party_rooms WHERE code=$1 AND status<>'ended' ORDER BY created_at DESC LIMIT 1`, [clean]);
    if (!r.rows[0]) throw new PartyError(404, "No room with that code.");
    const { room, players } = await load(c, r.rows[0].id, true);
    if (isMember(players, userId)) return view(room, players, userId);
    if (room.status !== "lobby") throw new PartyError(409, "That game has already started.");
    const active = players.filter((p) => !p.left_at);
    if (active.length >= PARTY_MAX) throw new PartyError(409, "That room is full (2 players).");
    const used = new Set(players.map((p) => p.seat));
    let seat = 0; while (used.has(seat)) seat++;
    await c.query(`INSERT INTO ttt_party_players (room_id, user_id, seat, name) VALUES ($1,$2,$3,$4)`, [room.id, userId, seat, cleanName(name)]);
    await c.query(`UPDATE ttt_party_rooms SET version=version+1, updated_at=now() WHERE id=$1`, [room.id]);
    const after = await load(c, room.id);
    return view(after.room, after.players, userId);
  });
}

export async function getParty(roomId: string, userId: string): Promise<PartyView> {
  const { room, players } = await load(pool, roomId);
  if (!isMember(players, userId)) throw new PartyError(403, "You are not in this room.");
  return view(room, players, userId);
}

function append(st: Stored, evs: Ev[]) {
  st.log.push(...evs); st.evTotal += evs.length;
  if (st.log.length > LOG_KEEP) st.log = st.log.slice(-LOG_KEEP);
}
async function save(c: PoolClient, room: RoomRow, st: Stored, status?: RoomRow["status"]) {
  await c.query(`UPDATE ttt_party_rooms SET state=$2, status=$3, version=version+1, updated_at=now() WHERE id=$1`, [room.id, JSON.stringify(st), status ?? room.status]);
}
/** run an engine step, capturing the events it produced */
function step(st: Stored, fn: (s: State) => void) {
  const s: State = { ...st.game, cfg: newFriendsGame(st.variant, 0).cfg, events: [] };
  fn(s);
  const evs = s.events;
  const { events: _e, ...rest } = s; void _e;
  st.game = { ...(rest as State), events: [] };
  append(st, evs);
  return s;
}

export async function startParty(roomId: string, userId: string, variant = "v3"): Promise<PartyView> {
  return tx(async (c) => {
    const { room, players } = await load(c, roomId, true);
    if (room.host_id !== userId) throw new PartyError(403, "Only the host can start the game.");
    if (room.status === "playing") throw new PartyError(409, "The game has already started.");
    const active = players.filter((p) => !p.left_at).sort((a, b) => a.seat - b.seat);
    if (active.length < 2) throw new PartyError(409, "You need 2 players.");
    const v = VARIANTS[variant] ? variant : "v3";
    const prev = room.state;
    // a rematch keeps the score if the same two are still here
    const order = active.map((p) => p.user_id);
    const same = !!prev && prev.order.length === order.length && prev.order.every((u, i) => u === order[i]);
    const games = same ? prev!.games + 1 : 1;
    const starter: 1 | 2 = games % 2 === 1 ? 1 : 2;
    const g = newFriendsGame(v, randomInt(2 ** 31), starter);
    const { events: _e, ...rest } = g; void _e;
    const st: Stored = { game: { ...(rest as State), events: [] }, log: same ? prev!.log : [], evTotal: same ? prev!.evTotal : 0, order, variant: v, games, wins: same ? prev!.wins : [0, 0] };
    await save(c, room, st, "playing");
    const after = await load(c, roomId);
    return view(after.room, after.players, userId);
  });
}

export type PartyAction = { action: "play"; cell: number } | { action: "nudge" };

/** A game just ended: count the win. */
function tally(st: Stored, wasPlaying: boolean) {
  if (wasPlaying && st.game.phase === "won" && st.game.winner) st.wins[st.game.winner - 1]++;
}

export async function actParty(roomId: string, userId: string, a: PartyAction): Promise<PartyView> {
  return tx(async (c) => {
    const { room, players } = await load(c, roomId, true);
    if (!isMember(players, userId)) throw new PartyError(403, "You are not in this room.");
    if (room.status !== "playing" || !room.state) throw new PartyError(409, "The game is not running.");
    const st = room.state;
    const me = st.order.indexOf(userId);
    const g = st.game;
    if (g.phase !== "play") throw new PartyError(409, "The game is over.");
    if (a.action === "nudge") {
      if (Date.now() - new Date(room.updated_at).getTime() < IDLE_MS) throw new PartyError(409, "Give them a little more time.");
      step(st, (s) => { const cell = bestMove(s, s.turn, 1); if (cell !== null) move(s, cell); });
    } else {
      if (g.turn !== me + 1) throw new PartyError(409, "It's not your turn.");
      step(st, (s) => {
        if (!legalMoves(s).includes(a.cell)) throw new PartyError(409, "You can't play there.");
        move(s, a.cell);
      });
    }
    tally(st, true);
    await save(c, room, st, st.game.phase === "play" ? "playing" : "ended");
    const after = await load(c, roomId);
    return view(after.room, after.players, userId);
  });
}

export async function leaveParty(roomId: string, userId: string): Promise<void> {
  await tx(async (c) => {
    const { room, players } = await load(c, roomId, true);
    const mePl = players.find((p) => p.user_id === userId);
    if (!mePl || mePl.left_at) return;
    if (room.status === "lobby") {
      await c.query(`DELETE FROM ttt_party_players WHERE room_id=$1 AND user_id=$2`, [roomId, userId]);
      const rest = players.filter((p) => p.user_id !== userId && !p.left_at).sort((a, b) => a.seat - b.seat);
      if (!rest.length) await c.query(`UPDATE ttt_party_rooms SET status='ended', version=version+1, updated_at=now() WHERE id=$1`, [roomId]);
      else await c.query(`UPDATE ttt_party_rooms SET host_id=$2, version=version+1, updated_at=now() WHERE id=$1`, [roomId, room.host_id === userId ? rest[0].user_id : room.host_id]);
      return;
    }
    await c.query(`UPDATE ttt_party_players SET left_at=now() WHERE room_id=$1 AND user_id=$2`, [roomId, userId]);
    if (room.status === "playing" && room.state) {
      const st = room.state, idx = st.order.indexOf(userId);
      if (idx >= 0) step(st, (s) => leavePlayer(s, idx + 1));
      tally(st, true);
      await save(c, room, st, st.game.phase === "play" ? "playing" : "ended");
    }
  });
}
