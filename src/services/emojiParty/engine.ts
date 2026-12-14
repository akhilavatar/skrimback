// COPY of the phone app's src/lib/emoji/engine.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Emoji Guess rooms.
/**
 * Emoji Guess — 10,000 levels of emoji puzzles, plus friends rooms. Pure
 * logic: the whole state is plain JSON, so a half-played level can be
 * saved and continued, and the server runs online rooms with a copy.
 *
 * Each puzzle shows an emoji clue; you spell the answer by tapping letter
 * tiles into slots (one row of slots per word). Harder levels bring harder
 * puzzles, longer answers, more decoy letters and less time.
 * Points: 100 + 8 per letter + up to 100 for speed, minus lifelines used.
 * Goals: SOLVE (get through the level before your hearts run out — a
 * timed-out or given-up puzzle costs a heart), SCORE a target, RACE a rival
 * (whoever solves first takes the puzzle; finish with more points), BOSS
 * (every 50th level: race the boss over 10 puzzles). t = log10(level)/4;
 * tough every 10th, breather on 5s.
 * Lifelines (counts per level, unlocked as you go): 💡 hint line, reveal a
 * letter, remove the decoys. Shuffling the tiles is always free.
 */
import type { Cat, P } from './bank.js';
import { squash } from './text.js';
import { EASED_LEVELS } from './levelFixes.js';

export const MAX_LEVEL = 10_000;
const EASED = new Set(EASED_LEVELS);
export const REVEAL_TIME = 2.6;  // seconds the answer stays on screen
export const ASK_DELAY = 0.8;    // seconds before the timer starts on a new puzzle
export const WRONG_PENALTY = 3;  // seconds lost for a wrong full answer
export const MAX_TILES = 28;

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

// ---------------------------------------------------------------- themes

export interface Theme { id: string; name: string; icon: string; cats: Cat[]; hue: number }
export const THEMES: Theme[] = [
  { id: 'mixed', name: 'Mixed Bag', icon: '🎲', cats: [], hue: 45 },
  { id: 'filmy', name: 'Filmy Night', icon: '🎬', cats: ['tollywood', 'bollywood', 'south', 'hollywood', 'songs'], hue: 330 },
  { id: 'desi', name: 'Desi Darshan', icon: '🪔', cats: ['india', 'culture', 'food', 'places'], hue: 25 },
  { id: 'words', name: 'Word Play', icon: '🔤', cats: ['phrases', 'words', 'kids', 'jobs'], hue: 200 },
  { id: 'playground', name: 'Playground', icon: '🧸', cats: ['kids', 'count', 'colours', 'groups', 'maths'], hue: 140 },
  { id: 'world', name: 'World Tour', icon: '🌍', cats: ['places', 'brands', 'people', 'hollywood'], hue: 215 },
  { id: 'nature', name: 'Wild Side', icon: '🌿', cats: ['nature', 'food', 'kids', 'groups'], hue: 110 },
  { id: 'stadium', name: 'Stadium', icon: '🏏', cats: ['sports', 'people', 'brands'], hue: 160 },
  { id: 'cinema', name: 'Cinema Hall', icon: '🍿', cats: ['tollywood', 'south', 'bollywood', 'people'], hue: 280 },
];
export const themeById = (id: string) => THEMES.find((x) => x.id === id) ?? THEMES[0];

// ---------------------------------------------------------------- levels

export type Goal = 'solve' | 'score' | 'race' | 'boss';
export interface LevelConfig {
  level: number; goal: Goal; tough: boolean; superTough: boolean; breather: boolean; eased: boolean;
  n: number;             // puzzles in the level
  time: number;          // base seconds per puzzle (+1.5 s a letter past 6)
  maxLen: number;        // longest answer (letters, no spaces)
  decoys: number;        // extra letters among the tiles
  mix: [number, number, number]; // share of easy / medium / hard puzzles
  theme: string;
  hearts: number; target: number;
  rivalSkill: number;    // rival's chance of solving a medium puzzle
  rivalSpeed: number;    // rival solves around this share of the time
  hints: number; reveals: number; removes: number;
  friends?: boolean;
}

export function levelConfig(level: number): LevelConfig {
  const L = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  const t = Math.min(1, Math.log10(L) / 4);
  const superTough = L % 50 === 0, tough = !superTough && L % 10 === 0, breather = !tough && !superTough && L % 5 === 0 && L > 5;
  const eased = EASED.has(L);
  const r = rng(hash(L, 4241));
  let goal: Goal = 'solve';
  if (superTough) goal = 'boss';
  else if (L >= 4 && !breather) {
    const roll = r();
    goal = roll < 0.45 ? 'solve' : roll < 0.72 ? 'race' : 'score';
    if (L < 8 && goal === 'race') goal = 'solve';
  }
  const n = goal === 'boss' ? 10 : L <= 10 ? 5 : t > 0.5 ? 7 : 6;
  let time = Math.round(46 - 20 * t);
  if (tough) time -= 3;
  if (goal === 'boss') time -= 2;
  if (L <= 3) time = 50;
  let maxLen = Math.round(8 + 16 * t) + (tough || superTough ? 2 : 0);
  if (breather) maxLen = Math.min(maxLen, 10);
  let decoys = Math.min(10, Math.round(2 + 7 * t) + (tough || superTough ? 2 : 0));
  if (breather) decoys = Math.max(2, decoys - 3);
  let mix: [number, number, number] = [0.8 - 0.5 * t, 0.18 + 0.25 * t, 0.02 + 0.25 * t];
  if (breather) mix = [0.9, 0.1, 0];
  if (L <= 3) { mix = [1, 0, 0]; maxLen = 7; decoys = 2; }
  const themeIdx = breather || goal === 'boss' || L <= 3 ? (L <= 3 ? 4 : 0) : 1 + (hash(L, 77) % (THEMES.length - 1));
  let hearts = tough ? 2 : 3;
  let target = Math.round((n * (165 + 85 * t)) / 50) * 50;
  let rivalSkill = 0.45 + 0.36 * t + (tough ? 0.05 : 0) + (goal === 'boss' ? 0.08 : 0) - (breather ? 0.1 : 0);
  let hints = L <= 3 ? 3 : 2;
  if (eased) { hearts += 1; target = Math.round((target * 0.62) / 50) * 50; rivalSkill -= 0.18; time += 8; decoys = Math.max(1, decoys - 2); hints += 1; }
  return {
    level: L, goal, tough, superTough, breather, eased, n, time, maxLen, decoys, mix,
    theme: THEMES[themeIdx].id, hearts, target,
    rivalSkill: Math.max(0.2, Math.min(0.88, rivalSkill)), rivalSpeed: 0.7 - 0.25 * t,
    hints, reveals: L >= 6 ? (tough ? 1 : 2) : 0, removes: L >= 12 ? 1 : 0,
  };
}

export const GOAL_TEXT: Record<Goal, (c: LevelConfig) => string> = {
  solve: (c) => `Solve the puzzles — ${c.hearts} misses and you're out`,
  score: (c) => `Score ${c.target.toLocaleString('en-IN')} points in ${c.n} puzzles`,
  race: (c) => `Race the rival over ${c.n} puzzles — first to solve takes it`,
  boss: () => 'Beat the Emoji Boss over 10 puzzles',
};

// ---------------------------------------------------------------- picking puzzles

interface PoolIndex { all: P[]; by: Map<string, P[]> }
const POOLS = new WeakMap<P[], PoolIndex>();
function poolIndex(bank: P[]): PoolIndex {
  let p = POOLS.get(bank);
  if (p) return p;
  const by = new Map<string, P[]>();
  for (const q of bank) { const k = `${q.cat}/${q.d}`; let a = by.get(k); if (!a) by.set(k, (a = [])); a.push(q); }
  p = { all: bank, by };
  POOLS.set(bank, p);
  return p;
}
export const letterCount = (a: string) => squash(a).length;

/**
 * `count` puzzles for a level: the theme's categories, the level's mix of
 * easy/medium/hard, answers no longer than the level allows, puzzles this
 * player hasn't seen first, never two from the same category in a row.
 */
export function pickPuzzles(bank: P[], cfg: LevelConfig, seed: number, count: number, seen?: Set<number>): P[] {
  const idx = poolIndex(bank), r = rng(seed);
  const theme = themeById(cfg.theme);
  const cats = theme.cats.length ? theme.cats : ([...new Set(bank.map((q) => q.cat))] as Cat[]);
  const out: P[] = [], used = new Set<number>(), usedAns = new Set<string>();
  let lastCat = '';
  for (let i = 0; i < count; i++) {
    const roll = r();
    const d = roll < cfg.mix[0] ? 1 : roll < cfg.mix[0] + cfg.mix[1] ? 2 : 3;
    let found: P | null = null;
    for (let tries = 0; tries < 30 && !found; tries++) {
      const cat = cats[Math.floor(r() * cats.length)];
      if (cat === lastCat && cats.length > 1 && tries < 6) continue;
      const dd = tries < 12 ? d : 1 + ((d + tries) % 3);
      const list = idx.by.get(`${cat}/${dd}`);
      if (!list?.length) continue;
      const start = Math.floor(r() * list.length);
      for (let k = 0; k < list.length && k < 500; k++) {
        const q = list[(start + k) % list.length];
        if (used.has(q.id) || usedAns.has(q.a) || letterCount(q.a) > cfg.maxLen || (seen?.has(q.id) && tries < 20)) continue;
        found = q; break;
      }
    }
    if (!found) {
      const start = Math.floor(r() * idx.all.length);
      for (let k = 0; k < idx.all.length; k++) { const q = idx.all[(start + k) % idx.all.length]; if (!used.has(q.id) && letterCount(q.a) <= cfg.maxLen) { found = q; break; } }
    }
    if (!found) break;
    used.add(found.id); usedAns.add(found.a); lastCat = found.cat; out.push(found);
  }
  return out;
}

// ---------------------------------------------------------------- tiles

const COMMON = 'EEEAAAIIOOTTNNRRSSLLHHDDUCMPGBYKWFV';
/** Letter tiles for an answer: its letters + `decoys` extra ones, shuffled. */
export function makeTiles(ans: string, decoys: number, r: () => number): string[] {
  const letters = squash(ans).split('');
  const extra = Math.max(0, Math.min(decoys, MAX_TILES - letters.length));
  const tiles = [...letters];
  for (let i = 0; i < extra; i++) tiles.push(COMMON[Math.floor(r() * COMMON.length)]);
  for (let i = tiles.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [tiles[i], tiles[j]] = [tiles[j], tiles[i]]; }
  return tiles;
}
/** Word lengths of an answer, e.g. "NAATU NAATU" → [5, 5]. */
export const wordLengths = (a: string) => a.split(' ').map((w) => w.length);

// ---------------------------------------------------------------- state

export interface Player {
  name: string; bot: boolean; score: number; solved: number; streak: number; best: number;
  at: number;       // when they solved this puzzle (seconds), -1 = not yet
  gained: number;   // points from the last puzzle
  planOk: boolean; planAt: number; // rival: will it solve, and when
  left?: boolean;
}
export interface AskedP { id: number; d: 1 | 2 | 3; cat: Cat; e: string; a: string; h: string; tiles: string[] }
export type Phase = 'ask' | 'reveal' | 'won' | 'lost' | 'over';
export type Ev =
  | { k: 'ask'; i: number }
  | { k: 'place'; slot: number } | { k: 'unplace'; slot: number }
  | { k: 'wrong' }
  | { k: 'solved'; p: number; gained: number; first: boolean }
  | { k: 'reveal'; solved: boolean[]; gained: number[]; by: number }  // by = who took it (-1 = nobody)
  | { k: 'heart'; left: number }
  | { k: 'hint' } | { k: 'letter'; slot: number } | { k: 'decoys' } | { k: 'shuffle' }
  | { k: 'streak'; n: number }
  | { k: 'goal' }
  | { k: 'won' } | { k: 'lost' } | { k: 'over'; winners: number[] };

export interface State {
  level: number; cfg: LevelConfig; seed: number;
  ps: AskedP[];          // the level's puzzles
  pi: number;            // puzzle on screen
  phase: Phase;
  t: number;             // seconds into this puzzle (negative = intro)
  rt: number;            // seconds into the reveal
  limit: number;         // seconds for this puzzle
  // your tiles (solo only; friends keep these on their own phone)
  order: number[];       // display order of tiles
  slots: number[];       // tile index in each slot (-1 = empty)
  fixed: boolean[];      // slot filled by "reveal a letter"
  gone: boolean[];       // tiles removed by "remove decoys"
  hintOn: boolean;
  usedHere: { hint: number; letter: number };
  left: { hints: number; reveals: number; removes: number };
  lifelinesUsed: number;
  hearts: number;
  goalHit: boolean;
  players: Player[];
  events: Ev[];
}

const RIVALS = ['Emoji Ammu', 'Smiley Sunny', 'Puzzle Pinky', 'Guessing Guru', 'Chatpati Chitra', 'Tez Tilak', 'Hint Hema', 'Clue Kishan', 'Letter Lalli', 'Speedy Seenu',
  'Pictionary Pooja', 'Word Wizard Vinny', 'Riddle Raju', 'Smart Swathi', 'Tile Tara'];
export const BOSS_NAMES = ['Emoji Emperor', 'Rani of Rebus', 'The Sphinx', 'Captain Clue', 'Badshah of Blanks', 'Mystery Mahesh', 'Queen of Glyphs', 'Lord of Letters'];
export function rivalName(cfg: LevelConfig): string {
  if (cfg.goal === 'boss') return BOSS_NAMES[Math.floor(cfg.level / 50) % BOSS_NAMES.length];
  return RIVALS[hash(cfg.level, 909) % RIVALS.length];
}
function newPlayer(name: string, bot: boolean): Player {
  return { name, bot, score: 0, solved: 0, streak: 0, best: 0, at: -1, gained: 0, planOk: false, planAt: 0 };
}
const rand = (s: State) => { const o = { seed: s.seed }; const v = nextRand(o); s.seed = o.seed; return v; };
export const hasRival = (c: LevelConfig) => c.goal === 'race' || c.goal === 'boss';
export const limitFor = (cfg: LevelConfig, a: string) => cfg.time + Math.max(0, letterCount(a) - 6) * 1.5;

function asked(list: P[], decoys: number, r: () => number): AskedP[] {
  return list.map((q) => ({ id: q.id, d: q.d, cat: q.cat, e: q.e, a: q.a, h: q.h, tiles: makeTiles(q.a, decoys, r) }));
}
function freshTiles(s: State) {
  const p = s.ps[s.pi]; if (!p) return;
  s.order = p.tiles.map((_, i) => i);
  s.slots = new Array(letterCount(p.a)).fill(-1);
  s.fixed = new Array(s.slots.length).fill(false);
  s.gone = new Array(p.tiles.length).fill(false);
  s.hintOn = false; s.usedHere = { hint: 0, letter: 0 };
}

/** A fresh level. `seen` = puzzle ids this player has had before (asked last). */
export function newGame(level: number, attempt: number, bank: P[], seen?: Set<number>, you = 'You'): State {
  const cfg = levelConfig(level);
  const seed = hash(level, attempt, 8117);
  const list = pickPuzzles(bank, cfg, hash(seed, 1), cfg.n, seen);
  const s: State = {
    level: cfg.level, cfg, seed: hash(seed, 3), ps: asked(list, cfg.decoys, rng(hash(seed, 2))),
    pi: 0, phase: 'ask', t: -ASK_DELAY, rt: 0, limit: 0, order: [], slots: [], fixed: [], gone: [], hintOn: false,
    usedHere: { hint: 0, letter: 0 }, left: { hints: cfg.hints, reveals: cfg.reveals, removes: cfg.removes }, lifelinesUsed: 0,
    hearts: cfg.hearts, goalHit: false,
    players: [newPlayer(you, false), ...(hasRival(cfg) ? [newPlayer(rivalName(cfg), true)] : [])],
    events: [],
  };
  startPuzzle(s);
  return s;
}

/** A friends-room game (no rival): everyone gets the same puzzles and tiles. */
export function newFriendsGame(names: string[], seed: number, bank: P[], rounds = 8, theme = 'mixed'): State {
  const base = levelConfig(120);
  const cfg: LevelConfig = { ...base, goal: 'score', n: rounds, time: 45, maxLen: 16, decoys: 5, theme, friends: true, mix: [0.45, 0.4, 0.15], hints: 0, reveals: 0, removes: 0, hearts: 99 };
  const list = pickPuzzles(bank, cfg, hash(seed, 1), rounds);
  const s: State = {
    level: 0, cfg, seed: hash(seed, 3), ps: asked(list, cfg.decoys, rng(hash(seed, 2))),
    pi: 0, phase: 'ask', t: -ASK_DELAY, rt: 0, limit: 0, order: [], slots: [], fixed: [], gone: [], hintOn: false,
    usedHere: { hint: 0, letter: 0 }, left: { hints: 0, reveals: 0, removes: 0 }, lifelinesUsed: 0, hearts: 99, goalHit: false,
    players: names.map((n) => newPlayer(n, false)), events: [],
  };
  startPuzzle(s);
  return s;
}

export const current = (s: State) => s.ps[s.pi];

function startPuzzle(s: State) {
  const p = current(s);
  if (!p) { s.phase = s.cfg.friends ? 'over' : 'lost'; return; }
  s.phase = 'ask'; s.t = -ASK_DELAY; s.rt = 0; s.limit = limitFor(s.cfg, p.a);
  freshTiles(s);
  for (const pl of s.players) { pl.at = -1; pl.gained = 0; }
  planRival(s);
  s.events.push({ k: 'ask', i: s.pi });
}

/** The rival decides (secretly) whether and when it will solve this puzzle. */
function planRival(s: State) {
  const p = current(s);
  for (const pl of s.players) {
    if (!pl.bot) continue;
    const len = letterCount(p.a);
    const acc = Math.max(0.1, Math.min(0.95, s.cfg.rivalSkill + (p.d === 1 ? 0.15 : p.d === 3 ? -0.15 : 0) - Math.max(0, len - 10) * 0.012));
    pl.planOk = rand(s) < acc;
    pl.planAt = Math.max(3, Math.min(s.limit - 0.5, s.limit * (s.cfg.rivalSpeed + (rand(s) - 0.5) * 0.5) + len * 0.35));
  }
}

/** Points for a solve at `at` seconds. */
export function pointsFor(a: string, at: number, limit: number, hints = 0, letters = 0, streak = 1) {
  const speed = Math.round(100 * Math.max(0, 1 - at / limit));
  return Math.max(30, 100 + 8 * letterCount(a) + speed - 30 * hints - 25 * letters + 20 * Math.min(4, Math.max(0, streak - 1)));
}

/** What the slots spell right now (empty slots = '_'). */
export const spelled = (s: State) => s.slots.map((ti) => (ti < 0 ? '_' : current(s).tiles[ti])).join('');

/** Tap a tile: it goes into the first empty slot. */
export function place(s: State, tile: number): boolean {
  if (s.cfg.friends || s.phase !== 'ask' || s.t < 0 || s.gone[tile] || s.slots.includes(tile) || tile < 0 || tile >= current(s).tiles.length) return false;
  const slot = s.slots.findIndex((x, i) => x < 0 && !s.fixed[i]);
  if (slot < 0) return false;
  s.slots[slot] = tile;
  s.events.push({ k: 'place', slot });
  if (s.slots.every((x) => x >= 0)) check(s);
  return true;
}
/** Tap a filled slot: its tile goes back. */
export function unplace(s: State, slot: number): boolean {
  if (s.cfg.friends || s.phase !== 'ask' || s.slots[slot] == null || s.slots[slot] < 0 || s.fixed[slot]) return false;
  s.slots[slot] = -1;
  s.events.push({ k: 'unplace', slot });
  return true;
}
/** Clear every slot you filled. */
export function clearSlots(s: State) {
  if (s.phase !== 'ask') return;
  s.slots = s.slots.map((x, i) => (s.fixed[i] ? x : -1));
}
function check(s: State) {
  if (spelled(s) === squash(current(s).a)) solve(s, 0);
  else { s.t = Math.min(s.limit - 0.5, s.t + WRONG_PENALTY); s.events.push({ k: 'wrong' }); }
}

/** Someone solved the puzzle on screen. */
function solve(s: State, p: number) {
  const pl = s.players[p], q = current(s);
  if (pl.at >= 0) return;
  const first = !s.players.some((x) => x.at >= 0);
  pl.at = Math.max(0, Math.min(s.t, s.limit));
  pl.streak++; pl.best = Math.max(pl.best, pl.streak); pl.solved++;
  pl.gained = pointsFor(q.a, pl.at, s.limit, p === 0 && !s.cfg.friends ? s.usedHere.hint : 0, p === 0 && !s.cfg.friends ? s.usedHere.letter : 0, pl.streak)
    + (s.cfg.friends && first ? 50 : 0);
  pl.score += pl.gained;
  s.events.push({ k: 'solved', p, gained: pl.gained, first });
  if (!pl.bot && pl.streak >= 3 && !s.cfg.friends) s.events.push({ k: 'streak', n: pl.streak });
  if (s.cfg.friends) { if (s.players.every((x) => x.left || x.at >= 0)) reveal(s); }
  else reveal(s);  // solo: first solve (you or the rival) ends the puzzle
}

/** Friends rooms: seat `p` sends the word they spelled. Returns true when right. */
export function submit(s: State, p: number, guess: string): boolean {
  const pl = s.players[p];
  if (s.phase !== 'ask' || s.t < 0 || !pl || pl.left || pl.at >= 0) return false;
  if (squash(guess) !== squash(current(s).a)) return false;
  solve(s, p);
  return true;
}

function reveal(s: State) {
  const solved = s.players.map((x) => x.at >= 0), gained = s.players.map((x) => (x.at >= 0 ? x.gained : 0));
  for (const pl of s.players) if (pl.at < 0) pl.streak = 0;
  let by = -1, best = Infinity;
  s.players.forEach((x, i) => { if (x.at >= 0 && x.at < best) { best = x.at; by = i; } });
  s.phase = 'reveal'; s.rt = 0;
  s.events.push({ k: 'reveal', solved, gained, by });
  if (!s.cfg.friends) {
    if (!solved[0] && s.cfg.goal === 'solve') { s.hearts--; s.events.push({ k: 'heart', left: s.hearts }); }
    if (s.cfg.goal === 'score' && !s.goalHit && s.players[0].score >= s.cfg.target) { s.goalHit = true; s.events.push({ k: 'goal' }); }
  }
}

/** Give up on this puzzle (shows the answer; costs a heart on SOLVE levels). */
export function giveUp(s: State): boolean {
  if (s.phase !== 'ask' || s.t < 0 || s.cfg.friends) return false;
  reveal(s);
  return true;
}

function verdict(s: State): Phase | null {
  const c = s.cfg, you = s.players[0], done = s.pi + 1 >= s.ps.length;
  if (c.friends) return done ? 'over' : null;
  if (c.goal === 'solve' && s.hearts <= 0) return 'lost';
  if (s.goalHit) return 'won';
  if (!done) return null;
  if (c.goal === 'solve') return 'won';
  if (c.goal === 'score') return 'lost';
  return you.score > s.players[1].score ? 'won' : 'lost';
}

/** Move time on by `dt` seconds: the rival solves, the timer runs out, reveals end. */
export function tick(s: State, dt: number) {
  if (s.phase === 'ask') {
    s.t += dt;
    if (s.t < 0) return;
    for (let i = 1; i < s.players.length; i++) {
      const b = s.players[i];
      if (b.bot && b.planOk && b.at < 0 && s.t >= b.planAt) { solve(s, i); return; }
    }
    if (s.t >= s.limit) reveal(s);
  } else if (s.phase === 'reveal') {
    s.rt += dt;
    if (s.rt >= REVEAL_TIME) {
      const v = verdict(s);
      if (v) end(s, v);
      else { s.pi++; startPuzzle(s); }
    }
  }
}

function end(s: State, v: Phase) {
  s.phase = v;
  if (v === 'over') {
    const top = Math.max(...s.players.filter((p) => !p.left).map((p) => p.score));
    s.events.push({ k: 'over', winners: s.players.map((p, i) => (!p.left && p.score === top ? i : -1)).filter((i) => i >= 0) });
  } else s.events.push({ k: v === 'won' ? 'won' : 'lost' });
}

// ---------------------------------------------------------------- lifelines

const canUse = (s: State) => !s.cfg.friends && s.phase === 'ask' && s.t >= 0;
/** 💡 Show the hint line. */
export function takeHint(s: State): boolean {
  if (!canUse(s) || s.hintOn || s.left.hints <= 0 || !current(s).h) return false;
  s.hintOn = true; s.left.hints--; s.usedHere.hint++; s.lifelinesUsed++;
  s.events.push({ k: 'hint' });
  return true;
}
/** Put one right letter in place (locked). */
export function takeLetter(s: State): boolean {
  if (!canUse(s) || s.left.reveals <= 0) return false;
  const want = squash(current(s).a), tiles = current(s).tiles;
  const open = s.slots.map((ti, i) => i).filter((i) => !s.fixed[i] && (s.slots[i] < 0 || tiles[s.slots[i]] !== want[i]));
  if (open.length <= 1 && s.slots.filter((x) => x < 0).length <= 1 && open.length === 0) return false;
  if (!open.length) return false;
  const slot = open[Math.floor(rand(s) * open.length)];
  // a tile with the right letter that isn't already sitting correctly somewhere
  const okAt = (ti: number) => { const k = s.slots.indexOf(ti); return k >= 0 && want[k] === tiles[ti]; };
  let tile = tiles.findIndex((ch, ti) => ch === want[slot] && !s.gone[ti] && !okAt(ti) && !s.slots.includes(ti));
  if (tile < 0) tile = tiles.findIndex((ch, ti) => ch === want[slot] && !s.gone[ti] && !okAt(ti));
  if (tile < 0) return false;
  const was = s.slots.indexOf(tile);
  if (was >= 0) s.slots[was] = -1;
  s.slots[slot] = tile; s.fixed[slot] = true;
  s.left.reveals--; s.usedHere.letter++; s.lifelinesUsed++;
  s.events.push({ k: 'letter', slot });
  if (s.slots.every((x) => x >= 0)) check(s);
  return true;
}
/** Remove every decoy tile. */
export function takeDecoys(s: State): boolean {
  if (!canUse(s) || s.left.removes <= 0) return false;
  const tiles = current(s).tiles, need = new Map<string, number>();
  for (const ch of squash(current(s).a)) need.set(ch, (need.get(ch) ?? 0) + 1);
  // keep tiles already placed correctly first, then any others up to the needed count
  const want = squash(current(s).a), keep = new Set<number>();
  s.slots.forEach((ti, i) => { if (ti >= 0 && tiles[ti] === want[i]) { keep.add(ti); need.set(tiles[ti], need.get(tiles[ti])! - 1); } });
  tiles.forEach((ch, ti) => { if (!keep.has(ti) && (need.get(ch) ?? 0) > 0) { keep.add(ti); need.set(ch, need.get(ch)! - 1); } });
  let any = false;
  tiles.forEach((_, ti) => { if (!keep.has(ti) && !s.gone[ti]) { s.gone[ti] = true; any = true; const k = s.slots.indexOf(ti); if (k >= 0) s.slots[k] = -1; } });
  if (!any) return false;
  s.left.removes--; s.lifelinesUsed++;
  s.events.push({ k: 'decoys' });
  return true;
}
/** Shuffle the tiles (free). */
export function shuffle(s: State): boolean {
  if (s.phase !== 'ask') return false;
  const o = s.order;
  for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(rand(s) * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; }
  s.events.push({ k: 'shuffle' });
  return true;
}

// ---------------------------------------------------------------- results

export function starsFor(s: State): number {
  if (s.phase !== 'won') return 0;
  const solved = s.players[0].solved, n = s.ps.length;
  return solved >= n && s.lifelinesUsed <= 1 ? 3 : solved >= n - 1 ? 2 : 1;
}
export const scoreOf = (s: State) => s.players[0].score;
