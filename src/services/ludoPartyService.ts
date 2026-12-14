// -----------------------------------------------------------------------------
// Ludo party rooms (2–4 friends, online, private) — same design as
// snlPartyService.ts (Snakes & Ladders), with the Ludo engine.
//
// - The host creates a room and gets a 6-letter code; friends join with the
//   code (or an invite link carrying it) while the room is in the lobby.
// - The host starts the game with 4 tokens each (classic) or 2 (quick game).
//   The server picks a SECRET dice seed (node:crypto). Players only send
//   "roll" or "move token i"; the server checks it's their turn and runs it.
//   A roll that leaves no real choice (one token, or all movable tokens
//   stand together) moves by itself. The seed is never sent.
// - Every change bumps `version`; the phones poll GET /party/ludo/... and
//   animate the new events (`log`, last 80, numbered by `evTotal`).
// - If the player whose turn it is goes quiet for 40 s, anyone in the room
//   can "nudge": the server plays that turn for them (best move).
// - Leaving: in the lobby you just leave (host passes on; an empty room
//   ends); during a game your tokens leave the board, the last one left wins.
// No coins or scores are paid for party games.
// -----------------------------------------------------------------------------
import { randomInt, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "../db/pool.js";
import { bestMove, leavePlayer, legalMoves, move, newFriendsGame, onlyChoice, roll, type Ev, type State } from "./ludoParty/engine.js";

export const PARTY_MAX = 4;
const LOG_KEEP = 80;
const FRIENDS_LEVEL = 1; // classic board: no ⚡, no blockades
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
  tokens: number;
}
interface RoomRow { id: string; code: string; host_id: string; status: "lobby" | "playing" | "ended"; state: Stored | null; version: number; updated_at: Date }
interface PlayerRow { user_id: string; seat: number; name: string; left_at: Date | null }

export interface PartyView {
  roomId: string; code: string; hostId: string; status: RoomRow["status"]; version: number; updatedAt: string;
  players: { userId: string; name: string; seat: number; left: boolean }[];
  /** your player index in the game (-1 = not playing) */
  me: number;
  game: (Omit<State, "seed" | "events" | "cfg"> & { tokens: number }) | null;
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
    game = { ...rest, tokens: st.tokens };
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
  const r = await c.query(`SELECT id, code, host_id, status, state, version, updated_at FROM ludo_party_rooms WHERE id=$1${lock ? " FOR UPDATE" : ""}`, [roomId]);
  const room = r.rows[0] as RoomRow | undefined;
  if (!room) throw new PartyError(404, "Room not found.");
  const p = await c.query(`SELECT user_id, seat, name, left_at FROM ludo_party_players WHERE room_id=$1`, [roomId]);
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
    await c.query(`UPDATE ludo_party_rooms SET status='ended', updated_at=now() WHERE host_id=$1 AND status='lobby'`, [userId]);
    for (let attempt = 0; attempt < 5; attempt++) {
      const id = randomUUID(), code = newCode();
      const ins = await c.query(`INSERT INTO ludo_party_rooms (id, code, host_id) VALUES ($1,$2,$3) ON CONFLICT (code) DO NOTHING RETURNING id`, [id, code, userId]);
      if (!ins.rowCount) continue;
      await c.query(`INSERT INTO ludo_party_players (room_id, user_id, seat, name) VALUES ($1,$2,0,$3)`, [id, userId, cleanName(name)]);
      const { room, players } = await load(c, id);
      return view(room, players, userId);
    }
    throw new PartyError(500, "Could not create a room. Try again.");
  });
}

export async function joinParty(userId: string, code: string, name: string): Promise<PartyView> {
  const clean = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  return tx(async (c) => {
    const r = await c.query(`SELECT id FROM ludo_party_rooms WHERE code=$1 AND status<>'ended' ORDER BY created_at DESC LIMIT 1`, [clean]);
    if (!r.rows[0]) throw new PartyError(404, "No room with that code.");
    const { room, players } = await load(c, r.rows[0].id, true);
    if (isMember(players, userId)) return view(room, players, userId);
    if (room.status !== "lobby") throw new PartyError(409, "That game has already started.");
    const active = players.filter((p) => !p.left_at);
    if (active.length >= PARTY_MAX) throw new PartyError(409, "That room is full (4 players).");
    const used = new Set(players.map((p) => p.seat));
    let seat = 0; while (used.has(seat)) seat++;
    await c.query(`INSERT INTO ludo_party_players (room_id, user_id, seat, name) VALUES ($1,$2,$3,$4)`, [room.id, userId, seat, cleanName(name)]);
    await c.query(`UPDATE ludo_party_rooms SET version=version+1, updated_at=now() WHERE id=$1`, [room.id]);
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
  await c.query(`UPDATE ludo_party_rooms SET state=$2, status=$3, version=version+1, updated_at=now() WHERE id=$1`, [room.id, JSON.stringify(st), status ?? room.status]);
}
/** A roll that leaves no real choice moves by itself. */
function autoMove(s: State) {
  if (s.phase !== "choose") return;
  const only = onlyChoice(s, s.cur);
  if (only !== null) move(s, only);
}
/** run an engine step, capturing the events it produced */
function step(st: Stored, fn: (s: State) => void) {
  const s: State = { ...st.game, cfg: newFriendsGame(FRIENDS_LEVEL, st.order.length, 0, st.tokens).cfg, events: [] };
  fn(s);
  const evs = s.events;
  const { events: _e, ...rest } = s; void _e;
  st.game = { ...(rest as State), events: [] };
  append(st, evs);
  return s;
}

export async function startParty(roomId: string, userId: string, tokens = 4): Promise<PartyView> {
  return tx(async (c) => {
    const { room, players } = await load(c, roomId, true);
    if (room.host_id !== userId) throw new PartyError(403, "Only the host can start the game.");
    if (room.status !== "lobby") throw new PartyError(409, "The game has already started.");
    const active = players.filter((p) => !p.left_at).sort((a, b) => a.seat - b.seat);
    if (active.length < 2) throw new PartyError(409, "You need at least 2 players.");
    const n = tokens === 2 ? 2 : 4;
    const g = newFriendsGame(FRIENDS_LEVEL, active.length, randomInt(2 ** 31), n);
    const { events: _e, ...rest } = g; void _e;
    const st: Stored = { game: { ...(rest as State), events: [] }, log: [], evTotal: 0, order: active.map((p) => p.user_id), tokens: n };
    await save(c, room, st, "playing");
    const after = await load(c, roomId);
    return view(after.room, after.players, userId);
  });
}

export type PartyAction = { action: "roll" } | { action: "move"; token: number } | { action: "nudge" };

export async function actParty(roomId: string, userId: string, a: PartyAction): Promise<PartyView> {
  return tx(async (c) => {
    const { room, players } = await load(c, roomId, true);
    if (!isMember(players, userId)) throw new PartyError(403, "You are not in this room.");
    if (room.status !== "playing" || !room.state) throw new PartyError(409, "The game is not running.");
    const st = room.state;
    const me = st.order.indexOf(userId);
    const g = st.game;
    if (a.action === "nudge") {
      if (Date.now() - new Date(room.updated_at).getTime() < IDLE_MS) throw new PartyError(409, "Give them a little more time.");
      step(st, (s) => {
        if (s.phase === "roll") roll(s);
        if ((s.phase as State["phase"]) === "choose") move(s, bestMove(s, s.cur, 1)!);
      });
    } else {
      if (g.cur !== me) throw new PartyError(409, "It's not your turn.");
      if (a.action === "roll") {
        if (g.phase !== "roll") throw new PartyError(409, "Move a token first.");
        step(st, (s) => { roll(s); autoMove(s); });
      } else {
        if (g.phase !== "choose") throw new PartyError(409, "Roll first.");
        step(st, (s) => {
          if (!legalMoves(s, s.cur, s.dice).includes(a.token)) throw new PartyError(409, "That token can't move.");
          move(s, a.token);
          autoMove(s);
        });
      }
    }
    await save(c, room, st, st.game.phase === "won" ? "ended" : "playing");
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
      await c.query(`DELETE FROM ludo_party_players WHERE room_id=$1 AND user_id=$2`, [roomId, userId]);
      const rest = players.filter((p) => p.user_id !== userId && !p.left_at).sort((a, b) => a.seat - b.seat);
      if (!rest.length) await c.query(`UPDATE ludo_party_rooms SET status='ended', version=version+1, updated_at=now() WHERE id=$1`, [roomId]);
      else await c.query(`UPDATE ludo_party_rooms SET host_id=$2, version=version+1, updated_at=now() WHERE id=$1`, [roomId, room.host_id === userId ? rest[0].user_id : room.host_id]);
      return;
    }
    await c.query(`UPDATE ludo_party_players SET left_at=now() WHERE room_id=$1 AND user_id=$2`, [roomId, userId]);
    if (room.status === "playing" && room.state) {
      const st = room.state, idx = st.order.indexOf(userId);
      if (idx >= 0) step(st, (s) => leavePlayer(s, idx));
      await save(c, room, st, st.game.phase === "won" ? "ended" : "playing");
    }
  });
}
