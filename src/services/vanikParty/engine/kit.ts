// Copied from the app (skrimfront src/lib/vanik). Keep the two in step:
// the server runs these same rules for games with friends.
/**
 * Vanik — what you open as you play: something new every 10 scenarios.
 * Helpers travel with you and help a little in every scenario (they never
 * help the rivals). Flags, cart bells and shop signs are for looks.
 *
 * A region has 100 unlocks, so the 10 regions have 1,000.
 */
export type HelperId = 'munim' | 'boatman' | 'stationmaster' | 'dalal' | 'sahukar';
export const HELPERS: { id: HelperId; emoji: string }[] = [
  { id: 'munim', emoji: '📒' }, // keeps the accounts: +₹5 every season
  { id: 'boatman', emoji: '🚣' }, // river boats cost ₹10 less
  { id: 'stationmaster', emoji: '🚉' }, // railways cost less
  { id: 'dalal', emoji: '🤝' }, // +₹1 a unit on sales along your roads
  { id: 'sahukar', emoji: '🏦' }, // hundi costs like one more trust level
];
export const MUNIM_PER_SEASON = 5;
export const BOATMAN_SAVES = 10;
export const STATIONMASTER_TIMES = 1.25;

export const FLAGS = ['#f97316', '#dc2626', '#16a34a', '#0ea5e9', '#a855f7', '#eab308', '#ec4899', '#14b8a6', '#f8fafc', '#78350f'];
export const BELLS = ['🔔', '🎐', '🪘', '🎵', '🥁'];
export const SIGNS = ['🪧', '🏮', '🪔', '🌼', '🪷'];

export type Unlock =
  | { kind: 'helper'; helper: HelperId }
  | { kind: 'flag'; colour: string; n: number }
  | { kind: 'bell'; emoji: string; n: number }
  | { kind: 'sign'; emoji: string; n: number };

/** What scenario `local` (1 to 1,000) of a region opens when you win it, if anything (every 10th). */
export function unlockFor(region: number, local: number): Unlock | null {
  if (local % 10 !== 0) return null;
  const i = local / 10; // 1 to 100
  // the five helpers come early in region 1
  if (region === 1 && i <= 9 && i % 2 === 1) return { kind: 'helper', helper: HELPERS[(i - 1) / 2].id };
  const n = (region - 1) * 100 + i;
  const k = n % 3;
  if (k === 0) return { kind: 'flag', colour: FLAGS[n % FLAGS.length], n };
  if (k === 1) return { kind: 'bell', emoji: BELLS[n % BELLS.length], n };
  return { kind: 'sign', emoji: SIGNS[n % SIGNS.length], n };
}

/** Helpers you have opened, given the highest scenario finished in each region. */
export function helpersOpen(highest: number[]): HelperId[] {
  const out: HelperId[] = [];
  for (let i = 1; i <= 9; i += 2) if ((highest[0] ?? 0) >= i * 10) out.push(HELPERS[(i - 1) / 2].id);
  return out;
}

/** Flag colours you have opened. */
export function flagsOpen(highest: number[]): string[] {
  const out = [FLAGS[0]];
  highest.forEach((h, r) => { for (let local = 10; local <= h; local += 10) { const u = unlockFor(r + 1, local); if (u?.kind === 'flag' && !out.includes(u.colour)) out.push(u.colour); } });
  return out;
}
