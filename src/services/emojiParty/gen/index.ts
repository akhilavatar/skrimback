// COPY of the phone app's src/lib/emoji/gen/index.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Emoji Guess rooms.
/**
 * Auto-made emoji puzzles (~6,000), built from the word lists in data.ts:
 * name the picture, count them, colour + thing, what-do-these-share,
 * two-kind counts, emoji maths, clock times, picture compounds and star signs.
 * Deterministic — the same list every time, so puzzle ids stay stable.
 */
import { THINGS, COLOURS, COLOURABLE, GROUPS, COMPOUNDS } from './data.js';

export interface RawP { d: 1 | 2 | 3; cat: string; e: string; a: string; h: string; gen?: boolean }
interface Thing { e: string; name: string; plural: string | null; group: string }

const NUM = ['ZERO', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'TEN', 'ELEVEN', 'TWELVE',
  'THIRTEEN', 'FOURTEEN', 'FIFTEEN', 'SIXTEEN', 'SEVENTEEN', 'EIGHTEEN', 'NINETEEN', 'TWENTY'];
const KEYCAP = ['0️⃣', '1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];

export function things(): Thing[] {
  const out: Thing[] = [];
  for (const line of THINGS.split('\n')) {
    const p = line.split('|');
    if (p.length !== 4) continue;
    const [e, name, pl, group] = p.map((x) => x.trim());
    out.push({ e, name, plural: pl === '-' ? null : pl || name + 'S', group });
  }
  return out;
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const MAX = 24;

let CACHE: RawP[] | null = null;
export function generatedPuzzles(): RawP[] {
  if (CACHE) return CACHE;
  const out: RawP[] = [];
  const add = (d: 1 | 2 | 3, cat: string, e: string, a: string, h: string) => { if (a.length <= MAX) out.push({ d, cat, e, a, h, gen: true }); };
  const T = things();
  const byName = new Map(T.map((t) => [t.name, t]));

  // 1. Name the picture.
  for (const t of T) add(1, 'kids', t.e, t.name, `One of the ${GROUPS[t.group] ? GROUPS[t.group].toLowerCase() : 'things'}`);
  // 2. Count them.
  const countable = T.filter((t) => t.plural);
  for (const t of countable) for (let n = 2; n <= 6; n++) add(n <= 3 ? 1 : 2, 'count', t.e.repeat(n), `${NUM[n]} ${t.plural}`, 'Count them');
  // 3. Colour + thing.
  for (const [ce, cn] of COLOURS) for (const name of COLOURABLE) { const t = byName.get(name); if (t) add(1, 'colours', ce + t.e, `${cn} ${name}`, 'A colour and a thing'); }
  // 4. What do these have in common?
  const r = rng(20261119);
  const byGroup = new Map<string, Thing[]>();
  for (const t of T) if (GROUPS[t.group]) byGroup.set(t.group, [...(byGroup.get(t.group) ?? []), t]);
  for (const [g, list] of byGroup) {
    if (list.length < 4) continue;
    const seen = new Set<string>();
    for (let tries = 0; seen.size < Math.min(30, list.length * 3) && tries < 400; tries++) {
      const pick = new Set<number>(); while (pick.size < 3) pick.add(Math.floor(r() * list.length));
      const key = [...pick].sort((a, b) => a - b).join(',');
      if (seen.has(key)) continue; seen.add(key);
      add(2, 'groups', [...pick].map((i) => list[i].e).join(''), GROUPS[g], 'What do these have in common?');
    }
  }
  // 5. Two kinds, counted.
  const seenPair = new Set<string>();
  for (let tries = 0; seenPair.size < 2800 && tries < 40000; tries++) {
    const a = countable[Math.floor(r() * countable.length)], b = countable[Math.floor(r() * countable.length)];
    if (a === b || a.group === b.group) continue;
    const na = 1 + Math.floor(r() * 3), nb = 1 + Math.floor(r() * 3);
    if (na === nb) continue;
    const word = (n: number, t: Thing) => `${NUM[n]} ${n === 1 ? t.name : t.plural}`;
    const ans = `${word(na, a)} ${word(nb, b)}`;
    if (ans.length > MAX || seenPair.has(ans)) continue;
    seenPair.add(ans);
    add(3, 'count', a.e.repeat(na) + b.e.repeat(nb), ans, 'Count each kind');
  }
  // 6. Emoji maths.
  for (let a = 1; a <= 10; a++) for (let b = 1; b <= 10; b++) {
    add(2, 'maths', `${KEYCAP[a]}➕${KEYCAP[b]}`, NUM[a + b], 'Do the maths');
    if (a > b) add(2, 'maths', `${KEYCAP[a]}➖${KEYCAP[b]}`, NUM[a - b], 'Do the maths');
    if (a >= 2 && b >= 2 && a * b <= 20) add(3, 'maths', `${KEYCAP[a]}✖️${KEYCAP[b]}`, NUM[a * b], 'Do the maths');
  }
  // 7. Clock times.
  const HOURS = ['🕐', '🕑', '🕒', '🕓', '🕔', '🕕', '🕖', '🕗', '🕘', '🕙', '🕚', '🕛'];
  const HALVES = ['🕜', '🕝', '🕞', '🕟', '🕠', '🕡', '🕢', '🕣', '🕤', '🕥', '🕦', '🕧'];
  HOURS.forEach((e, i) => add(2, 'maths', '⏰' + e, `${NUM[i + 1]} OCLOCK`, 'What time is it?'));
  HALVES.forEach((e, i) => add(2, 'maths', '⏰' + e, `HALF PAST ${NUM[i + 1]}`, 'What time is it?'));
  // 8. Picture compounds.
  for (const line of COMPOUNDS.split('\n')) { const p = line.split('|'); if (p.length === 2) add(2, 'words', p[0].trim(), p[1].trim(), 'Join the two pictures'); }
  // 9. Star signs.
  const ZOD = ['♈ARIES', '♉TAURUS', '♊GEMINI', '♋CANCER', '♌LEO', '♍VIRGO', '♎LIBRA', '♏SCORPIO', '♐SAGITTARIUS', '♑CAPRICORN', '♒AQUARIUS', '♓PISCES'];
  for (const z of ZOD) { const e = z.slice(0, 1); add(3, 'words', e + '✨🔮', z.slice(1), 'A star sign'); }
  CACHE = out;
  return out;
}
