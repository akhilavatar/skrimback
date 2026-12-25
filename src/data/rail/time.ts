// Copy of skrimfront src/lib/rail (Skrim Rail shared rules), kept the same in both repos. Re-copy when one changes.
/**
 * Skrim Rail — time helpers.
 *
 * Indian Railways runs on India time all year (no daylight saving), so every
 * timetable time here is "minutes after 00:00 India time on the day the train
 * leaves its first station" (its run date). A stop on day 2 at 06:10 is
 * 1440 + 370 = 1810. Run days are a bitmask: Monday 1, Tuesday 2, Wednesday 4,
 * Thursday 8, Friday 16, Saturday 32, Sunday 64; 127 means every day.
 */

export const IST_OFFSET_MIN = 330;
export const DAY_MIN = 1440;
export const ALL_DAYS = 127;
export const DAY_BITS = [1, 2, 4, 8, 16, 32, 64] as const; // Mon..Sun
export const DAY_CODES = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

/** "HH:MM" or "HH:MM:SS" to minutes after midnight; null for anything else (blank, "None", "--", "Source"). */
export function parseClock(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const m = /^\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*$/.exec(String(raw));
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** Minutes after the run date's midnight to "HH:MM" (wraps past midnight) and the day number (1 = the run date). */
export function clockOf(totalMin: number): { hhmm: string; day: number } {
  const day = Math.floor(totalMin / DAY_MIN) + 1;
  const m = ((Math.round(totalMin) % DAY_MIN) + DAY_MIN) % DAY_MIN;
  const hh = String(Math.floor(m / 60)).padStart(2, '0');
  const mm = String(m % 60).padStart(2, '0');
  return { hhmm: `${hh}:${mm}`, day };
}

/** Today's date in India as YYYY-MM-DD. */
export function istDate(nowMs: number): string {
  return new Date(nowMs + IST_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
}

/** Midnight India time of a YYYY-MM-DD date, as epoch ms. */
export function istMidnightMs(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) - IST_OFFSET_MIN * 60_000;
}

/** The epoch ms of a timetable time on a run date. */
export function runTimeMs(runDate: string, totalMin: number): number {
  return istMidnightMs(runDate) + totalMin * 60_000;
}

/** Add whole days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  const t = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** Weekday bit of a YYYY-MM-DD date (Monday 1 … Sunday 64). */
export function dayBit(date: string): number {
  const js = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return DAY_BITS[(js + 6) % 7];
}

export function runsOn(runDays: number, date: string): boolean {
  return (runDays & dayBit(date)) !== 0;
}

/** "mon,wed,fri" / ["Mon","Wed"] / "daily" / "1010100" (Mon..Sun flags) to a bitmask; null if it can't be read. */
export function parseRunDays(raw: string | string[] | number | null | undefined): number | null {
  if (raw == null) return null;
  if (typeof raw === 'number') return raw >= 1 && raw <= ALL_DAYS ? raw : null;
  if (Array.isArray(raw)) raw = raw.join(',');
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (s === 'daily' || s === 'all' || s === 'every day') return ALL_DAYS;
  if (/^[01yn]{7}$/.test(s)) {
    let mask = 0;
    for (let i = 0; i < 7; i++) if (s[i] === '1' || s[i] === 'y') mask |= DAY_BITS[i];
    return mask || null;
  }
  let mask = 0;
  for (const part of s.split(/[\s,;/|]+/)) {
    const i = DAY_CODES.indexOf(part.slice(0, 3) as (typeof DAY_CODES)[number]);
    if (i < 0) return null;
    mask |= DAY_BITS[i];
  }
  return mask || null;
}

export function runDaysCodes(mask: number): string[] {
  return DAY_CODES.filter((_, i) => (mask & DAY_BITS[i]) !== 0);
}
