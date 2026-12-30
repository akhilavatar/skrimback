// Copy of skrimfront src/lib/ghat/dash/daily.ts (Ghat Road Rider road dash), kept the same so the server can replay the daily ride. Re-copy when the app rules change.
/**
 * Ghat Road Rider (road dash) — the daily ride and the weekly challenge: the
 * same ride for everyone in India (a new one at 6 AM IST each day, and each
 * Monday for the week), made from the date. The server keeps a copy of these
 * rules (skrimback src/data/dash/) and replays the moves you send to check
 * your score.
 */
import { hash } from '../arcade/rng.js';
import { decodeInputs, type Input } from '../arcade/inputs.js';
import { MAX_FRAMES, type DashLevel } from './sim.js';
import { dashAt } from './maker.js';

/** The day's ride: from one of the regions, never a boss. */
export function dailyDash(day: string, made: number): DashLevel {
  const h = hash(`dash-daily:${day}`);
  const region = 1 + (h % Math.max(1, made));
  let local = 150 + (Math.floor(h / 7) % 600);
  if (local % 10 === 0) local++;
  return { ...dashAt(region, local, 100), id: 0 };
}

/** This week's challenge (from Monday 6 AM IST): a challenge ride, the same for everyone. */
export function weeklyDash(week: string, made: number): DashLevel {
  const h = hash(`dash-weekly:${week}`);
  const region = 1 + (h % Math.max(1, made));
  const local = 200 + (Math.floor(h / 11) % 70) * 10;
  return { ...dashAt(region, local, 200), id: 0 };
}

/** The recorded moves as the server reads them: g (gas), n (let go), b (brake), l and r (lane). */
export function decode(s: string): Input[] | null { return decodeInputs(s, MAX_FRAMES, (c) => c.length === 1 && 'gnblr'.includes(c)); }
