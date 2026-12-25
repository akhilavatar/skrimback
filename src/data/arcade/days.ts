// Copy of skrimfront src/lib/arcade (the arcade kit), kept the same so the server can replay daily levels. Re-copy when the app changes it.
/**
 * The arcade kit: the India day and week. A day starts at 6 AM IST and a week
 * on Monday at 6 AM IST, the same as the other games' daily levels. Pure sums
 * only, so the server (which keeps a copy) gets the same keys.
 */
const IST_MS = 5.5 * 3_600_000, SIX_MS = 6 * 3_600_000;
export function arcadeDay(nowMs: number): string { return new Date(nowMs + IST_MS - SIX_MS).toISOString().slice(0, 10); }
export function arcadeWeek(nowMs: number): string {
  const d = new Date(nowMs + IST_MS - SIX_MS);
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back)).toISOString().slice(0, 10);
}
