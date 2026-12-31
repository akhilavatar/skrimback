// -----------------------------------------------------------------------------
// src/services/rail/stationGameService.ts — Skrim Rail live-map round 8:
// Station Khoj ("khoj" = search), the daily station puzzle.
//
// Everyone gets the same station each day (India time). You start with one
// clue. Every wrong guess says how far away the station is and in which
// direction, and opens the next clue. Five guesses.
//
// The answer is picked and checked here and only sent once your game is over.
// The clues are text worked out from the timetable: no photos, so nobody's
// picture is used. No coins.
// -----------------------------------------------------------------------------
import { pool } from "../../db/pool.js";
import { bearingDeg, haversineKm } from "../../data/rail/geo.js";
import { addDays, istDate, istMidnightMs } from "../../data/rail/time.js";

export const MAX_GUESSES = 5;
const MIN_TRAINS = 2;

interface Place { code: string; name: string; state: string | null; lat: number; lon: number }

/** Clue kinds in the order they open. The app writes the sentence in the player's language. */
export type Clue =
  | { kind: "trains"; n: number; side: "north" | "south" | "east" | "west" | "middle" }
  | { kind: "nearest"; km: number; heading: string }
  | { kind: "state"; state: string | null }
  | { kind: "letters"; first: string; length: number }
  | { kind: "neighbours"; names: string[] };

export interface GuessView { code: string; name: string; right: boolean; km: number; heading: string | null }
export interface GameView {
  day: string;
  nextAtMs: number;
  maxGuesses: number;
  guesses: GuessView[];
  clues: Clue[];
  over: boolean;
  solved: boolean;
  /** Only once the game is over. */
  answer: (Place & { trains: number }) | null;
  stats: { played: number; solved: number; streak: number; best: number };
}

const WINDS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const wind = (a: Place, b: Place) => WINDS[Math.round((((bearingDeg([a.lon, a.lat], [b.lon, b.lat]) % 360) + 360) % 360) / 45) % 8];
const dist = (a: Place, b: Place) => haversineKm([a.lon, a.lat], [b.lon, b.lat]);

/** The same number for the same day, spread evenly. */
export function dayNumber(day: string): number {
  let h = 2166136261;
  for (const c of `station-khoj|${day}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519) >>> 0;
  return (h ^ (h >>> 13)) >>> 0;
}

/** Today's station. Picked once and kept, so a timetable import can't change it half way through a day. */
async function answerFor(day: string): Promise<Place | null> {
  const read = async (): Promise<Place | null> => {
    const r = await pool.query(`SELECT s.code, s.name, s.state, s.lat, s.lon FROM rail_station_puzzles p JOIN rail_stations s ON s.code = p.station_code WHERE p.day = $1 AND s.lat IS NOT NULL AND s.lon IS NOT NULL`, [day]);
    return r.rows[0] ?? null;
  };
  const kept = await read();
  if (kept) return kept;
  // Not one of the last month's answers, when there are enough stations.
  const c = await pool.query(
    `SELECT s.code, EXISTS (SELECT 1 FROM rail_station_puzzles p WHERE p.station_code = s.code AND p.day > $1::date - 30) AS used
       FROM rail_stations s JOIN rail_train_stops t ON t.station_code = s.code JOIN rail_trains tr ON tr.number = t.train_number AND tr.active
      WHERE s.lat IS NOT NULL AND s.lon IS NOT NULL
      GROUP BY s.code HAVING count(DISTINCT t.train_number) >= $2 ORDER BY s.code`,
    [day, MIN_TRAINS],
  );
  const fresh = c.rows.filter((x: any) => !x.used);
  const list = fresh.length ? fresh : c.rows;
  if (list.length === 0) return null;
  await pool.query(`INSERT INTO rail_station_puzzles (day, station_code) VALUES ($1, $2) ON CONFLICT (day) DO NOTHING`, [day, list[dayNumber(day) % list.length].code]);
  return read();
}

function sideOf(p: Place): "north" | "south" | "east" | "west" | "middle" {
  if (p.lon >= 84) return "east";
  if (p.lat >= 25) return "north";
  if (p.lat <= 18) return "south";
  if (p.lon <= 76) return "west";
  return "middle";
}

async function cluesFor(a: Place): Promise<{ clues: Clue[]; trains: number }> {
  const n = await pool.query(`SELECT count(DISTINCT s.train_number)::int AS n FROM rail_train_stops s JOIN rail_trains t ON t.number = s.train_number AND t.active WHERE s.station_code = $1`, [a.code]);
  const nb = await pool.query(
    `SELECT st.code, st.name, st.state, st.lat, st.lon, count(*)::int AS n
       FROM rail_train_stops me JOIN rail_trains t ON t.number = me.train_number AND t.active
       JOIN rail_train_stops o ON o.train_number = me.train_number AND o.seq IN (me.seq - 1, me.seq + 1)
       JOIN rail_stations st ON st.code = o.station_code
      WHERE me.station_code = $1 AND st.code <> $1 AND st.lat IS NOT NULL AND st.lon IS NOT NULL
      GROUP BY st.code, st.name, st.state, st.lat, st.lon ORDER BY n DESC, st.code LIMIT 8`,
    [a.code],
  );
  const near = [...(nb.rows as Place[])].sort((x, y) => dist(a, x) - dist(a, y));
  const clues: Clue[] = [{ kind: "trains", n: n.rows[0].n, side: sideOf(a) }];
  if (near[0]) clues.push({ kind: "nearest", km: Math.max(1, Math.round(dist(a, near[0]))), heading: wind(a, near[0]) });
  if (a.state) clues.push({ kind: "state", state: a.state });
  clues.push({ kind: "letters", first: a.name.charAt(0).toUpperCase(), length: a.name.replace(/[^\p{L}]/gu, "").length });
  if (near.length) clues.push({ kind: "neighbours", names: near.slice(0, 2).map((x) => x.name) });
  return { clues, trains: n.rows[0].n };
}

async function statsFor(userId: string, day: string): Promise<GameView["stats"]> {
  const r = await pool.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day, solved, cardinality(guesses) AS n FROM rail_station_plays WHERE user_id = $1 AND cardinality(guesses) > 0 ORDER BY day`, [userId]);
  const rows = r.rows as Array<{ day: string; solved: boolean; n: number }>;
  let run = 0;
  let best = 0;
  let prev: string | null = null;
  for (const x of rows) {
    if (!x.solved) {
      if (x.day !== day || x.n >= MAX_GUESSES) { run = 0; prev = null; }
      continue;
    }
    run = prev !== null && addDays(prev, 1) === x.day ? run + 1 : 1;
    prev = x.day;
    best = Math.max(best, run);
  }
  // A streak still counts today until today's game is lost or the day ends.
  const alive = prev !== null && (prev === day || addDays(prev, 1) === day);
  return { played: rows.filter((x) => x.solved || x.n >= MAX_GUESSES || x.day !== day).length, solved: rows.filter((x) => x.solved).length, streak: alive ? run : 0, best };
}

async function view(userId: string, day: string, a: Place, guesses: string[], solved: boolean): Promise<GameView> {
  const places = guesses.length ? await pool.query(`SELECT code, name, state, lat, lon FROM rail_stations WHERE code = ANY($1)`, [guesses]) : { rows: [] };
  const by = new Map((places.rows as Place[]).map((p) => [p.code, p]));
  const over = solved || guesses.length >= MAX_GUESSES;
  const { clues, trains } = await cluesFor(a);
  return {
    day,
    nextAtMs: istMidnightMs(addDays(day, 1)),
    maxGuesses: MAX_GUESSES,
    guesses: guesses.map((code) => {
      const p = by.get(code);
      const right = code === a.code;
      return { code, name: p?.name ?? code, right, km: p && !right ? Math.max(1, Math.round(dist(p, a))) : 0, heading: p && !right ? wind(p, a) : null };
    }),
    clues: over ? clues : clues.slice(0, guesses.length + 1),
    over,
    solved,
    answer: over ? { code: a.code, name: a.name, state: a.state, lat: a.lat, lon: a.lon, trains } : null,
    stats: await statsFor(userId, day),
  };
}

/** Today's game, or null when there aren't any stations to pick from yet. */
export async function todaysGame(userId: string, nowMs = Date.now()): Promise<GameView | null> {
  const day = istDate(nowMs);
  const a = await answerFor(day);
  if (!a) return null;
  const r = await pool.query(`SELECT guesses, solved FROM rail_station_plays WHERE user_id = $1 AND day = $2`, [userId, day]);
  return view(userId, day, a, r.rows[0]?.guesses ?? [], r.rows[0]?.solved ?? false);
}

export type GuessResult = { ok: true; game: GameView } | { ok: false; reason: "no_game" | "new_day" | "unknown_station" | "over" | "again" };

/** One guess. The row is locked, so two taps at once can't give an extra guess. */
export async function guessStation(userId: string, day: string, code: string, nowMs = Date.now()): Promise<GuessResult> {
  if (day !== istDate(nowMs)) return { ok: false, reason: "new_day" };
  const a = await answerFor(day);
  if (!a) return { ok: false, reason: "no_game" };
  const known = await pool.query(`SELECT 1 FROM rail_stations WHERE code = $1 AND lat IS NOT NULL AND lon IS NOT NULL`, [code]);
  if (!known.rowCount) return { ok: false, reason: "unknown_station" };
  const client = await pool.connect();
  let guesses: string[];
  let solved: boolean;
  try {
    await client.query("BEGIN");
    await client.query(`INSERT INTO rail_station_plays (user_id, day) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [userId, day]);
    const r = await client.query(`SELECT guesses, solved FROM rail_station_plays WHERE user_id = $1 AND day = $2 FOR UPDATE`, [userId, day]);
    guesses = r.rows[0].guesses;
    solved = r.rows[0].solved;
    const reason = solved || guesses.length >= MAX_GUESSES ? "over" : guesses.includes(code) ? "again" : null;
    if (reason) {
      await client.query("ROLLBACK");
      return { ok: false, reason };
    }
    guesses = [...guesses, code];
    solved = code === a.code;
    await client.query(`UPDATE rail_station_plays SET guesses = $3, solved = $4, updated_at = now() WHERE user_id = $1 AND day = $2`, [userId, day, guesses, solved]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  return { ok: true, game: await view(userId, day, a, guesses, solved) };
}
