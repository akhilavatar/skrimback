// Copy of skrimfront src/lib/indus (Indus Seal Decoder's rules), kept the same so the server can replay the daily puzzle. Re-copy when the app rules change.
/**
 * Indus Seal Decoder — the daily puzzle and the weekly challenge: the same
 * puzzle for everyone in India (a new one at 6 AM IST each day, and each
 * Monday for the week), made from the date. The server keeps a copy of these
 * rules (skrimback src/data/indus/) and replays the stamps you send to check
 * your score.
 */
import { hash } from '../arcade/rng.js';
import { decodeInputs, type Input } from '../arcade/inputs.js';
import { MAX_FRAMES, okCode, type IndusLevel } from './sim.js';
import { puzzleAt } from './maker.js';

/** The day's puzzle: from one of the made worlds, never a boss. */
export function dailyPuzzle(day: string, made: number): IndusLevel {
  const h = hash(`indus-daily:${day}`);
  const world = 1 + (h % Math.max(1, made));
  let local = 150 + (Math.floor(h / 7) % 600);
  if (local % 10 === 0) local++;
  return { ...puzzleAt(world, local, 100), id: 0 };
}

/** This week's challenge (from Monday 6 AM IST): a challenge puzzle, the same for everyone. */
export function weeklyPuzzleOf(week: string, made: number): IndusLevel {
  const h = hash(`indus-weekly:${week}`);
  const world = 1 + (h % Math.max(1, made));
  const local = 200 + (Math.floor(h / 11) % 70) * 10;
  return { ...puzzleAt(world, local, 200), id: 0, kind: 'challenge' };
}

/** The recorded moves as the server reads them: p<r><c><v>, h and u. */
export function decode(s: string): Input[] | null { return decodeInputs(s, MAX_FRAMES, okCode); }
