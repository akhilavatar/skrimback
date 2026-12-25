// Copy of skrimfront src/lib/dock (Gaganyaan Docking's rules), kept the same so the server can replay the daily docking. Re-copy when the app rules change.
/**
 * Gaganyaan Docking — the daily docking and the weekly challenge: the same
 * docking for everyone in India (a new one at 6 AM IST each day, and each
 * Monday for the week), made from the date. The server keeps a copy of these
 * rules (skrimback src/data/dock/) and replays the thruster moves you send to check
 * your score.
 */
import { hash } from '../arcade/rng.js';
import { decodeInputs, type Input } from '../arcade/inputs.js';
import { MAX_FRAMES, okCode, type DockLevel } from './sim.js';
import { dockingAt } from './maker.js';

/** The day's docking: from one of the made missions, never a boss. */
export function dailyDocking(day: string, made: number): DockLevel {
  const h = hash(`dock-daily:${day}`);
  const mission = 1 + (h % Math.max(1, made));
  let local = 150 + (Math.floor(h / 7) % 600);
  if (local % 10 === 0) local++;
  return { ...dockingAt(mission, local, 100), id: 0 };
}

/** This week's challenge (from Monday 6 AM IST): a challenge docking, the same for everyone. */
export function weeklyDockingOf(week: string, made: number): DockLevel {
  const h = hash(`dock-weekly:${week}`);
  const mission = 1 + (h % Math.max(1, made));
  const local = 200 + (Math.floor(h / 11) % 70) * 10;
  return { ...dockingAt(mission, local, 200), id: 0, kind: 'challenge' };
}

/** The recorded moves as the server reads them: a d x w s y f b z (the thrusters). */
export function decode(s: string): Input[] | null { return decodeInputs(s, MAX_FRAMES, okCode); }
