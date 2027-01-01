// -----------------------------------------------------------------------------
// Truth or Dare party rooms (2–8 friends, online, private) — same design as
// bluffPartyService.ts, with the Truth or Dare engine and prompt bank
// (truthdareParty/).
//
// - The host creates a room and gets a 6-letter code; friends join with the
//   code (or an invite link carrying it), up to 8. Rooms are friends-only:
//   there is no public list and no matching with strangers.
// - The host picks a pack (Fun / Friends / Family / Couples) and 10 / 15 / 20
//   spins and starts. Each spin: the bottle picks the friend picked least
//   (never the same one twice in a row); they choose TRUTH or DARE (15 s —
//   too slow = a truth); the server deals a prompt from the room's pack; they
//   do it on the call / in the room and tap Done (or chicken out, always
//   allowed, −20); everyone else votes 👍/👎 (15 s). Truth +100, dare +150.
//   The server runs the clock (every request first moves the game on by the
//   real time passed).
// - Couples (18+): every player still in the room must have a date of birth
//   on file showing 18 or over, checked at start — otherwise 409.
// - The view hides the seed, the prompt list used so far and others' votes
//   until the result (only "has voted").
// - After the last spin the top score wins; "play again" keeps `wins`.
// - Leaving: in the lobby you just leave (host passes on); during a game
//   you're out and the others carry on (alone = game over).
// - Written questions (Jan 2027): players can add their own truths and dares
//   to the room (truthdareParty/roomQuestions.ts); a choose then deals one of
//   them half the time while any are left. Deleted when the room closes.
// No coins or scores are paid for party games.
// -----------------------------------------------------------------------------
import { randomInt, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "../db/pool.js";
import { castVote, checkLeft, chicken, choose, done, newFriendsGame, tick, type Ev, type State } from "./truthdareParty/engine.js";
import { getBank, MODE_IDS } from "./truthdareParty/bank.js";
import type { Mode } from "./truthdareParty/modes.js";
import {
  CUSTOM_ID_BASE, addRoomQuestion, deleteOldRoomQuestions, deleteRoomQuestions, listRoomQuestions, removeRoomQuestion, reportRoomQuestion, unusedRoomPrompts,
  type RoomQuestion,
} from "./truthdareParty/roomQuestions.js";

export const PARTY_MAX = 8;
export const ROUND_CHOICES = [10, 15, 20];
export const ADULT_AGE = 18;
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
  theme: string;        // the pack (mode)
  rounds: number;
  games: number;
  wins: number[];
  at: number;
}
interface RoomRow { id: string; code: string; host_id: string; status: "lobby" | "playing" | "ended"; state: Stored | null; version: number; updated_at: Date }
interface PlayerRow { user_id: string; seat: number; name: string; left_at: Date | null }

type PublicPlayer = Omit<State["players"][number], "skill">;
export interface PartyView {
  roomId: string; code: string; hostId: string; status: RoomRow["status"]; version: number; updatedAt: string;
  players: { userId: string; name: string; seat: number; left: boolean }[];
  me: number;
  game: (Omit<State, "seed" | "events" | "cfg" | "players" | "order" | "ch" | "used"> & { players: PublicPlayer[]; theme: string; rounds: number; games: number; wins: number[]; promptWritten: boolean }) | null;
  events: Ev[]; evTotal: number;
}

const cleanName = (n: unknown) => String(n ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 24) || "Player";

function view(room: RoomRow, players: PlayerRow[], me: string): PartyView {
  const st = room.state;
  let game: PartyView["game"] = null;
  if (st) {
    const { seed: _s, events: _e, cfg: _c, players: gp, order: _o, ch: _ch, used: _u, votes, ...rest } = st.game; void _s; void _e; void _c; void _o; void _ch; void _u;
    const meIdx = st.order.indexOf(me), voting = st.game.phase === "vote";
    game = {
      ...rest,
      // while voting: you see your own vote; others only "has voted" (2)
      votes: voting ? votes.map((v, i) => (i === meIdx || v < 0 ? v : 2)) : votes,
      players: gp.map((p) => { const { skill: _k, ...pub } = p; void _k; return pub; }),
      theme: st.theme, rounds: st.rounds, games: st.games, wins: st.wins,
      // Jan 2027: the prompt on show was written by a player (it can be reported).
      promptWritten: !!st.game.prompt && st.game.prompt.id >= CUSTOM_ID_BASE,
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
  const r = await c.query(`SELECT id, code, host_id, status, state, version, updated_at FROM truthdare_party_rooms WHERE id=$1${lock ? " FOR UPDATE" : ""}`, [roomId]);
  const room = r.rows[0] as RoomRow | undefined;
  if (!room) throw new PartyError(404, "Room not found.");
  const p = await c.query(`SELECT user_id, seat, name, left_at FROM truthdare_party_players WHERE room_id=$1`, [roomId]);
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
    await c.query(`UPDATE truthdare_party_rooms SET status='ended', updated_at=now() WHERE host_id=$1 AND status='lobby'`, [userId]);
    await c.query(`DELETE FROM truthdare_party_questions q USING truthdare_party_rooms r WHERE q.room_id = r.id AND r.host_id = $1 AND r.status = 'ended'
                    AND NOT EXISTS (SELECT 1 FROM truthdare_party_players p WHERE p.room_id = r.id AND p.left_at IS NULL)`, [userId]);
    await deleteOldRoomQuestions(c);
    for (let attempt = 0; attempt < 5; attempt++) {
      const id = randomUUID(), code = newCode();
      const ins = await c.query(`INSERT INTO truthdare_party_rooms (id, code, host_id) VALUES ($1,$2,$3) ON CONFLICT (code) DO NOTHING RETURNING id`, [id, code, userId]);
      if (!ins.rowCount) continue;
      await c.query(`INSERT INTO truthdare_party_players (room_id, user_id, seat, name) VALUES ($1,$2,0,$3)`, [id, userId, cleanName(name)]);
      const { room, players } = await load(c, id);
      return view(room, players, userId);
    }
    throw new PartyError(500, "Could not create a room. Try again.");
  });
}

export async function joinParty(userId: string, code: string, name: string): Promise<PartyView> {
  const clean = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  return tx(async (c) => {
    const r = await c.query(`SELECT id FROM truthdare_party_rooms WHERE code=$1 AND status<>'ended' ORDER BY created_at DESC LIMIT 1`, [clean]);
    if (!r.rows[0]) throw new PartyError(404, "No room with that code.");
    const { room, players } = await load(c, r.rows[0].id, true);
    if (isMember(players, userId)) return view(room, players, userId);
    if (room.status !== "lobby") throw new PartyError(409, "That game has already started.");
    const active = players.filter((p) => !p.left_at);
    if (active.length >= PARTY_MAX) throw new PartyError(409, `That room is full (${PARTY_MAX} players).`);
    const used = new Set(players.map((p) => p.seat));
    let seat = 0; while (used.has(seat)) seat++;
    await c.query(`INSERT INTO truthdare_party_players (room_id, user_id, seat, name) VALUES ($1,$2,$3,$4)`, [room.id, userId, seat, cleanName(name)]);
    await c.query(`UPDATE truthdare_party_rooms SET version=version+1, updated_at=now() WHERE id=$1`, [room.id]);
    const after = await load(c, room.id);
    return view(after.room, after.players, userId);
  });
}

function append(st: Stored, evs: Ev[]) {
  st.log.push(...evs); st.evTotal += evs.length;
  if (st.log.length > LOG_KEEP) st.log = st.log.slice(-LOG_KEEP);
}
async function save(c: PoolClient, room: RoomRow, st: Stored, status?: RoomRow["status"]) {
  await c.query(`UPDATE truthdare_party_rooms SET state=$2, status=$3, version=version+1, updated_at=now() WHERE id=$1`, [room.id, JSON.stringify(st), status ?? room.status]);
}
function step(st: Stored, fn: (s: State) => void) {
  const s: State = { ...st.game, events: [] };
  fn(s);
  const evs = s.events;
  st.game = { ...s, events: [] };
  append(st, evs);
  return s;
}
const ACTIVE = new Set(["spin", "choose", "do", "vote", "result"]);
const running = (st: Stored) => ACTIVE.has(st.game.phase);
function catchUp(st: Stored, now = Date.now()): boolean {
  if (!running(st)) { st.at = now; return false; }
  let dt = Math.min(600, Math.max(0, (now - st.at) / 1000));
  st.at = now;
  if (dt <= 0) return false;
  const before = st.evTotal, phase = st.game.phase, t = st.game.t;
  const bank = getBank();
  step(st, (s) => { while (dt > 0 && ACTIVE.has(s.phase)) { const d = Math.min(0.25, dt); tick(s, d, bank); dt -= d; } });
  return st.evTotal !== before || st.game.phase !== phase || st.game.t !== t;
}

export async function getParty(roomId: string, userId: string): Promise<PartyView> {
  const peek = await load(pool, roomId);
  if (!isMember(peek.players, userId)) throw new PartyError(403, "You are not in this room.");
  if (peek.room.status !== "playing" || !peek.room.state || !running(peek.room.state)) return view(peek.room, peek.players, userId);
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

/** Couples pack: every player must have a date of birth on file showing 18+. */
async function checkAdults(c: PoolClient, userIds: string[]) {
  const r = await c.query<{ user_id: string; age: number | null }>(
    `SELECT user_id, CASE WHEN date_of_birth IS NULL THEN NULL ELSE EXTRACT(YEAR FROM age(current_date, date_of_birth))::int END AS age
     FROM users WHERE user_id = ANY($1::text[])`, [userIds]);
  const ages = new Map(r.rows.map((x) => [x.user_id, x.age]));
  const ok = userIds.every((u) => { const a = ages.get(u); return a !== null && a !== undefined && a >= ADULT_AGE; });
  if (!ok) throw new PartyError(409, "The Couples pack is 18+ only. Everyone in the room needs their date of birth added in their profile (and must be 18 or over).");
}

/** Is this account 18+ (a date of birth on file showing 18 or over)? Decides whether the Couples pack is offered at all. */
export async function isAdult(userId: string): Promise<boolean> {
  const r = await pool.query<{ age: number | null }>(
    `SELECT CASE WHEN date_of_birth IS NULL THEN NULL ELSE EXTRACT(YEAR FROM age(current_date, date_of_birth))::int END AS age FROM users WHERE user_id = $1`, [userId]);
  const a = r.rows[0]?.age;
  return a !== null && a !== undefined && a >= ADULT_AGE;
}

export async function startParty(roomId: string, userId: string, theme = "fun", rounds = 10): Promise<PartyView> {
  return tx(async (c) => {
    const { room, players } = await load(c, roomId, true);
    if (room.host_id !== userId) throw new PartyError(403, "Only the host can start the game.");
    if (room.status === "playing" && room.state && running(room.state)) throw new PartyError(409, "The game has already started.");
    const active = players.filter((p) => !p.left_at).sort((a, b) => a.seat - b.seat);
    if (active.length < 2) throw new PartyError(409, "You need at least 2 players.");
    const mode = ((MODE_IDS as string[]).includes(theme) ? theme : "fun") as Mode;
    const n = ROUND_CHOICES.includes(rounds) ? rounds : 10;
    const order = active.map((p) => p.user_id);
    if (mode === "couples") await checkAdults(c, order);
    const prev = room.state;
    const same = !!prev && prev.order.length === order.length && prev.order.every((u, i) => u === order[i]);
    const g = newFriendsGame(active.map((p) => p.name), randomInt(2 ** 31), n, mode);
    const { events: evs, ...rest } = g;
    const st: Stored = {
      game: { ...(rest as State), events: [] }, log: same ? prev!.log : [], evTotal: same ? prev!.evTotal : 0, order, theme: mode, rounds: n,
      games: same ? prev!.games + 1 : 1, wins: same ? prev!.wins : order.map(() => 0), at: Date.now(),
    };
    append(st, evs);
    await save(c, room, st, "playing");
    const after = await load(c, roomId);
    return view(after.room, after.players, userId);
  });
}

function tally(st: Stored, wasRunning: boolean) {
  if (!wasRunning || st.game.phase !== "over") return;
  const live = st.game.players.filter((p) => !p.left);
  if (!live.length) return;
  const top = Math.max(...live.map((p) => p.score));
  st.game.players.forEach((p, i) => { if (!p.left && p.score === top) st.wins[i] = (st.wins[i] ?? 0) + 1; });
}

export type PartyAction =
  | { action: "choose"; kind: "T" | "D"; turn: number }
  | { action: "done"; turn: number }
  | { action: "chicken"; turn: number }
  | { action: "vote"; yes: boolean; turn: number };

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
    if (st.game.turn !== a.turn) throw new PartyError(409, "Too late — that turn is over.");
    let ok = false;
    let bank = getBank();
    // Jan 2027: while the room has written questions left, half the choices deal one of them.
    if (a.action === "choose" && st.game.phase === "choose") {
      const written = await unusedRoomPrompts(c, roomId, a.kind, st.theme as Mode, st.game.used);
      if (written.length > 0 && randomInt(2) === 0) bank = written;
    }
    step(st, (s) => {
      if (a.action === "choose") ok = choose(s, me, a.kind, bank);
      else if (a.action === "done") ok = done(s, me);
      else if (a.action === "chicken") ok = chicken(s, me);
      else ok = castVote(s, me, a.yes);
    });
    if (!ok) throw new PartyError(409, a.action === "vote" ? "You can't vote now." : "It's not your turn for that.");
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
      await c.query(`DELETE FROM truthdare_party_players WHERE room_id=$1 AND user_id=$2`, [roomId, userId]);
      if (!rest.length) {
        await c.query(`UPDATE truthdare_party_rooms SET status='ended', version=version+1, updated_at=now() WHERE id=$1`, [roomId]);
        await deleteRoomQuestions(c, roomId); // Jan 2027: the room closed
      } else await c.query(`UPDATE truthdare_party_rooms SET host_id=$2, version=version+1, updated_at=now() WHERE id=$1`, [roomId, room.host_id === userId ? rest[0].user_id : room.host_id]);
      return;
    }
    await c.query(`UPDATE truthdare_party_players SET left_at=now() WHERE room_id=$1 AND user_id=$2`, [roomId, userId]);
    if (room.host_id === userId && rest.length) await c.query(`UPDATE truthdare_party_rooms SET host_id=$2 WHERE id=$1`, [roomId, rest[0].user_id]);
    const st = room.state, idx = st.order.indexOf(userId);
    const wasRunning = running(st);
    catchUp(st);
    if (idx >= 0 && running(st)) step(st, (s) => { s.players[idx].left = true; checkLeft(s); });
    tally(st, wasRunning);
    await save(c, room, st, running(st) ? "playing" : "ended");
    if (!rest.length) await deleteRoomQuestions(c, roomId); // Jan 2027: everyone has left
  });
}

// ---- Jan 2027: questions the players write themselves -------------------------

async function memberOf(c: Pick<PoolClient, "query">, roomId: string, userId: string): Promise<void> {
  const { players } = await load(c, roomId);
  if (!players.some((p) => p.user_id === userId && !p.left_at)) throw new PartyError(403, "You are not in this room.");
}

export async function getRoomQuestions(roomId: string, userId: string): Promise<{ mine: RoomQuestion[]; total: number }> {
  await memberOf(pool, roomId, userId);
  return listRoomQuestions(pool, roomId, userId);
}

export async function addRoomQuestionFor(roomId: string, userId: string, kind: "T" | "D", text: string): Promise<{ mine: RoomQuestion[]; total: number }> {
  await memberOf(pool, roomId, userId);
  const out = await addRoomQuestion(pool, roomId, userId, kind, text);
  if (!out.ok) throw new PartyError(400, out.reason);
  return listRoomQuestions(pool, roomId, userId);
}

export async function removeRoomQuestionFor(roomId: string, userId: string, questionId: number): Promise<{ mine: RoomQuestion[]; total: number }> {
  await memberOf(pool, roomId, userId);
  if (!(await removeRoomQuestion(pool, roomId, userId, questionId))) throw new PartyError(404, "Question not found.");
  return listRoomQuestions(pool, roomId, userId);
}

/** Report a written question that came up: it and its writer's other questions in the room are removed. */
export async function reportRoomPrompt(roomId: string, userId: string, promptId: number): Promise<{ authorUserId: string }> {
  await memberOf(pool, roomId, userId);
  const author = await reportRoomQuestion(pool, roomId, promptId);
  if (!author) throw new PartyError(404, "That question can't be reported (it may already be gone).");
  return { authorUserId: author };
}
