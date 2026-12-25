// Copy of skrimfront src/lib/city (Bharat 2047 City Builder's rules), kept the same so the server can replay the daily city. Re-copy when the app rules change.
/**
 * Bharat 2047 City Builder — the daily city and the weekly challenge: the
 * same city for everyone in India (a new one at 6 AM IST each day, and each
 * Monday for the week), made from the date. The server keeps a copy of these
 * rules (skrimback src/data/city/) and replays the moves you send to check
 * your score.
 */
import { hash } from '../arcade/rng.js';
import { decodeInputs, type Input } from '../arcade/inputs.js';
import { MAX_FRAMES, okCode, type CityLevel } from './sim.js';
import { cityAt } from './maker.js';

const memo = new Map<string, CityLevel>();
const kept = (key: string, make: () => CityLevel) => { const hit = memo.get(key); if (hit) return hit; const l = make(); if (memo.size > 20) memo.clear(); memo.set(key, l); return l; };

/** The day's city: from one of the made regions, never a boss. */
export function dailyCity(day: string, made: number): CityLevel { return kept(`d${day}:${made}`, () => dailyFresh(day, made)); }
function dailyFresh(day: string, made: number): CityLevel {
  const h = hash(`city-daily:${day}`);
  const region = 1 + (h % Math.max(1, made));
  let local = 150 + (Math.floor(h / 7) % 600);
  if (local % 10 === 0) local++;
  return { ...cityAt(region, local, 100), id: 0 };
}

/** This week's challenge (from Monday 6 AM IST): a challenge city, the same for everyone. */
export function weeklyCityOf(week: string, made: number): CityLevel { return kept(`w${week}:${made}`, () => weeklyFresh(week, made)); }
function weeklyFresh(week: string, made: number): CityLevel {
  const h = hash(`city-weekly:${week}`);
  const region = 1 + (h % Math.max(1, made));
  const local = 200 + (Math.floor(h / 11) % 70) * 10;
  return { ...cityAt(region, local, 200), id: 0, kind: 'challenge' };
}

/** The recorded moves as the server reads them: a block letter and a tile, x and a tile, or y to finish. */
export function decode(s: string): Input[] | null { return decodeInputs(s, MAX_FRAMES, okCode); }
