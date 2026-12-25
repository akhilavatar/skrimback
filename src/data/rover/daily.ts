// Copy of skrimfront src/lib/rover (Chandrayaan Rover Run's rules), kept the same so the server can replay the daily drive. Re-copy when the app rules change.
/**
 * Chandrayaan Rover Run — the daily drive and the weekly challenge: the same
 * drive for everyone in India (a new one at 6 AM IST each day, and each
 * Monday for the week), made from the date. The server keeps a copy of these
 * rules (skrimback src/data/rover/) and replays the moves you send to check
 * your score.
 */
import { hash } from '../arcade/rng.js';
import { decodeInputs, type Input } from '../arcade/inputs.js';
import { MAX_FRAMES, okCode, type RoverLevel } from './sim.js';
import { driveAt } from './maker.js';

/** The day's drive: from one of the made regions, never a boss. */
export function dailyDrive(day: string, made: number): RoverLevel {
  const h = hash(`rover-daily:${day}`);
  const region = 1 + (h % Math.max(1, made));
  let local = 150 + (Math.floor(h / 7) % 600);
  if (local % 10 === 0) local++;
  return { ...driveAt(region, local, 100), id: 0 };
}

/** This week's challenge (from Monday 6 AM IST): a challenge drive, the same for everyone. */
export function weeklyDriveOf(week: string, made: number): RoverLevel {
  const h = hash(`rover-weekly:${week}`);
  const region = 1 + (h % Math.max(1, made));
  const local = 200 + (Math.floor(h / 11) % 70) * 10;
  return { ...driveAt(region, local, 200), id: 0, kind: 'challenge' };
}

/** The recorded moves as the server reads them: l r x f b z (steering and driving). */
export function decode(s: string): Input[] | null { return decodeInputs(s, MAX_FRAMES, okCode); }
