// -----------------------------------------------------------------------------
// Emoji Guess party rooms (2–8 friends, online, private) — same design as
// quizPartyService.ts, with the Emoji Guess engine and puzzle bank (emojiParty/).
//
// - The host creates a room and gets a 6-letter code; friends join with the
//   code (or an invite link carrying it), up to 8.
// - The host picks a theme and 5 / 8 / 12 puzzles and starts. Everyone gets
//   the same emoji clue and the same letter tiles; the server runs the clock
//   (every request first moves the game on by the real time that passed).
// - Each phone spells with its own tiles and sends the finished word; the
//   server checks it. First solver gets +50; the puzzle closes when everyone
//   has solved it or time runs out. The answer stays hidden until then, and
//   the hint line only appears halfway through the timer.
// - After the last puzzle the top score wins; the host can start the next
//   game ("play again"): `wins` per seat are kept if the same people stay.
// - Leaving: in the lobby you just leave (host passes on); during a game
//   you're out and the others carry on (alone = game over).
// No coins or scores are paid for party games.
// -----------------------------------------------------------------------------
import { randomInt, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "../db/pool.js";
import { newFriendsGame, submit, THEMES, tick, type Ev, type State } from "./emojiParty/engine.js";
import { getBank } from "./emojiParty/bank.js";

export const PARTY_MAX = 8;
export const ROUND_CHOICES = [5, 8, 12];
const LOG_KEEP = 120;
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export class PartyError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

interface Stored {
  game: State;          // events stripped (kept in log)
  log: Ev[];
  evTotal: number;
  order: string[];      // userId per player index
  theme: string;
  rounds: number;
  games: number;        // games started in this room
  wins: number[];       // games won per seat
  at: number;           // ms timestamp the game clock was last moved on
}
interface RoomRow { id: string; code: string; host_id: string; status: "lobby" | "playing" | "ended"; state: Stored | null; version: number; updated_at: Date }
interface PlayerRow { user_id: string; seat: number; name: string; left_at: Date | null }

type PublicPlayer = Omit<State["players"][number], "planOk" | "planAt">;
export interface PartyView {
  roomId: string; code: string; hostId: string; status: RoomRow["status"]; version: number; updatedAt: string;
  players: { userId: string; name: string; seat: number; left: boolean }[];
  /** your player index in the game (-1 = not playing) */
  me: number;
  game: (Omit<State, "seed" | "events" | "cfg" | "players" | "order" | "slots" | "fixed" | "gone"> & { players: PublicPlayer[]; theme: string; rounds: number; games: number; wins: number[] }) | null;
  events: Ev[]; evTotal: number;
}

const cleanName = (n: unknown) => String(n ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 24) || "Player";

function view(room: RoomRow, players: PlayerRow[], me: string): PartyView {
  const st = room.state;
  let game: PartyView["game"] = null;
  if (st) {
    const { seed: _s, events: _e, cfg: _c, players: gp, ps, order: _o, slots: _sl, fixed: _f, gone: _g, ...rest } = st.game; void _s; void _e; void _c; void _o; void _sl; void _f; void _g;
    const open = st.game.phase === "ask";
    const hintOk = !open || st.game.t >= st.game.limit / 2;
    game = {
      ...rest,
      // only the puzzles so far; the open one without its answer (and its hint until halfway)
      ps: ps.slice(0, st.game.pi + 1).map((p, i) => (i === st.game.pi && open ? { ...p, a: p.a.replace(/[A-Z0-9]/g, "?"), h: hintOk ? p.h : "" } : p)),
      players: gp.map((p) => { const { planOk: _p, planAt: _a, ...pub } = p; void _p; void _a; return pub; }),
      theme: st.theme, rounds: st.rounds, games: st.games, wins: st.wins,
    };
  }
  return {
    roomId: room.id, code: room.code, hostId: room.host_id, status: room.status, version: room.version, updatedAt: new Date(room.updated_at).toISOString(),
    players: players.sort((a, b) => a.seat - b.seat).map((p) => ({ userId: p.user_id, name: p.name, seat: p.seat, left: !!p.left_at })),
    me: st ? st.order.indexOf(me) : -1,
    game, events: st ? st.log : [], evTotal: st ? st.evTotal : 0,
  };
}

async function load(c: Pick<PoolClient, "query">, roomId: string, lock = false) {
  const r = await c.query(`SELECT id, code, host_id, status, state, version, updated_at FROM emoji_party_rooms WHERE id=$1${lock ? " FOR UPDATE" : ""}`, [roomId]);
  const room = r.rows[0] as RoomRow | undefined;
  if (!room) throw new PartyError(404, "Room not found.");
  const p = await c.query(`SELECT user_id, seat, name, left_at FROM emoji_party_players WHERE room_id=$1`, [roomId]);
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
    await c.query(`UPDATE emoji_party_rooms SET status='ended', updated_at=now() WHERE host_id=$1 AND status='lobby'`, [userId]);
    for (let attempt = 0; attempt < 5; attempt++) {
      const id = randomUUID(), code = newCode();
      const ins = await c.query(`INSERT INTO emoji_party_rooms (id, code, host_id) VALUES ($1,$2,$3) ON CONFLICT (code) DO NOTHING RETURNING id`, [id, code, userId]);
      if (!ins.rowCount) continue;
      await c.query(`INSERT INTO emoji_party_players (room_id, user_id, seat, name) VALUES ($1,$2,0,$3)`, [id, userId, cleanName(name)]);
      const { room, players } = await load(c, id);
      return view(room, players, userId);
    }
    throw new PartyError(500, "Could not create a room. Try again.");
  });
}

export async function joinParty(userId: string, code: string, name: string): Promise<PartyView> {
  const clean = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  return tx(async (c) => {
    const r = await c.query(`SELECT id FROM emoji_party_rooms WHERE code=$1 AND status<>'ended' ORDER BY created_at DESC LIMIT 1`, [clean]);
    if (!r.rows[0]) throw new PartyError(404, "No room with that code.");
    const { room, players } = await load(c, r.rows[0].id, true);
    if (isMember(players, userId)) return view(room, players, userId);
    if (room.status !== "lobby") throw new PartyError(409, "That game has already started.");
    const active = players.filter((p) => !p.left_at);
    if (active.length >= PARTY_MAX) throw new PartyError(409, `That room is full (${PARTY_MAX} players).`);
    const used = new Set(players.map((p) => p.seat));
    let seat = 0; while (used.has(seat)) seat++;
    await c.query(`INSERT INTO emoji_party_players (room_id, user_id, seat, name) VALUES ($1,$2,$3,$4)`, [room.id, userId, seat, cleanName(name)]);
    await c.query(`UPDATE emoji_party_rooms SET version=version+1, updated_at=now() WHERE id=$1`, [room.id]);
    const after = await load(c, room.id);
    return view(after.room, after.players, userId);
  });
}

function append(st: Stored, evs: Ev[]) {
  st.log.push(...evs); st.evTotal += evs.length;
  if (st.log.length > LOG_KEEP) st.log = st.log.slice(-LOG_KEEP);
}
async function save(c: PoolClient, room: RoomRow, st: Stored, status?: RoomRow["status"]) {
  await c.query(`UPDATE emoji_party_rooms SET state=$2, status=$3, version=version+1, updated_at=now() WHERE id=$1`, [room.id, JSON.stringify(st), status ?? room.status]);
}
const cfgOf = (st: Stored) => newFriendsGame(["x"], 1, [], st.rounds, st.theme).cfg;
/** run an engine step, capturing the events it produced */
function step(st: Stored, fn: (s: State) => void) {
  const s: State = { ...st.game, cfg: cfgOf(st), events: [] };
  fn(s);
  const evs = s.events;
  const { events: _e, ...rest } = s; void _e;
  st.game = { ...(rest as State), events: [] };
  append(st, evs);
  return s;
}
const running = (st: Stored) => st.game.phase === "ask" || st.game.phase === "reveal";
/** Move the game clock on by the real time that passed (in small steps). */
function catchUp(st: Stored, now = Date.now()): boolean {
  if (!running(st)) { st.at = now; return false; }
  let dt = Math.min(600, Math.max(0, (now - st.at) / 1000));
  st.at = now;
  if (dt <= 0) return false;
  const before = st.evTotal, phase = st.game.phase, t = st.game.t, rt = st.game.rt;
  step(st, (s) => { while (dt > 0 && (s.phase === "ask" || s.phase === "reveal")) { const d = Math.min(0.25, dt); tick(s, d); dt -= d; } });
  return st.evTotal !== before || st.game.phase !== phase || st.game.t !== t || st.game.rt !== rt;
}

export async function getParty(roomId: string, userId: string): Promise<PartyView> {
  const peek = await load(pool, roomId);
  if (!isMember(peek.players, userId)) throw new PartyError(403, "You are not in this room.");
  if (peek.room.status !== "playing" || !peek.room.state || !running(peek.room.state)) return view(peek.room, peek.players, userId);
  // a game is running: move its clock on and save, under the row lock
  return tx(async (c) => {
    const { room, players } = await load(c, roomId, true);
    const st = room.state;
    if (room.status === "playing" && st) {
      const was = running(st);
      if (catchUp(st)) { tally(st, was); await save(c, room, st, running(st) ? "playing" : "ended"); }
    }
    const after = await load(c, roomId);
    return view(after.room, after.players, userId);
  });
}

export async function startParty(roomId: string, userId: string, theme = "mixed", rounds = 8): Promise<PartyView> {
  return tx(async (c) => {
    const { room, players } = await load(c, roomId, true);
    if (room.host_id !== userId) throw new PartyError(403, "Only the host can start the game.");
    if (room.status === "playing" && room.state && running(room.state)) throw new PartyError(409, "The game has already started.");
    const active = players.filter((p) => !p.left_at).sort((a, b) => a.seat - b.seat);
    if (active.length < 2) throw new PartyError(409, "You need at least 2 players.");
    const th = THEMES.some((x) => x.id === theme) ? theme : "mixed";
    const n = ROUND_CHOICES.includes(rounds) ? rounds : 8;
    const prev = room.state;
    const order = active.map((p) => p.user_id);
    const same = !!prev && prev.order.length === order.length && prev.order.every((u, i) => u === order[i]);
    const g = newFriendsGame(active.map((p) => p.name), randomInt(2 ** 31), getBank(), n, th);
    const { events: evs, ...rest } = g;
    const st: Stored = {
      game: { ...(rest as State), events: [] }, log: same ? prev!.log : [], evTotal: same ? prev!.evTotal : 0, order, theme: th, rounds: n,
      games: same ? prev!.games + 1 : 1, wins: same ? prev!.wins : order.map(() => 0), at: Date.now(),
    };
    append(st, evs);
    await save(c, room, st, "playing");
    const after = await load(c, roomId);
    return view(after.room, after.players, userId);
  });
}

/** A game just ended: count the wins (ties: everyone on top scores a win). */
function tally(st: Stored, wasRunning: boolean) {
  if (!wasRunning || st.game.phase !== "over") return;
  const top = Math.max(...st.game.players.filter((p) => !p.left).map((p) => p.score));
  st.game.players.forEach((p, i) => { if (!p.left && p.score === top) st.wins[i] = (st.wins[i] ?? 0) + 1; });
}

export type PartyAction = { action: "guess"; word: string; q: number };

export async function actParty(roomId: string, userId: string, a: PartyAction): Promise<PartyView> {
  return tx(async (c) => {
    const { room, players } = await load(c, roomId, true);
    if (!isMember(players, userId)) throw new PartyError(403, "You are not in this room.");
    if (room.status !== "playing" || !room.state) throw new PartyError(409, "The game is not running.");
    const st = room.state;
    const me = st.order.indexOf(userId);
    if (me < 0) throw new PartyError(403, "You are not playing in this game.");
    const wasRunning = running(st);
    catchUp(st);
    if (st.game.phase !== "ask" || st.game.pi !== a.q) throw new PartyError(409, "Too late — that puzzle is closed.");
    if (st.game.t < 0) throw new PartyError(409, "Wait — the puzzle is just starting.");
    if (st.game.players[me]?.at >= 0) throw new PartyError(409, "You already solved this one.");
    let ok = true;
    step(st, (s) => { ok = submit(s, me, a.word); });
    if (!ok) {
      // a wrong word: save the clock move, then tell the phone
      await save(c, room, st, running(st) ? "playing" : "ended");
      throw new PartyError(422, "Not quite — try again.");
    }
    tally(st, wasRunning);
    await save(c, room, st, running(st) ? "playing" : "ended");
    const after = await load(c, roomId);
    return view(after.room, after.players, userId);
  });
}

export async function leaveParty(roomId: string, userId: string): Promise<void> {
  await tx(async (c) => {
    const { room, players } = await load(c, roomId, true);
    const mePl = players.find((p) => p.user_id === userId);
    if (!mePl || mePl.left_at) return;
    const rest = players.filter((p) => p.user_id !== userId && !p.left_at).sort((a, b) => a.seat - b.seat);
    if (room.status === "lobby" || !room.state) {
      await c.query(`DELETE FROM emoji_party_players WHERE room_id=$1 AND user_id=$2`, [roomId, userId]);
      if (!rest.length) await c.query(`UPDATE emoji_party_rooms SET status='ended', version=version+1, updated_at=now() WHERE id=$1`, [roomId]);
      else await c.query(`UPDATE emoji_party_rooms SET host_id=$2, version=version+1, updated_at=now() WHERE id=$1`, [roomId, room.host_id === userId ? rest[0].user_id : room.host_id]);
      return;
    }
    await c.query(`UPDATE emoji_party_players SET left_at=now() WHERE room_id=$1 AND user_id=$2`, [roomId, userId]);
    if (room.host_id === userId && rest.length) await c.query(`UPDATE emoji_party_rooms SET host_id=$2 WHERE id=$1`, [roomId, rest[0].user_id]);
    const st = room.state, idx = st.order.indexOf(userId);
    const wasRunning = running(st);
    catchUp(st);
    if (idx >= 0 && running(st)) {
      step(st, (s) => {
        s.players[idx].left = true;
        const live = s.players.filter((p) => !p.left);
        if (live.length < 2) {
          s.phase = "over";
          const top = Math.max(...live.map((p) => p.score), 0);
          s.events.push({ k: "over", winners: s.players.map((p, i) => (!p.left && p.score === top ? i : -1)).filter((i) => i >= 0) });
        } else if (s.phase === "ask" && s.t >= 0 && live.every((p) => p.at >= 0)) {
          // everyone still here has solved it: reveal now (the engine does it on the next tick)
          s.limit = Math.min(s.limit, s.t);
          tick(s, 0);
        }
      });
    }
    tally(st, wasRunning);
    await save(c, room, st, running(st) ? "playing" : "ended");
  });
}
