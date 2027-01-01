// COPY of the phone app's src/lib/truthdare/engine.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Truth or Dare rooms.
/**
 * Truth or Dare — 10,000 solo levels against bots, plus friends rooms. Pure
 * logic: the whole state is plain JSON, so a half-played level can be saved
 * and continued, and the server runs online rooms with a copy.
 *
 * SOLO: a bottle spins between you and the bots. When it points at you,
 * choose TRUTH (answer a question from the Fun/Family packs — honour system,
 * +40) or DARE: a mini challenge the game can check itself (+100, up to +50
 * more for doing it well):
 *   spot      — find the one emoji that's different, grid after grid (a wrong tap costs a second)
 *   memory    — remember a row of emojis, then tap them back in order
 *   quick     — quick-fire maths / odd-one-out questions against the clock
 *   reaction  — tap the moment the light turns green (too early = fail)
 *   scramble  — rebuild a jumbled word
 * A failed dare costs a heart; "chicken out" uses a skip (−20). Bots take
 * their turns too. Goals: DARES (complete enough), STREAK (in a row), SCORE
 * (a target), BOSS (every 50th: out-score the Dare Devil). Out of hearts =
 * lost. t = log10(level)/4: bigger, faster challenges; tough every 10th.
 *
 * FRIENDS (online room): spin → the picked player chooses → the prompt from
 * the room's mode → they do it (on a call / in person) and tap Done, or
 * chicken out → everyone else votes 👍/👎 → truth 100 / dare 150 if the
 * vote passes. The bottle picks whoever has had the fewest turns.
 */
import type { Kind, Mode, P } from './bank.js';
import { WORDS, GROUPS, MEMORY_EMOJIS, SPOT_PAIRS } from './challenges.js';
import { EASED_BY_PACK, EASED_LEVELS } from './levelFixes.js';

export const MAX_LEVEL = 10_000;
/** Levels made easier after the test player's sweep, per solo pack (Fun + Family = the original list). */
const EASED: Record<string, Set<number>> = { mixed: new Set(EASED_LEVELS), ...Object.fromEntries(Object.entries(EASED_BY_PACK).map(([k, v]) => [k, new Set(v)])) };
export const SPIN_TIME = 2.6, RESULT_TIME = 2.6, CH_INTRO = 1.5;
export const TRUTH_PTS = 40, DARE_PTS = 100, DARE_BONUS = 50, CHICKEN_PTS = -20;
export const FRIEND_TRUTH = 100, FRIEND_DARE = 150, FRIEND_CHICKEN = -20, FRIEND_SKIPS = 3;
export const FRIEND_TIMES = { choose: 15, truth: 60, dare: 90, vote: 15 };

export function hash(...n: number[]) {
  let h = 2166136261;
  for (const v of n) { h ^= v | 0; h = Math.imul(h, 16777619); h ^= h >>> 13; }
  return h >>> 0;
}
export function nextRand(o: { seed: number }) {
  o.seed = (o.seed + 0x6d2b79f5) >>> 0;
  let t = o.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export function rng(seed: number) { const o = { seed: seed >>> 0 }; return () => nextRand(o); }

// ---------------------------------------------------------------- levels

export type Goal = 'dares' | 'streak' | 'score' | 'boss';
export type ChType = 'spot' | 'memory' | 'quick' | 'reaction' | 'scramble';
export const CH_TYPES: ChType[] = ['spot', 'memory', 'quick', 'reaction', 'scramble'];
export interface LevelConfig {
  level: number; goal: Goal; tough: boolean; superTough: boolean; breather: boolean; eased: boolean;
  n: number;          // spins in the level
  mine: number;       // how many of them land on you
  bots: number;
  hearts: number; skips: number;
  need: number;       // DARES: dares to complete · STREAK: in a row
  target: number;     // SCORE goal
  t: number;          // difficulty 0–1 (challenge sizes)
  types: ChType[];    // challenge kinds this level can deal
  botSkill: number;
  friends?: boolean; mode?: Mode;
  /** solo: whose levels these are (missing = Fun + Family, the original levels) */
  pack?: SoloPack;
}

/** `pack`: each solo pack has its own 10,000 levels — the same difficulty curve with its own goals and bots (Fun + Family keeps the original levels). */
export function levelConfig(level: number, pack: SoloPack = 'mixed'): LevelConfig {
  const L = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  const salt = PACK_SALT[pack] ?? 0;
  const t = Math.min(1, Math.log10(L) / 4);
  const superTough = L % 50 === 0, tough = !superTough && L % 10 === 0, breather = !tough && !superTough && L % 5 === 0 && L > 5;
  const eased = (EASED[pack] ?? EASED.mixed).has(L);
  const r = rng(hash(L, 3301 + salt));
  let goal: Goal = 'dares';
  if (superTough) goal = 'boss';
  else if (L >= 4 && !breather) { const x = r(); goal = x < 0.4 ? 'dares' : x < 0.65 ? 'streak' : 'score'; }
  const mine = goal === 'boss' ? 8 : L <= 10 ? 4 : t > 0.5 ? 7 : 6;
  const bots = goal === 'boss' ? 2 : Math.min(4, 2 + Math.floor(t * 3));
  const n = mine * 2 + (goal === 'boss' ? 0 : bots - 1);
  // challenge kinds unlock one by one
  const types: ChType[] = ['spot', 'memory', ...(L >= 3 ? ['quick' as ChType] : []), ...(L >= 6 ? ['reaction' as ChType] : []), ...(L >= 9 ? ['scramble' as ChType] : [])];
  let hearts = tough || superTough ? 2 : 3, skips = L <= 3 ? 3 : 2;
  let need = goal === 'dares' ? Math.max(2, Math.round(mine * (0.5 + 0.1 * t))) : goal === 'streak' ? Math.min(mine, 2 + Math.round(2 * t) + (tough ? 1 : 0)) : 0;
  if (L <= 3) need = 2;
  let target = goal === 'score' ? Math.round((mine * (72 + 18 * t)) / 50) * 50 : 0;
  let botSkill = 0.5 + 0.3 * t + (tough ? 0.04 : 0) + (goal === 'boss' ? 0.1 : 0) - (breather ? 0.08 : 0);
  let tt = Math.min(1, t + (tough ? 0.08 : 0) + (superTough ? 0.1 : 0) - (breather ? 0.12 : 0));
  if (eased) { hearts += 1; skips += 1; need = Math.max(need ? 1 : 0, need - 1); target = Math.round((target * 0.65) / 50) * 50; botSkill -= 0.15; tt = Math.max(0, tt - 0.12); }
  const cfg: LevelConfig = { level: L, goal, tough, superTough, breather, eased, n, mine, bots, hearts, skips, need, target, t: Math.max(0, tt), types, botSkill: Math.max(0.3, Math.min(0.92, botSkill)) };
  if (salt) cfg.pack = pack;
  return cfg;
}

export const GOAL_TEXT: Record<Goal, (c: LevelConfig) => string> = {
  dares: (c) => `Complete ${c.need} dares`,
  streak: (c) => `Complete ${c.need} dares in a row`,
  score: (c) => `Score ${c.target.toLocaleString('en-IN')} points in ${c.mine} turns`,
  boss: () => 'Out-score the Dare Devil over 8 turns each',
};

// ---------------------------------------------------------------- challenges

export interface QuickQ { q: string; opts: string[]; ans: number }
export interface Challenge {
  type: ChType;
  t: number;          // seconds since the challenge started (negative = 3-2-1 intro)
  limit: number;
  done: boolean; ok: boolean; bonus: number;
  // spot: one grid per round, odds[k] is the odd emoji's place in grids[k]
  grids?: string[][]; odds?: number[]; gi?: number; misses?: number;
  // memory
  seq?: string[]; options?: string[]; showFor?: number; picks?: number[];
  // quick
  qs?: QuickQ[]; qi?: number;
  // reaction
  rounds?: number; greenAt?: number; times?: number[]; maxMs?: number; early?: boolean;
  // scramble
  word?: string; letters?: string[]; slots?: number[];
}

/** Seconds a wrong tap costs in Spot the odd one. */
export const SPOT_MISS_COST = 1;

function shuffled<T>(a: T[], r: () => number): T[] { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }

/** A fresh challenge of `type` for difficulty `t` (0–1). */
export function makeChallenge(type: ChType, t: number, r: () => number): Challenge {
  const base = { type, t: -CH_INTRO, done: false, ok: false, bonus: 0 };
  if (type === 'spot') {
    // Grids grow 9 → 12 → 16 with difficulty; look-alike pairs come in as it gets harder.
    const rounds = 3 + Math.round(2 * t), size = t < 0.3 ? 9 : t < 0.65 ? 12 : 16;
    const grids: string[][] = [], odds: number[] = [];
    for (let k = 0; k < rounds; k++) {
      let main: string, odd: string;
      if (r() < 0.25 + 0.6 * t) { const p = SPOT_PAIRS[Math.floor(r() * SPOT_PAIRS.length)]; [main, odd] = r() < 0.5 ? [p[0], p[1]] : [p[1], p[0]]; }
      else { main = MEMORY_EMOJIS[Math.floor(r() * MEMORY_EMOJIS.length)]; do { odd = MEMORY_EMOJIS[Math.floor(r() * MEMORY_EMOJIS.length)]; } while (odd === main); }
      const at = Math.floor(r() * size);
      grids.push(Array.from({ length: size }, (_, i) => (i === at ? odd : main))); odds.push(at);
    }
    return { ...base, limit: Math.round(rounds * (3.6 - 1.0 * t) * 10) / 10 + 1, grids, odds, gi: 0, misses: 0 };
  }
  if (type === 'memory') {
    const k = Math.min(7, 3 + Math.round(3.5 * t));
    const seq = Array.from({ length: k }, () => MEMORY_EMOJIS[Math.floor(r() * MEMORY_EMOJIS.length)]);
    const extra = shuffled(MEMORY_EMOJIS.filter((e) => !seq.includes(e)), r).slice(0, Math.max(2, 8 - new Set(seq).size));
    const options = shuffled([...new Set(seq), ...extra], r);
    const showFor = 0.9 * k + 0.6;
    return { ...base, limit: showFor + 4 + k * 1.2, seq, options, showFor, picks: [] };
  }
  if (type === 'quick') {
    const rounds = 3 + Math.round(2 * t), qs: QuickQ[] = [];
    for (let i = 0; i < rounds; i++) {
      if (r() < 0.55) {
        const big = 5 + Math.round(15 * t), op = r() < 0.5 + 0.2 * t ? (r() < 0.5 ? '×' : '−') : '+';
        let a = 2 + Math.floor(r() * big), b = 2 + Math.floor(r() * big);
        if (op === '×') { a = 2 + Math.floor(r() * (4 + 6 * t)); b = 2 + Math.floor(r() * (5 + 7 * t)); }
        if (op === '−' && b > a) [a, b] = [b, a];
        const v = op === '+' ? a + b : op === '−' ? a - b : a * b;
        const opts = new Set<number>([v]);
        while (opts.size < 4) { const d = 1 + Math.floor(r() * 5); opts.add(r() < 0.5 ? v + d : Math.max(0, v - d)); }
        const list = shuffled([...opts], r);
        qs.push({ q: `${a} ${op} ${b} = ?`, opts: list.map(String), ans: list.indexOf(v) });
      } else {
        const gi = Math.floor(r() * GROUPS.length); let go = Math.floor(r() * GROUPS.length); if (go === gi) go = (go + 1) % GROUPS.length;
        const three = shuffled(GROUPS[gi], r).slice(0, 3), odd = GROUPS[go][Math.floor(r() * GROUPS[go].length)];
        const list = shuffled([...three, odd], r);
        qs.push({ q: 'Tap the odd one out', opts: list, ans: list.indexOf(odd) });
      }
    }
    return { ...base, limit: Math.round(rounds * (4.6 - 1.6 * t) * 10) / 10, qs, qi: 0 };
  }
  if (type === 'reaction') return { ...base, limit: 14, rounds: 3, times: [], maxMs: Math.round(700 - 200 * t), greenAt: 1 + r() * 2, early: false };
  // scramble
  const maxLen = Math.round(5 + 5 * t), pool = WORDS.filter((w) => w.length <= maxLen && w.length >= Math.min(maxLen, 5 + Math.round(3 * t)) - 1);
  const word = (pool.length ? pool : WORDS)[Math.floor(r() * (pool.length || WORDS.length))];
  let letters = shuffled(word.split(''), r);
  if (letters.join('') === word) letters = [...letters.slice(1), letters[0]];
  return { ...base, limit: Math.round(10 + word.length * (2.4 - 1.1 * t)), word, letters, slots: [] };
}

function finishCh(c: Challenge, ok: boolean) {
  if (c.done) return;
  c.done = true; c.ok = ok;
  if (!ok) { c.bonus = 0; return; }
  const left = Math.max(0, 1 - Math.max(0, c.t) / c.limit);
  if (c.type === 'reaction') { const avg = c.times!.reduce((a, x) => a + x, 0) / c.times!.length; c.bonus = Math.round(DARE_BONUS * Math.max(0, 1 - avg / c.maxMs!)); }
  else c.bonus = Math.round(DARE_BONUS * left);
}

/** Tap the reaction light. */
export function chTap(c: Challenge) {
  if (c.done || c.t < 0) return false;
  if (c.type === 'reaction') {
    if (c.t < c.greenAt!) { c.early = true; finishCh(c, false); return true; }
    const ms = Math.round((c.t - c.greenAt!) * 1000);
    c.times!.push(ms);
    if (ms > c.maxMs!) { finishCh(c, false); return true; }
    if (c.times!.length >= c.rounds!) finishCh(c, true);
    else c.greenAt = c.t + 1 + ((c.times!.length * 0.37 + ms / 997) % 1.5); // next light: 1–2.5 s later
    return true;
  }
  return false;
}
/** Pick option `i` (memory / quick / spot: the grid cell). */
export function chPick(c: Challenge, i: number) {
  if (c.done || c.t < 0) return false;
  if (c.type === 'memory') {
    if (c.t < c.showFor!) return false;
    const want = c.seq![c.picks!.length];
    c.picks!.push(i);
    if (c.options![i] !== want) finishCh(c, false);
    else if (c.picks!.length >= c.seq!.length) finishCh(c, true);
    return true;
  }
  if (c.type === 'spot') {
    // A wrong cell costs a second (like a wrong word in scramble, you keep trying while time lasts).
    if (i !== c.odds![c.gi!]) { c.misses = (c.misses ?? 0) + 1; c.t = Math.min(c.limit, c.t + SPOT_MISS_COST); if (c.t >= c.limit) finishCh(c, false); return true; }
    c.gi!++;
    if (c.gi! >= c.grids!.length) finishCh(c, true);
    return true;
  }
  if (c.type === 'quick') {
    const q = c.qs![c.qi!];
    if (i !== q.ans) { finishCh(c, false); return true; }
    c.qi!++;
    if (c.qi! >= c.qs!.length) finishCh(c, true);
    return true;
  }
  return false;
}
/** Scramble: tap letter tile `i` (or a filled slot to undo with `undo`). */
export function chLetter(c: Challenge, i: number, undo = false) {
  if (c.done || c.t < 0 || c.type !== 'scramble') return false;
  if (undo) { const k = c.slots!.indexOf(i); if (k < 0) return false; c.slots!.splice(k); return true; }
  if (c.slots!.includes(i)) return false;
  c.slots!.push(i);
  if (c.slots!.length === c.word!.length) {
    if (c.slots!.map((k) => c.letters![k]).join('') === c.word) finishCh(c, true);
    else c.slots = []; // wrong word: tiles go back, keep trying while time lasts
  }
  return true;
}
/** Move a challenge's clock on. */
export function chTick(c: Challenge, dt: number) {
  if (c.done) return;
  c.t += dt;
  if (c.t < 0) return;
  if (c.type === 'reaction' && c.t - c.greenAt! > c.maxMs! / 1000) { c.times!.push(Math.round((c.t - c.greenAt!) * 1000)); finishCh(c, false); return; }
  if (c.t >= c.limit) finishCh(c, false);
}

// ---------------------------------------------------------------- state

export interface Player {
  name: string; bot: boolean; score: number;
  done: number;        // dares completed
  truths: number;
  failed: number;
  streak: number; best: number;
  picked: number;      // times the bottle chose them
  skipsLeft: number;
  gained: number;
  skill: number;
  left?: boolean;
}
export interface Shown { id: number; kind: Kind; spice: 1 | 2; text: string }
export type Phase = 'spin' | 'choose' | 'truth' | 'dare' | 'do' | 'vote' | 'result' | 'won' | 'lost' | 'over';
export type Ev =
  | { k: 'spin'; who: number; turn: number }
  | { k: 'chose'; who: number; kind: Kind }
  | { k: 'vote'; p: number }
  | { k: 'result'; who: number; kind: Kind; ok: boolean; chicken: boolean; gained: number; yes?: number; no?: number }
  | { k: 'heart'; left: number }
  | { k: 'goal' }
  | { k: 'won' } | { k: 'lost' } | { k: 'over'; winners: number[] };

export interface State {
  level: number; cfg: LevelConfig; seed: number;
  pack?: SoloPack;       // solo: which pack the truths come from (missing = Fun + Family)
  phase: Phase; t: number; limit: number;
  turn: number;          // spins so far (this one included)
  order: number[];       // solo: who each spin lands on
  who: number; prev: number;
  kind: Kind | null;
  prompt: Shown | null;  // truth (solo) or the friends prompt
  ch: Challenge | null;  // your dare (solo)
  votes: number[];       // friends: -1 none, 0 👎, 1 👍
  used: number[];        // prompt ids already shown
  hearts: number; skips: number; lifeTurns: number;
  goalHit: boolean;
  players: Player[];
  events: Ev[];
}

const BOTS = ['Daredevil Deepu', 'Bindaas Bunty', 'Masti Mona', 'Josh Jaggu', 'Pataka Priyanka', 'Tufaan Tinku', 'Jhakaas Jyothi', 'Chill Chintu', 'Rapid Rani', 'Dhamaka Dev', 'Sassy Sanju', 'Tadka Tanu'];
export const BOSS_NAMES = ['The Dare Devil', 'Baahu-Dare-li', 'Captain Chicken-Never', 'Queen of Dares', 'Ustad Ultimate'];
export function botNames(cfg: LevelConfig): string[] {
  const out: string[] = [];
  if (cfg.goal === 'boss') out.push(BOSS_NAMES[Math.floor(cfg.level / 50) % BOSS_NAMES.length]);
  const s = hash(cfg.level, 515 + (PACK_SALT[cfg.pack ?? 'mixed'] ?? 0)) % BOTS.length;
  for (let i = 0; out.length < cfg.bots; i++) out.push(BOTS[(s + i * 5) % BOTS.length]);
  return out;
}
function newPlayer(name: string, bot: boolean, skill = 0, skips = 0): Player {
  return { name, bot, score: 0, done: 0, truths: 0, failed: 0, streak: 0, best: 0, picked: 0, skipsLeft: skips, gained: 0, skill };
}
const rand = (s: State) => { const o = { seed: s.seed }; const v = nextRand(o); s.seed = o.seed; return v; };
const live = (s: State) => s.players.map((p, i) => ({ p, i })).filter((x) => !x.p.left);

/** Which prompts a solo game uses for truths: "mixed" = Fun + Family (the default), or one pack. Couples is only offered to 18+ accounts (the screen asks the server). */
export type SoloPack = 'mixed' | Mode;
export const SOLO_PACKS: SoloPack[] = ['mixed', 'fun', 'friends', 'family', 'couples'];
/** Mixed into a level's seeds so each pack gets its own goals, bots and spins (0 = the original levels). */
export const PACK_SALT: Record<SoloPack, number> = { mixed: 0, fun: 1117, friends: 2237, family: 3347, couples: 4457 };
/** Truths for solo play (the default mix: Fun + Family). */
export function soloTruths(bank: P[]) { return bank.filter((p) => p.kind === 'T' && (p.mode === 'fun' || p.mode === 'family')); }

function blank(level: number, cfg: LevelConfig, seed: number, players: Player[]): State {
  return { level, cfg, seed, phase: 'spin', t: 0, limit: SPIN_TIME, turn: 0, order: [], who: -1, prev: -1, kind: null, prompt: null, ch: null, votes: [], used: [],
    hearts: cfg.hearts, skips: cfg.skips, lifeTurns: 0, goalHit: false, players, events: [] };
}

/** A fresh solo level. */
export function newGame(level: number, attempt: number, you = 'You', pack: SoloPack = 'mixed'): State {
  const cfg = levelConfig(level, pack);
  const seed = hash(level, attempt, 4049 + (PACK_SALT[pack] ?? 0));
  const names = botNames(cfg);
  const players = [newPlayer(you, false), ...names.map((n, i) => newPlayer(n, true, Math.min(0.95, cfg.botSkill + (cfg.goal === 'boss' && i === 0 ? (cfg.eased ? 0.05 : 0.1) : 0) - i * 0.03)))];
  const s = blank(cfg.level, cfg, hash(seed, 3), players);
  if (pack !== 'mixed') s.pack = pack;
  // who each spin lands on: you exactly `mine` times, never twice in a row; bots take turns in between
  const r = rng(hash(seed, 7)), n = cfg.n, slots = new Set<number>();
  const step = n / cfg.mine;
  for (let k = 0; k < cfg.mine; k++) slots.add(Math.min(n - 1, Math.floor(k * step + r() * Math.max(1, step - 1))));
  let b = 0;
  for (let k = 0; k < n; k++) s.order.push(slots.has(k) ? 0 : 1 + (b++ % cfg.bots));
  startSpin(s);
  return s;
}

/** A friends-room game: `rounds` spins, prompts from `mode`. */
export function newFriendsGame(names: string[], seed: number, rounds = 10, mode: Mode = 'fun'): State {
  const b = levelConfig(1);
  const cfg: LevelConfig = { ...b, goal: 'score', n: rounds, mine: 0, bots: 0, hearts: 0, skips: 0, need: 0, target: 0, friends: true, mode };
  const s = blank(0, cfg, hash(seed, 3), names.map((n) => newPlayer(n, false, 0, FRIEND_SKIPS)));
  startSpin(s);
  return s;
}

function startSpin(s: State) {
  s.turn++;
  s.phase = 'spin'; s.t = 0; s.limit = SPIN_TIME; s.kind = null; s.prompt = null; s.ch = null; s.votes = s.players.map(() => -1);
  for (const p of s.players) p.gained = 0;
  let who: number;
  if (s.cfg.friends) {
    const L = live(s), fewest = Math.min(...L.map((x) => x.p.picked));
    let pool = L.filter((x) => x.p.picked === fewest && x.i !== s.who);
    if (!pool.length) pool = L.filter((x) => x.i !== s.who);
    if (!pool.length) pool = L;
    who = pool[Math.floor(rand(s) * pool.length)].i;
  } else who = s.order[s.turn - 1] ?? 0;
  s.prev = s.who; s.who = who;
  s.players[who].picked++;
  s.events.push({ k: 'spin', who, turn: s.turn });
}

/** Pick a prompt the room hasn't had: friends mode = room's mode; solo truths = the chosen pack (default Fun + Family). Early spins prefer mild ones. */
function pickPrompt(s: State, bank: P[], kind: Kind): Shown | null {
  const mild = s.cfg.friends ? s.turn <= Math.ceil(s.cfg.n / 3) : true;
  const solo = s.pack ?? 'mixed';
  const list = bank.filter((p) => p.kind === kind && (s.cfg.friends ? p.mode === s.cfg.mode : solo === 'mixed' ? p.mode === 'fun' || p.mode === 'family' : p.mode === solo));
  if (!list.length) return null;
  const used = new Set(s.used);
  let pool = list.filter((p) => !used.has(p.id) && (!mild || p.spice === 1));
  if (!pool.length) pool = list.filter((p) => !used.has(p.id));
  if (!pool.length) pool = list;
  const p = pool[Math.floor(rand(s) * pool.length)];
  s.used.push(p.id); if (s.used.length > 400) s.used.shift();
  return { id: p.id, kind: p.kind, spice: p.spice, text: p.text };
}

/** The picked player chooses truth or dare. Solo truths and friends prompts come from `bank`. */
export function choose(s: State, p: number, kind: Kind, bank: P[]): boolean {
  if (s.phase !== 'choose' || p !== s.who || s.players[p]?.left) return false;
  s.kind = kind;
  s.events.push({ k: 'chose', who: p, kind });
  if (s.cfg.friends) {
    s.prompt = pickPrompt(s, bank, kind);
    s.phase = 'do'; s.t = 0; s.limit = kind === 'T' ? FRIEND_TIMES.truth : FRIEND_TIMES.dare;
  } else if (kind === 'T') {
    s.prompt = pickPrompt(s, bank, 'T');
    s.phase = 'truth'; s.t = 0; s.limit = 30;
  } else {
    const r = () => rand(s);
    const type = s.cfg.types[Math.floor(r() * s.cfg.types.length)];
    s.ch = makeChallenge(type, s.cfg.t, r);
    s.phase = 'dare'; s.t = 0; s.limit = s.ch.limit + CH_INTRO;
  }
  return true;
}

/** Solo: you answered the truth. Friends: the picked player says they've done it (→ vote). */
export function done(s: State, p: number): boolean {
  if (p !== s.who) return false;
  if (!s.cfg.friends && s.phase === 'truth') { settle(s, true, false); return true; }
  if (s.cfg.friends && s.phase === 'do') {
    if (live(s).length <= 1) { settle(s, true, false); return true; }
    s.phase = 'vote'; s.t = 0; s.limit = FRIEND_TIMES.vote; s.votes = s.players.map(() => -1);
    return true;
  }
  return false;
}

/** Chicken out (skip). Solo: uses a skip, no heart lost. */
export function chicken(s: State, p: number): boolean {
  if (p !== s.who) return false;
  if (!(s.phase === 'truth' || s.phase === 'dare' || s.phase === 'do' || s.phase === 'choose')) return false;
  if (!s.cfg.friends && s.skips <= 0) return false;
  if (!s.cfg.friends) s.skips--; else s.players[p].skipsLeft = Math.max(0, s.players[p].skipsLeft - 1);
  settle(s, false, true);
  return true;
}

/** Friends: a vote on whether the truth/dare counts (not by the player themself). */
export function castVote(s: State, p: number, yes: boolean): boolean {
  if (s.phase !== 'vote' || p === s.who || s.players[p]?.left || s.votes[p] !== -1) return false;
  s.votes[p] = yes ? 1 : 0;
  s.events.push({ k: 'vote', p });
  if (live(s).every(({ i }) => i === s.who || s.votes[i] !== -1)) closeVote(s);
  return true;
}
function closeVote(s: State) {
  const yes = s.votes.filter((v, i) => v === 1 && !s.players[i].left).length, no = s.votes.filter((v, i) => v === 0 && !s.players[i].left).length;
  settle(s, yes >= no, false, yes, no);
}

/** Close the turn: points, hearts, streaks; → RESULT. */
function settle(s: State, ok: boolean, chickenOut: boolean, yes?: number, no?: number) {
  const pl = s.players[s.who], kind = s.kind ?? 'T';
  let gained = 0;
  if (chickenOut) { gained = s.cfg.friends ? FRIEND_CHICKEN : CHICKEN_PTS; pl.streak = 0; }
  else if (ok) {
    if (kind === 'D') { pl.done++; pl.streak++; pl.best = Math.max(pl.best, pl.streak); } else pl.truths++;
    gained = s.cfg.friends ? (kind === 'D' ? FRIEND_DARE : FRIEND_TRUTH) : kind === 'D' ? DARE_PTS + (s.ch?.bonus ?? 0) : TRUTH_PTS;
  } else {
    if (kind === 'D') { pl.failed++; pl.streak = 0; }
    if (!s.cfg.friends && !pl.bot && kind === 'D') { s.hearts--; s.events.push({ k: 'heart', left: s.hearts }); }
  }
  pl.gained = gained; pl.score = Math.max(0, pl.score + gained);
  s.events.push({ k: 'result', who: s.who, kind, ok: ok && !chickenOut, chicken: chickenOut, gained, ...(yes !== undefined ? { yes, no } : {}) });
  if (!s.cfg.friends && !s.goalHit && s.who === 0) {
    const you = s.players[0];
    if ((s.cfg.goal === 'dares' && you.done >= s.cfg.need) || (s.cfg.goal === 'streak' && you.best >= s.cfg.need)) { s.goalHit = true; s.events.push({ k: 'goal' }); }
  }
  s.phase = 'result'; s.t = 0; s.limit = RESULT_TIME;
}

/** Bots take their turn: dare 65% of the time, succeed by skill. */
function botTurn(s: State) {
  const b = s.players[s.who];
  const kind: Kind = rand(s) < 0.65 ? 'D' : 'T';
  s.kind = kind;
  s.events.push({ k: 'chose', who: s.who, kind });
  if (kind === 'D') {
    const ok = rand(s) < b.skill;
    s.ch = null;
    settleBot(s, ok);
  } else settleBot(s, true);
}
function settleBot(s: State, ok: boolean) {
  const b = s.players[s.who], kind = s.kind!;
  let gained = 0;
  if (ok) { if (kind === 'D') { b.done++; b.streak++; b.best = Math.max(b.best, b.streak); gained = DARE_PTS + Math.round(rand(s) * DARE_BONUS * b.skill); } else { b.truths++; gained = TRUTH_PTS; } }
  else { b.failed++; b.streak = 0; }
  b.gained = gained; b.score += gained;
  s.events.push({ k: 'result', who: s.who, kind, ok, chicken: false, gained });
  s.phase = 'result'; s.t = 0; s.limit = RESULT_TIME + 0.6;
}

function verdict(s: State): Phase | null {
  const c = s.cfg, you = s.players[0];
  const done = s.turn >= c.n;
  if (c.friends) return done || live(s).length < 2 ? 'over' : null;
  if (s.hearts <= 0) return 'lost';
  if (s.goalHit) return 'won';
  const myLeft = s.order.slice(s.turn).filter((x) => x === 0).length;
  if (c.goal === 'dares' && you.done + myLeft < c.need) return 'lost';
  if (c.goal === 'streak' && Math.max(you.best, you.streak + myLeft) < c.need) return 'lost';
  if (!done) return null;
  if (c.goal === 'score') return you.score >= c.target ? 'won' : 'lost';
  if (c.goal === 'boss') return you.score > s.players[1].score ? 'won' : 'lost';
  return 'lost';
}

/** Move time on by `dt` seconds: spins end, bots play, timers run out. `bank` gives a truth to a player who didn't choose in time. */
export function tick(s: State, dt: number, bank: P[] = []) {
  if (s.phase === 'won' || s.phase === 'lost' || s.phase === 'over') return;
  s.t += dt;
  if (s.phase === 'dare' && s.ch) {
    chTick(s.ch, dt);
    if (s.ch.done) settle(s, s.ch.ok, false);
    return;
  }
  if (s.t < s.limit) return;
  switch (s.phase) {
    case 'spin':
      if (s.players[s.who].bot) botTurn(s);
      else { s.phase = 'choose'; s.t = 0; s.limit = s.cfg.friends ? FRIEND_TIMES.choose : 12; }
      break;
    case 'choose': // ran out of time: it's a truth
      s.phase = 'choose'; s.t = 0;
      choose(s, s.who, 'T', bank);
      break;
    case 'truth': settle(s, false, false); break;          // didn't answer in time: no points
    case 'do': done(s, s.who); if ((s.phase as Phase) === 'do') settle(s, true, false); break; // time's up: go to the vote
    case 'vote': closeVote(s); break;
    case 'result': {
      const v = verdict(s);
      if (v) end(s, v); else startSpin(s);
      break;
    }
  }
}
/** Friends rooms: someone left — skip waiting for them. */
export function checkLeft(s: State) {
  if (s.phase === 'won' || s.phase === 'over') return;
  if (live(s).length < 2) { end(s, 'over'); return; }
  if (s.players[s.who]?.left && (s.phase === 'choose' || s.phase === 'do' || s.phase === 'vote')) { s.phase = 'result'; s.t = 0; s.limit = 0.5; return; }
  if (s.phase === 'vote' && live(s).every(({ i }) => i === s.who || s.votes[i] !== -1)) closeVote(s);
}

function end(s: State, v: Phase) {
  s.phase = v;
  if (v === 'over') {
    const top = Math.max(...s.players.filter((p) => !p.left).map((p) => p.score));
    s.events.push({ k: 'over', winners: s.players.map((p, i) => (!p.left && p.score === top ? i : -1)).filter((i) => i >= 0) });
  } else s.events.push({ k: v === 'won' ? 'won' : 'lost' });
}

// ---------------------------------------------------------------- results

export function starsFor(s: State): number {
  if (s.phase !== 'won') return 0;
  const you = s.players[0];
  return you.failed === 0 && s.skips >= s.cfg.skips ? 3 : you.failed <= 1 ? 2 : 1;
}
export const scoreOf = (s: State) => s.players[0].score;
export const places = (s: State) => s.players.map((p) => 1 + s.players.filter((o) => o.score > p.score).length);
