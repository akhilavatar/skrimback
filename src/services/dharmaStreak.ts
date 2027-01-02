// -----------------------------------------------------------------------------
// Sanatana Dharma world, round 5: the gentle daily streak (pure rules).
// A day counts when any chapter, quiz or verse is finished. Missed days use up
// free rest days (refilled every Monday) before the streak starts again, and
// nothing ever warns about losing it.
// -----------------------------------------------------------------------------

export interface StreakState {
  current: number;
  best: number;
  /** YYYY-MM-DD of the last day that counted, or null. */
  lastDay: string | null;
  restLeft: number;
  /** The Monday (YYYY-MM-DD) that restLeft belongs to, or null. */
  restWeek: string | null;
}

export interface StreakView {
  current: number;
  best: number;
  restLeft: number;
  doneToday: boolean;
}

export const EMPTY_STREAK: StreakState = { current: 0, best: 0, lastDay: null, restLeft: 0, restWeek: null };

const DAY_MS = 86_400_000;
const toMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Whole days from a to b (both YYYY-MM-DD). */
export function daysBetween(a: string, b: string): number {
  return Math.round((toMs(b) - toMs(a)) / DAY_MS);
}

/** The Monday of that day's week. */
export function mondayOf(day: string): string {
  const ms = toMs(day);
  const dow = (new Date(ms).getUTCDay() + 6) % 7; // Monday = 0
  return fromMs(ms - dow * DAY_MS);
}

/** Today's date (YYYY-MM-DD) in a time zone. */
export function dayIn(timeZone: string, at: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  } catch {
    return at.toISOString().slice(0, 10);
  }
}

function restFor(s: StreakState, today: string, restPerWeek: number): number {
  return s.restWeek === mondayOf(today) ? s.restLeft : restPerWeek;
}

/** The streak after something was finished today. */
export function applyActivity(s: StreakState, today: string, restPerWeek: number): StreakState {
  let restLeft = restFor(s, today, restPerWeek);
  const restWeek = mondayOf(today);
  if (!s.lastDay) return { current: 1, best: Math.max(s.best, 1), lastDay: today, restLeft, restWeek };
  const gap = daysBetween(s.lastDay, today);
  if (gap <= 0) return { ...s, restLeft, restWeek };
  const missed = gap - 1;
  let current: number;
  if (missed === 0) current = s.current + 1;
  else if (missed <= restLeft) { current = s.current + 1; restLeft -= missed; }
  else current = 1;
  return { current, best: Math.max(s.best, current), lastDay: today, restLeft, restWeek };
}

/** The streak as it stands today, without changing it. */
export function viewStreak(s: StreakState, today: string, restPerWeek: number): StreakView {
  const restLeft = restFor(s, today, restPerWeek);
  if (!s.lastDay) return { current: 0, best: s.best, restLeft, doneToday: false };
  const gap = daysBetween(s.lastDay, today);
  const alive = gap <= 1 || gap - 1 <= restLeft;
  return { current: alive ? s.current : 0, best: s.best, restLeft, doneToday: gap <= 0 };
}
