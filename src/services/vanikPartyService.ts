// -----------------------------------------------------------------------------
// Vanik with friends: 2 to 4 people play one trading game inside a chat.
//
// - The host makes a room and gets a 6-letter code; friends join with the
//   code (or the invite card in a chat, which carries it). Empty seats can be
//   bots.
// - The server runs the game with the same rules as the app
//   (vanikParty/engine, copied from the app). The season cards come from a
//   SECRET seed (node:crypto) that is never sent to the phones. A phone only
//   sends "my action"; the server checks it is that player's turn and that
//   the move is allowed.
// - Turn by turn: each player plays when it suits them. When someone hasn't
//   moved within the room's time (24 hours by default, or 12 or 1; 60 seconds
//   in the quick live mode), a fair bot plays that turn for them. After 3
//   missed turns in a row the bot keeps the seat.
// - Each player is told when it is their turn (a notification), except in the
//   live mode, where everyone is watching.
// - No coins are paid for games with friends, so it can never look like
//   betting. Instead a friends rating (like a chess rating) moves after each
//   game.
// -----------------------------------------------------------------------------
import { randomInt, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "../db/pool.js";
import { createNotification } from "./notificationsService.js";
import { getProgress } from "./gameLevelsService.js";
import { act, isLegal, newGame, pratishtha, type Action, type BotStyle, type ScenarioDef, type State } from "./vanikParty/engine/sim.js";
import { chooseAction, playBots, STAND_IN } from "./vanikParty/engine/bot.js";
import { ageOfMap, makeMap } from "./vanikParty/engine/maps.js";
import { regionsBuilt } from "./vanikParty/engine/regions.js";
import { rng } from "./vanikParty/engine/rng.js";

export const PARTY_MAX = 4;
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const LIVE_TURN_MS = 60_000;
export const MISSES_TO_BOT = 3;
const TURNS = 10;
const START_MONEY = 110;
const RIVAL_NAMES: Record<BotStyle, string> = { careful: "rivalMadhav", builder: "rivalRatna", baron: "rivalKesav", guild: "rivalSarala" };
const STYLES: BotStyle[] = ["careful", "builder", "baron", "guild"];

export class PartyError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export type Mode = "turns" | "live";
interface Stored {
  game: State;
  /** user id for each human seat, in seat order */
  order: string[];
  /** missed turns in a row, per human seat */
  missed: number[];
  mode: Mode;
  /** how long a player has for a turn before a bot plays it */
  turnMs: number;
  /** when the player whose turn it is got the turn */
  turnSince: number;
  rated?: boolean;
}
interface RoomRow { id: string; code: string; host_id: string; status: "lobby" | "playing" | "ended"; state: Stored | null; version: number; updated_at: Date; region: number; map_no: number }
interface PlayerRow { user_id: string; seat: number; name: string; left_at: Date | null }

export interface PartyView {
  roomId: string; code: string; hostId: string; status: RoomRow["status"]; version: number; updatedAt: string;
  region: number; mapNo: number;
  players: { userId: string; name: string; seat: number; left: boolean }[];
  /** your seat in the game (-1 = not playing) */
  me: number;
  mode: Mode | null;
  turnMs: number | null;
  /** when the current turn's time runs out (ISO), for the timer */
  turnEndsAt: string | null;
  /** seats a bot has taken over for good */
  botSeats: number[];
  game: State | null;
}

const cleanName = (n: unknown) => String(n ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 24) || "Player";

/** The game as the phones see it: the seed and the season cards to come stay on the server. */
function publicGame(g: State): State {
  const { seed: _s, cards: _c, ...def } = g.def; void _s; void _c;
  return { ...g, def: { ...def, seed: 0 } as ScenarioDef };
}

function view(room: RoomRow, players: PlayerRow[], me: string): PartyView {
  const st = room.state;
  return {
    roomId: room.id, code: room.code, hostId: room.host_id, status: room.status, version: room.version, updatedAt: new Date(room.updated_at).toISOString(),
    region: room.region, mapNo: room.map_no,
    players: players.sort((a, b) => a.seat - b.seat).map((p) => ({ userId: p.user_id, name: p.name, seat: p.seat, left: !!p.left_at })),
    me: st ? st.order.indexOf(me) : -1,
    mode: st?.mode ?? null, turnMs: st?.turnMs ?? null,
    turnEndsAt: st && room.status === "playing" ? new Date(st.turnSince + st.turnMs).toISOString() : null,
    botSeats: st ? st.order.map((_, i) => i).filter((i) => !!st.game.players[i]?.bot) : [],
    game: st ? publicGame(st.game) : null,
  };
}

async function load(c: Pick<PoolClient, "query">, roomId: string, lock = false) {
  const r = await c.query(`SELECT id, code, host_id, status, state, version, updated_at, region, map_no FROM vanik_party_rooms WHERE id=$1${lock ? " FOR UPDATE" : ""}`, [roomId]);
  const room = r.rows[0] as RoomRow | undefined;
  if (!room) throw new PartyError(404, "Room not found.");
  const p = await c.query(`SELECT user_id, seat, name, left_at FROM vanik_party_players WHERE room_id=$1`, [roomId]);
  return { room, players: p.rows as PlayerRow[] };
}
const isMember = (players: PlayerRow[], userId: string) => players.some((p) => p.user_id === userId);

async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try { await c.query("BEGIN"); const out = await fn(c); await c.query("COMMIT"); return out; }
  catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
  finally { c.release(); }
}

function newCode() { let s = ""; for (let i = 0; i < 6; i++) s += CODE_CHARS[randomInt(CODE_CHARS.length)]; return s; }

/** A region and map the host has opened in solo play (region 1, map 1 is always open). */
export async function mapOpenFor(userId: string, region: number, mapNo: number): Promise<boolean> {
  if (region < 1 || region > regionsBuilt() || mapNo < 1 || mapNo > 10) return false;
  if (region > 1) {
    const before = await getProgress(userId, `vanik_r${region - 1}`);
    if (before.highestLevel < 100) return false;
  }
  if (mapNo === 1) return true;
  const here = await getProgress(userId, `vanik_r${region}`);
  return here.highestLevel >= (mapNo - 1) * 100;
}

export async function createParty(userId: string, name: string, region = 1, mapNo = 1): Promise<PartyView> {
  if (!(await mapOpenFor(userId, region, mapNo))) throw new PartyError(403, "Open that map in solo play first.");
  return tx(async (c) => {
    await c.query(`UPDATE vanik_party_rooms SET status='ended', updated_at=now() WHERE host_id=$1 AND status='lobby'`, [userId]);
    for (let attempt = 0; attempt < 5; attempt++) {
      const id = randomUUID(), code = newCode();
      const ins = await c.query(`INSERT INTO vanik_party_rooms (id, code, host_id, region, map_no) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (code) DO NOTHING RETURNING id`, [id, code, userId, region, mapNo]);
      if (!ins.rowCount) continue;
      await c.query(`INSERT INTO vanik_party_players (room_id, user_id, seat, name) VALUES ($1,$2,0,$3)`, [id, userId, cleanName(name)]);
      const { room, players } = await load(c, id);
      return view(room, players, userId);
    }
    throw new PartyError(500, "Could not create a room. Try again.");
  });
}

export async function joinParty(userId: string, code: string, name: string): Promise<PartyView> {
  const clean = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  return tx(async (c) => {
    const r = await c.query(`SELECT id FROM vanik_party_rooms WHERE code=$1 AND status<>'ended' ORDER BY created_at DESC LIMIT 1`, [clean]);
    if (!r.rows[0]) throw new PartyError(404, "No room with that code.");
    const { room, players } = await load(c, r.rows[0].id, true);
    if (isMember(players, userId)) return view(room, players, userId);
    if (room.status !== "lobby") throw new PartyError(409, "That game has already started.");
    if (players.filter((p) => !p.left_at).length >= PARTY_MAX) throw new PartyError(409, "That room is full (4 players).");
    const used = new Set(players.map((p) => p.seat));
    let seat = 0; while (used.has(seat)) seat++;
    await c.query(`INSERT INTO vanik_party_players (room_id, user_id, seat, name) VALUES ($1,$2,$3,$4)`, [room.id, userId, seat, cleanName(name)]);
    await c.query(`UPDATE vanik_party_rooms SET version=version+1, updated_at=now() WHERE id=$1`, [room.id]);
    const after = await load(c, room.id);
    return view(after.room, after.players, userId);
  });
}

/** The game for a room: the host's map, a secret seed, people in seat order, bots in the seats left. */
export function partyScenario(region: number, mapNo: number, people: string[], bots: number, seed: number): ScenarioDef {
  const map = makeMap(region, mapNo);
  const r = rng(seed);
  const makers = map.towns.filter((t) => t.makes.length > 0).map((t) => t.id);
  const pool2 = [...makers];
  const pick = () => (pool2.length ? pool2.splice(Math.floor(r() * pool2.length), 1)[0] : map.towns[Math.floor(r() * map.towns.length)].id);
  const humans = people.map((name) => ({ name, start: pick(), money: START_MONEY }));
  const botDefs = Array.from({ length: bots }, () => {
    const style = STYLES[Math.floor(r() * STYLES.length)];
    return { name: RIVAL_NAMES[style], style, level: "medium" as const, start: pick(), money: START_MONEY };
  });
  return {
    level: 0, region, seed, towns: map.towns, links: map.links, turns: TURNS, actions: 2, age: ageOfMap(mapNo),
    start: { town: humans[0].start, money: START_MONEY }, humans, bots: botDefs, goal: { kind: "pratishtha", target: 1 },
  };
}

export async function startParty(roomId: string, userId: string, opts: { seats?: number; mode?: Mode; hours?: number }): Promise<PartyView> {
  const out = await tx(async (c) => {
    const { room, players } = await load(c, roomId, true);
    if (room.host_id !== userId) throw new PartyError(403, "Only the host can start the game.");
    if (room.status !== "lobby") throw new PartyError(409, "The game has already started.");
    const active = players.filter((p) => !p.left_at).sort((a, b) => a.seat - b.seat);
    const seats = Math.min(PARTY_MAX, Math.max(2, opts.seats ?? active.length));
    if (active.length < 1) throw new PartyError(409, "Nobody is in the room.");
    if (active.length < 2 && seats < 2) throw new PartyError(409, "You need at least 2 players.");
    const mode: Mode = opts.mode === "live" ? "live" : "turns";
    const hours = [1, 12, 24].includes(opts.hours ?? 24) ? (opts.hours ?? 24) : 24;
    const def = partyScenario(room.region, room.map_no, active.map((p) => p.name), Math.max(0, seats - active.length), randomInt(2 ** 31));
    let game = newGame(def);
    game = playBots(game);
    const st: Stored = { game, order: active.map((p) => p.user_id), missed: active.map(() => 0), mode, turnMs: mode === "live" ? LIVE_TURN_MS : hours * 3600_000, turnSince: Date.now() };
    await save(c, room, st, "playing");
    const after = await load(c, roomId);
    return { v: view(after.room, after.players, userId), st };
  });
  await tellTurn(out.st, roomId, userId);
  return out.v;
}

async function save(c: PoolClient, room: RoomRow, st: Stored, status?: RoomRow["status"]) {
  await c.query(`UPDATE vanik_party_rooms SET state=$2, status=$3, version=version+1, updated_at=now() WHERE id=$1`, [room.id, JSON.stringify(st), status ?? room.status]);
}

/** A fair bot plays the rest of the current person's turn (they were away). Three in a row and the bot keeps the seat. */
function standIn(st: Stored) {
  const seat = st.game.current;
  const turn = st.game.turn;
  const roll = rng(st.game.def.seed ^ (turn * 977 + seat));
  while (!st.game.over && st.game.current === seat && st.game.turn === turn) st.game = act(st.game, chooseAction(st.game, STAND_IN, roll));
  st.missed[seat] = (st.missed[seat] ?? 0) + 1;
  if (st.missed[seat] >= MISSES_TO_BOT) st.game.players[seat].bot = { style: "guild", level: "medium" };
}

/** Plays timed-out turns (and the bots after them). Returns true if anything changed. */
export function catchUp(st: Stored, now = Date.now()): boolean {
  let changed = false;
  for (let guard = 0; guard < 50 && !st.game.over; guard++) {
    if (st.game.players[st.game.current].bot) { st.game = playBots(st.game); st.turnSince = now; changed = true; continue; }
    if (now - st.turnSince < st.turnMs) break;
    standIn(st);
    st.game = playBots(st.game);
    st.turnSince = now;
    changed = true;
  }
  return changed;
}

/** Tells the person whose turn it now is (turn-by-turn games only). */
async function tellTurn(st: Stored, roomId: string, actor: string) {
  if (st.mode !== "turns" || st.game.over) return;
  const to = st.order[st.game.current];
  if (!to || to === actor) return;
  await createNotification({ recipientUserId: to, actorUserId: actor, type: "game_turn", metadata: { game: "vanik", roomId, season: st.game.turn } }).catch(() => null);
}

export async function getParty(roomId: string, userId: string): Promise<PartyView> {
  const first = await load(pool, roomId);
  if (!isMember(first.players, userId)) throw new PartyError(403, "You are not in this room.");
  const st = first.room.state;
  // a turn that ran out of time is played by a bot when anyone looks
  if (first.room.status === "playing" && st && (Date.now() - st.turnSince >= st.turnMs)) {
    return tx(async (c) => {
      const { room, players } = await load(c, roomId, true);
      const s2 = room.state!;
      if (room.status === "playing" && catchUp(s2)) {
        await finishIfOver(c, room, s2, players);
        await save(c, room, s2, s2.game.over ? "ended" : "playing");
      }
      const after = await load(c, roomId);
      return view(after.room, after.players, userId);
    });
  }
  return view(first.room, first.players, userId);
}

export async function actParty(roomId: string, userId: string, a: Action): Promise<PartyView> {
  const out = await tx(async (c) => {
    const { room, players } = await load(c, roomId, true);
    if (!isMember(players, userId)) throw new PartyError(403, "You are not in this room.");
    if (room.status !== "playing" || !room.state) throw new PartyError(409, "The game is not running.");
    const st = room.state;
    catchUp(st);
    const me = st.order.indexOf(userId);
    if (st.game.over) throw new PartyError(409, "The game is over.");
    if (st.game.current !== me) throw new PartyError(409, "It's not your turn.");
    if (st.game.players[me].bot) throw new PartyError(409, "A bot is playing your seat now.");
    if (!isLegal(st.game, a)) throw new PartyError(409, "That move isn't allowed now.");
    const seat = st.game.current;
    st.game = act(st.game, a);
    st.missed[me] = 0;
    if (st.game.current !== seat) { st.game = playBots(st.game); st.turnSince = Date.now(); }
    await finishIfOver(c, room, st, players);
    await save(c, room, st, st.game.over ? "ended" : "playing");
    const after = await load(c, roomId);
    return { v: view(after.room, after.players, userId), st, moved: st.game.current !== seat };
  });
  if (out.moved) await tellTurn(out.st, roomId, userId);
  return out.v;
}

export async function leaveParty(roomId: string, userId: string): Promise<void> {
  await tx(async (c) => {
    const { room, players } = await load(c, roomId, true);
    const mePl = players.find((p) => p.user_id === userId);
    if (!mePl || mePl.left_at) return;
    if (room.status === "lobby") {
      await c.query(`DELETE FROM vanik_party_players WHERE room_id=$1 AND user_id=$2`, [roomId, userId]);
      const rest = players.filter((p) => p.user_id !== userId && !p.left_at).sort((a, b) => a.seat - b.seat);
      if (!rest.length) await c.query(`UPDATE vanik_party_rooms SET status='ended', version=version+1, updated_at=now() WHERE id=$1`, [roomId]);
      else await c.query(`UPDATE vanik_party_rooms SET host_id=$2, version=version+1, updated_at=now() WHERE id=$1`, [roomId, room.host_id === userId ? rest[0].user_id : room.host_id]);
      return;
    }
    await c.query(`UPDATE vanik_party_players SET left_at=now() WHERE room_id=$1 AND user_id=$2`, [roomId, userId]);
    if (room.status === "playing" && room.state) {
      // a bot plays your seat for the rest of the game
      const st = room.state, idx = st.order.indexOf(userId);
      if (idx >= 0) {
        st.game.players[idx].bot = { style: "guild", level: "medium" };
        if (st.game.current === idx) { st.game = playBots(st.game); st.turnSince = Date.now(); }
      }
      await finishIfOver(c, room, st, players);
      await save(c, room, st, st.game.over ? "ended" : "playing");
    }
  });
}

// ---------------------------------------------------------------- friends rating

export const RATING_START = 1_200;
const K = 24;

/**
 * After a game, each pair of people is scored like a chess game: more
 * Pratishtha wins the pair, equal is a draw. Bots and people who left
 * don't count. No coins move.
 */
export function ratingChanges(ratings: number[], scores: number[]): number[] {
  const n = ratings.length;
  const change = new Array(n).fill(0);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (i === j) continue;
    const expected = 1 / (1 + 10 ** ((ratings[j] - ratings[i]) / 400));
    const actual = scores[i] > scores[j] ? 1 : scores[i] === scores[j] ? 0.5 : 0;
    change[i] += (K / Math.max(1, n - 1)) * (actual - expected);
  }
  return change.map((x) => Math.round(x));
}

async function finishIfOver(c: PoolClient, room: RoomRow, st: Stored, players: PlayerRow[]) {
  if (!st.game.over || st.rated) return;
  st.rated = true;
  const seats = st.order.map((uid, i) => ({ uid, i })).filter(({ uid }) => !players.find((p) => p.user_id === uid)?.left_at);
  if (seats.length < 2) return;
  const r = await c.query(`SELECT user_id, rating FROM vanik_ratings WHERE user_id = ANY($1)`, [seats.map((x) => x.uid)]);
  const now = new Map<string, number>(r.rows.map((x: { user_id: string; rating: number }) => [x.user_id, x.rating]));
  const ratings = seats.map((x) => now.get(x.uid) ?? RATING_START);
  const scores = seats.map((x) => pratishtha(st.game, x.i).total);
  const ch = ratingChanges(ratings, scores);
  for (let k = 0; k < seats.length; k++) {
    const won = scores[k] === Math.max(...scores) ? 1 : 0;
    await c.query(
      `INSERT INTO vanik_ratings (user_id, rating, games, wins) VALUES ($1, $2, 1, $3)
       ON CONFLICT (user_id) DO UPDATE SET rating = vanik_ratings.rating + $4, games = vanik_ratings.games + 1, wins = vanik_ratings.wins + $3, updated_at = now()`,
      [seats[k].uid, RATING_START + ch[k], won, ch[k]],
    );
  }
  void room;
}

/** Your rating and the ratings of everyone you've played Vanik with. */
export async function friendsBoard(userId: string): Promise<{ userId: string; name: string; rating: number; games: number; wins: number; me: boolean }[]> {
  const r = await pool.query(
    `WITH mates AS (
       SELECT DISTINCT p2.user_id FROM vanik_party_players p1 JOIN vanik_party_players p2 ON p1.room_id = p2.room_id
       WHERE p1.user_id = $1
     )
     SELECT m.user_id, COALESCE((SELECT name FROM vanik_party_players WHERE user_id = m.user_id ORDER BY joined_at DESC LIMIT 1), 'Player') AS name,
            COALESCE(v.rating, $2) AS rating, COALESCE(v.games, 0) AS games, COALESCE(v.wins, 0) AS wins
       FROM (SELECT user_id FROM mates UNION SELECT $1) m LEFT JOIN vanik_ratings v ON v.user_id = m.user_id
      ORDER BY rating DESC LIMIT 50`,
    [userId, RATING_START],
  );
  return r.rows.map((x: { user_id: string; name: string; rating: number; games: number; wins: number }) => ({ userId: x.user_id, name: x.name, rating: Number(x.rating), games: Number(x.games), wins: Number(x.wins), me: x.user_id === userId }));
}
