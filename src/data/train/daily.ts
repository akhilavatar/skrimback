// Copy of skrimfront src/lib/train (Local Train Rush rules), kept the same so the server can replay the daily rush. Re-copy when the app rules change.
/**
 * Local Train Rush — the daily rush: the same station for everyone in India
 * on the same day (new at 6 AM IST), made from the date and checked by the
 * checker. The server keeps a copy of these rules (skrimback src/data/train/)
 * and replays the moves you send to check your score.
 */
import { hash } from './rng.js';
import { makeStation } from './maker.js';
import { check } from './checker.js';
import { carefulInputs, result, type Input, type StationDef } from './sim.js';

const IST_MS = 5.5 * 3_600_000, SIX_MS = 6 * 3_600_000;
export function trainDay(nowMs: number): string { return new Date(nowMs + IST_MS - SIX_MS).toISOString().slice(0, 10); }
export function trainWeek(nowMs: number): string {
  const d = new Date(nowMs + IST_MS - SIX_MS);
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back)).toISOString().slice(0, 10);
}

/** The day's station: from one of the made lines, never a boss, always one the checker can finish. */
export function dailyStation(day: string, made: number): StationDef {
  const h = hash(`train-daily:${day}`);
  const l = 1 + (h % Math.max(1, made));
  let local = 150 + (Math.floor(h / 7) % 600);
  if (local % 10 === 0) local++;
  for (let off = 100; off < 140; off++) {
    const s = { ...makeStation(l, local, off), id: 0 };
    // the checker can finish it, and so can the careful commuter who lets others go first (the server's test plays it that way)
    if (check(s).ok && result(s, carefulInputs(s).state).won) return s;
  }
  return { ...makeStation(1, 13, 0), id: 0 };
}

/** The recorded moves as text: "frame.mD" for a direction (D = 0 … 8), "frame.s" for a squeeze, "frame.kN" for a move (N = 1 … 3). */
export function encode(inputs: Input[]): string {
  return inputs.map((i) => `${i.f.toString(36)}.${i.a === 's' ? 's' : i.a === 'k' ? `k${i.k}` : `m${i.d}`}`).join(',');
}
export const MAX_FRAMES = 40 * 60;
export function decode(s: string): Input[] | null {
  if (!s) return [];
  if (!/^[0-9a-z.,]{1,100000}$/.test(s)) return null;
  const out: Input[] = [];
  let last = -1;
  for (const part of s.split(',')) {
    const m = /^([0-9a-z]{1,4})\.(s|m([0-8])|k([1-3]))$/.exec(part);
    if (!m) return null;
    const f = parseInt(m[1], 36);
    if (!(f >= 0) || f > MAX_FRAMES || f < last) return null;
    last = f;
    out.push(m[2] === 's' ? { f, a: 's' } : m[2][0] === 'k' ? { f, a: 'k', k: Number(m[4]) as 1 | 2 | 3 } : { f, a: 'm', d: Number(m[3]) });
  }
  return out;
}
