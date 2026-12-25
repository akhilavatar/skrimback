// Copy of skrimfront src/lib/plate (Shaadi Plate Stack rules), kept the same so the server can replay the daily plate. Re-copy when the app rules change.
/**
 * Shaadi Plate Stack — the daily plate: the same plate for everyone in India
 * on the same day (new at 6 AM IST), made from the date and checked by the
 * checker. The server keeps a copy of these rules (skrimback src/data/plate/)
 * and replays the taps you send to check your score.
 */
import { hash } from './rng.js';
import { makePlate, WEDDING_SIZE } from './maker.js';
import { carefulInputs, result, type Input, type PlateDef } from './sim.js';

const IST_MS = 5.5 * 3_600_000, SIX_MS = 6 * 3_600_000;
/** The plate day (YYYY-MM-DD), which changes at 6 AM India time. */
export function plateDay(nowMs: number): string { return new Date(nowMs + IST_MS - SIX_MS).toISOString().slice(0, 10); }
/** The week (YYYY-MM-DD of its Monday) for the weekly challenge. */
export function plateWeek(nowMs: number): string {
  const d = new Date(nowMs + IST_MS - SIX_MS);
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back)).toISOString().slice(0, 10);
}

/** The day's plate: from one of the made weddings, never a boss, always one the checker can finish. */
export function dailyPlate(day: string, made: number): PlateDef {
  const h = hash(`plate-daily:${day}`);
  const w = 1 + (h % Math.max(1, made));
  let local = 150 + (Math.floor(h / 7) % 600);
  if (local % 10 === 0) local++;
  for (let off = 100; off < 140; off++) {
    const p = { ...makePlate(w, local, off), id: 0 };
    if (result(p, carefulInputs(p).state).won) return p;
  }
  return { ...makePlate(1, 13, 0), id: 0 };
}

/** The recorded taps as text: "frame.d" for a drop, "frame.tK" for a tilt (K = tilt step 0 … 40). */
export function encode(inputs: Input[]): string {
  return inputs.map((i) => `${i.f.toString(36)}.${i.a === 'd' ? 'd' : `t${Math.round(i.v * 20 + 20).toString(36)}`}`).join(',');
}
export const MAX_FRAMES = 300 * 60;
export function decode(s: string): Input[] | null {
  if (!s) return [];
  if (!/^[0-9a-z.,]{1,200000}$/.test(s)) return null;
  const out: Input[] = [];
  let last = -1;
  for (const part of s.split(',')) {
    const m = /^([0-9a-z]{1,5})\.(d|t([0-9a-z]{1,2}))$/.exec(part);
    if (!m) return null;
    const f = parseInt(m[1], 36);
    if (!(f >= 0) || f > MAX_FRAMES || f < last) return null;
    last = f;
    if (m[2] === 'd') out.push({ f, a: 'd' });
    else { const k = parseInt(m[3], 36); if (!(k >= 0 && k <= 40)) return null; out.push({ f, a: 't', v: (k - 20) / 20 }); }
  }
  return out;
}
export { WEDDING_SIZE };

/** This week's group challenge plate (from Monday 6 AM IST): a long challenge plate, the same for everyone. */
export function weeklyPlate(week: string, made: number): PlateDef {
  const h = hash(`plate-weekly:${week}`);
  const w = 1 + (h % Math.max(1, made));
  const local = 200 + (Math.floor(h / 11) % 70) * 10; // always a challenge plate (every 10th)
  for (let off = 200; off < 240; off++) {
    const p = { ...makePlate(w, local, off), id: 0 };
    if (result(p, carefulInputs(p).state).won) return p;
  }
  return { ...makePlate(1, 20, 0), id: 0 };
}
