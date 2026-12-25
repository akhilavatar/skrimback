// Copy of skrimfront src/lib/bullet (the game's rules), kept the same so the server can replay the daily level. Re-copy when the app rules change.
/**
 * Bullet Train Sprint — the daily line and the weekly challenge: the same
 * station for everyone in India (a new one at 6 AM IST each day, and each
 * Monday for the week), made from the date and checked by the checker. The
 * server keeps a copy of these rules (skrimback src/data/bullet/) and replays
 * the lever changes you send to check your score.
 */
import { hash } from '../arcade/rng.js';
import { decodeInputs, type Input } from '../arcade/inputs.js';
import { makeStation } from './maker.js';
import { check } from './checker.js';
import { MAX_FRAMES, type LineDef } from './sim.js';

/** The day's station: from one of the made lines, never a boss, always one the checker can finish. */
export function dailyLine(day: string, made: number): LineDef {
  const h = hash(`bullet-daily:${day}`);
  const l = 1 + (h % Math.max(1, made));
  let local = 150 + (Math.floor(h / 7) % 600);
  if (local % 10 === 0) local++;
  for (let off = 100; off < 140; off++) {
    const s = makeStation(l, local, off);
    if (check(s).ok) return { ...s, id: 0 };
  }
  return { ...makeStation(1, 13, 0), id: 0 };
}

/** This week's challenge (from Monday 6 AM IST): a challenge station, the same for everyone. */
export function weeklyLine(week: string, made: number): LineDef {
  const h = hash(`bullet-weekly:${week}`);
  const l = 1 + (h % Math.max(1, made));
  const local = 200 + (Math.floor(h / 11) % 70) * 10;
  for (let off = 200; off < 240; off++) {
    const s = makeStation(l, local, off);
    if (check(s).ok) return { ...s, id: 0 };
  }
  return { ...makeStation(1, 20, 0), id: 0 };
}

/** The recorded lever changes as the server reads them: g (power), n (coast), b (brake). */
export function decode(s: string): Input[] | null { return decodeInputs(s, MAX_FRAMES, (c) => c === 'g' || c === 'n' || c === 'b'); }
