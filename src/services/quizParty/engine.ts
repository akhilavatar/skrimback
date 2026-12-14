// COPY of the phone app's src/lib/quiz/engine.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Quiz Battle rooms.
/**
 * Quiz Battle — 10,000 game-show levels against quiz bots, plus friends
 * rooms. Pure logic: the whole state is plain JSON (seed, picked
 * questions, bot plans), so a half-played level can be saved and continued,
 * and the server runs online rooms with a copy of this file.
 *
 * A level is 6–10 questions. Each question has a timer; you and the bots
 * lock answers, then the answer is revealed. Points: 100 for a right
 * answer + up to 100 for speed + a streak bonus.
 * Goals: BEAT the bots, SCORE a target, STREAK (N right in a row),
 * LIVES (sudden death: 3 hearts), BOSS (every 50th level: beat the quiz
 * boss over 10 questions). t = log10(level)/4: harder questions, less
 * time and sharper bots as you go; tough every 10th, breather on 5s.
 * Lifelines (one each per level, unlocked as you go): 50:50, skip, +10 s.
 * Players: index 0 = you (or seat 0 in a room), bots after.
 */
import type { Cat, Q } from './bank.js';
import { EASED_LEVELS } from './levelFixes.js';

export const MAX_LEVEL = 10_000;
const EASED = new Set(EASED_LEVELS);
export const REVEAL_TIME = 2.4;   // seconds the answer stays on screen
export const ASK_DELAY = 0.6;     // seconds before the timer starts on a new question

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
  { id: 'mixed', name: 'Mixed Bag', icon: '🎲', cats: [], hue: 265 },
  { id: 'filmy', name: 'Filmy Night', icon: '🎬', cats: ['cinema', 'music'], hue: 330 },
  { id: 'stadium', name: 'Stadium', icon: '🏏', cats: ['sports'], hue: 140 },
  { id: 'desh', name: 'Desh Darshan', icon: '🏛️', cats: ['india', 'geography', 'history', 'culture'], hue: 30 },
  { id: 'lab', name: 'Science Lab', icon: '🔬', cats: ['science', 'tech', 'nature'], hue: 190 },
  { id: 'world', name: 'World Tour', icon: '🌐', cats: ['world', 'geography', 'history'], hue: 210 },
  { id: 'brain', name: 'Brain Gym', icon: '➗', cats: ['maths', 'words', 'english'], hue: 50 },
  { id: 'kitchen', name: 'Masala Kitchen', icon: '🍛', cats: ['food', 'culture', 'nature'], hue: 15 },
  { id: 'epic', name: 'Epic Tales', icon: '📿', cats: ['myth', 'history', 'culture'], hue: 45 },
  { id: 'gk', name: 'Quick GK', icon: '🧠', cats: ['gk', 'india', 'tech', 'world'], hue: 280 },
];
export const themeById = (id: string) => THEMES.find((x) => x.id === id) ?? THEMES[0];

// ---------------------------------------------------------------- levels

export type Goal = 'beat' | 'score' | 'streak' | 'lives' | 'boss';
export interface LevelConfig {
  level: number; goal: Goal; tough: boolean; superTough: boolean; breather: boolean; eased: boolean;
  n: number;             // questions in the level
  time: number;          // seconds per question
  bots: number;          // 1–3 (boss levels: 1 boss)
  botSkill: number;      // bots' chance of a right answer on a medium question
  botSpeed: number;      // bots answer around this share of the time
  mix: [number, number, number]; // share of easy / medium / hard questions
  theme: string;
  target: number; streak: number; lives: number;
  fifty: boolean; skip: boolean; freeze: boolean;
  star3: number; star2: number;   // right answers needed for ★★★ / ★★
  friends?: boolean;
}

export function levelConfig(level: number): LevelConfig {
  const L = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  const t = Math.min(1, Math.log10(L) / 4);
  const superTough = L % 50 === 0, tough = !superTough && L % 10 === 0, breather = !tough && !superTough && L % 5 === 0 && L > 5;
  const eased = EASED.has(L);
  const r = rng(hash(L, 977));
  let goal: Goal = 'beat';
  if (superTough) goal = 'boss';
  else if (L >= 4 && !breather) {
    const roll = r();
    goal = roll < 0.4 ? 'beat' : roll < 0.6 ? 'score' : roll < 0.8 ? 'streak' : 'lives';
    if (L < 12 && goal === 'lives') goal = 'beat';
  }
  const n = goal === 'boss' ? 10 : (L <= 10 ? 6 : 8) + (eased && (goal === 'streak' || goal === 'score') ? 2 : 0);
  let time = Math.round(20 - 7 * t);
  if (tough) time -= 1;
  if (L <= 3) time = 22;
  const bots = goal === 'boss' ? 1 : Math.max(1, (breather || L <= 15 ? 1 : L <= 150 ? 2 : 3) - (eased ? 1 : 0));
  let botSkill = 0.36 + 0.26 * t + (tough ? 0.05 : 0) + (goal === 'boss' ? 0.08 : 0) - (breather ? 0.08 : 0);
  if (eased) botSkill -= 0.17;
  const botSpeed = 0.62 - 0.22 * t;
  let mix: [number, number, number] = [0.78 - 0.5 * t, 0.2 + 0.25 * t, 0.02 + 0.25 * t];
  if (breather) mix = [0.85, 0.15, 0];
  if (L <= 3) mix = [1, 0, 0];
  const themeIdx = breather || goal === 'boss' || L <= 3 ? 0 : 1 + (hash(L, 31) % (THEMES.length - 1));
  // score goal: about this many points from your answers (a right answer is ~150–200)
  let target = Math.round((n * (70 + 60 * t + (tough ? 10 : 0))) / 50) * 50;
  let streak = Math.min(6, 3 + Math.floor(t * 3) + (tough ? 1 : 0));
  let lives = 3;
  if (eased) { target = Math.round((target * 0.8) / 50) * 50; streak = Math.max(3, streak - 2); lives = 4; time += 3; }
  return {
    level: L, goal, tough, superTough, breather, eased, n, time, bots, botSkill: Math.max(0.2, Math.min(0.85, botSkill)), botSpeed,
    mix, theme: THEMES[themeIdx].id, target, streak, lives,
    fifty: L >= 3, skip: L >= 8, freeze: L >= 15,
    star3: n - 1, star2: Math.ceil(n * 0.65),
  };
}

export const GOAL_TEXT: Record<Goal, (c: LevelConfig) => string> = {
  beat: (c) => (c.bots === 1 ? 'Finish with more points than the bot' : `Finish with more points than all ${c.bots} bots`),
  score: (c) => `Score ${c.target.toLocaleString('en-IN')} points`,
  streak: (c) => `Get ${c.streak} answers right in a row`,
  lives: (c) => `Sudden death: get through all ${c.n} questions — ${c.lives} wrong answers and you're out`,
  boss: () => 'Beat the Quiz Boss over 10 questions',
};

// ---------------------------------------------------------------- picking questions

interface PoolIndex { all: Q[]; by: Map<string, Q[]> }
const POOLS = new WeakMap<Q[], PoolIndex>();
function poolIndex(bank: Q[]): PoolIndex {
  let p = POOLS.get(bank);
  if (p) return p;
  const by = new Map<string, Q[]>();
  for (const q of bank) { const k = `${q.cat}/${q.d}`; let a = by.get(k); if (!a) by.set(k, (a = [])); a.push(q); }
  p = { all: bank, by };
  POOLS.set(bank, p);
  return p;
}
/**
 * `count` questions for a level: the theme's categories, the level's mix of
 * easy/medium/hard, questions this player hasn't seen first, never two
 * from the same category in a row when there's a choice.
 */
export function pickQuestions(bank: Q[], cfg: LevelConfig, seed: number, count: number, seen?: Set<number>): Q[] {
  const idx = poolIndex(bank), r = rng(seed);
  const theme = themeById(cfg.theme);
  const cats = theme.cats.length ? theme.cats : ([...new Set(bank.map((q) => q.cat))] as Cat[]);
  const out: Q[] = [], used = new Set<number>();
  let lastCat = '';
  for (let i = 0; i < count; i++) {
    const roll = r();
    let d = roll < cfg.mix[0] ? 1 : roll < cfg.mix[0] + cfg.mix[1] ? 2 : 3;
    let found: Q | null = null;
    for (let tries = 0; tries < 24 && !found; tries++) {
      const cat = cats[Math.floor(r() * cats.length)];
      if (cat === lastCat && cats.length > 1 && tries < 6) continue;
      const dd = tries < 10 ? d : 1 + ((d + tries) % 3);
      const list = idx.by.get(`${cat}/${dd}`);
      if (!list?.length) continue;
      const start = Math.floor(r() * list.length);
      for (let k = 0; k < list.length && k < 400; k++) {
        const q = list[(start + k) % list.length];
        if (used.has(q.id) || (seen?.has(q.id) && tries < 16)) continue;
        found = q; break;
      }
    }
    if (!found) { // fall back to anything not used yet
      const start = Math.floor(r() * idx.all.length);
      for (let k = 0; k < idx.all.length; k++) { const q = idx.all[(start + k) % idx.all.length]; if (!used.has(q.id)) { found = q; break; } }
    }
    if (!found) break;
    used.add(found.id); lastCat = found.cat; out.push(found);
    d = d; // keep lint quiet
  }
  return out;
}

// ---------------------------------------------------------------- state

export interface Player {
  name: string; bot: boolean; score: number; right: number; streak: number; best: number; lives: number;
  pick: number;   // shown option index locked this question, -1 = not yet, -2 = timed out
  at: number;     // time it was locked (seconds into the question)
  planPick: number; planAt: number; // bots: what they will lock and when
  gained: number; // points from the last question
  left?: boolean;
}
export interface AskedQ { id: number; d: 1 | 2 | 3; cat: Cat; order: number[] }  // order[shown] = bank answer index (0 = correct)
export type Phase = 'ask' | 'reveal' | 'won' | 'lost' | 'over';
export type Ev =
  | { k: 'ask'; i: number }
  | { k: 'lock'; p: number }
  | { k: 'reveal'; ans: number; right: boolean[]; gained: number[] }
  | { k: 'streak'; p: number; n: number }
  | { k: 'heart'; left: number }
  | { k: 'fifty'; hide: number[] }
  | { k: 'skip' }
  | { k: 'freeze' }
  | { k: 'goal' }
  | { k: 'won' } | { k: 'lost' } | { k: 'over'; winners: number[] };

export interface State {
  level: number; cfg: LevelConfig; seed: number;
  qs: AskedQ[];          // the level's questions (+ spares for skips)
  qi: number;            // index into qs of the question on screen
  asked: number;         // questions done so far
  phase: Phase;
  t: number;             // seconds into this question (negative = intro delay)
  rt: number;            // seconds into the reveal
  limit: number;         // seconds for this question (+10 after a freeze)
  hidden: number[];      // shown options removed by 50:50
  players: Player[];
  used: { fifty: boolean; skip: boolean; freeze: boolean };
  goalHit: boolean;
  events: Ev[];
}

const BOT_NAMES = ['Gyani Guru', 'Quiz Kumari', 'Brainy Bunty', 'Professor Pappu', 'Tez Tara', 'Dimaag Dev', 'Sawaal Singh', 'Jawab Jyoti', 'Chatur Chintu', 'Smart Sona',
  'Buzzer Bablu', 'Fact Fatima', 'Pandit Puzzle', 'Lightning Lata', 'Kaun Kishore', 'Rapid Rani', 'Trivia Tinku', 'Akal Anu', 'Genius Gopal', 'Champ Chandni'];
export const BOSS_NAMES = ['Quizmaster Kaal', 'Maharani of Mind', 'The Oracle', 'Sultan of Sawaal', 'Dr. Dimaag', 'Badshah of Buzzers', 'Rani of Riddles', 'Mastermind Mahesh'];
export function botNames(cfg: LevelConfig): string[] {
  if (cfg.goal === 'boss') return [BOSS_NAMES[Math.floor(cfg.level / 50) % BOSS_NAMES.length]];
  const r = rng(hash(cfg.level, 555)), out: string[] = [];
  while (out.length < cfg.bots) { const n = BOT_NAMES[Math.floor(r() * BOT_NAMES.length)]; if (!out.includes(n)) out.push(n); }
  return out;
}

function newPlayer(name: string, bot: boolean, lives: number): Player {
  return { name, bot, score: 0, right: 0, streak: 0, best: 0, lives, pick: -1, at: 0, planPick: -1, planAt: 0, gained: 0 };
}
function shuffledOrder(r: () => number): number[] {
  const o = [0, 1, 2, 3];
  for (let i = 3; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; }
  return o;
}
const rand = (s: State) => { const o = { seed: s.seed }; const v = nextRand(o); s.seed = o.seed; return v; };

/** A fresh level. `seen` = question ids this player has had before (asked last). */
export function newGame(level: number, attempt: number, bank: Q[], seen?: Set<number>, you = 'You'): State {
  const cfg = levelConfig(level);
  const seed = hash(level, attempt, 7331);
  const qs = pickQuestions(bank, cfg, hash(seed, 1), cfg.n + 3, seen);
  const r = rng(hash(seed, 2));
  const s: State = {
    level: cfg.level, cfg, seed: hash(seed, 3),
    qs: qs.map((q) => ({ id: q.id, d: q.d, cat: q.cat, order: shuffledOrder(r) })),
    qi: 0, asked: 0, phase: 'ask', t: -ASK_DELAY, rt: 0, limit: cfg.time, hidden: [],
    players: [newPlayer(you, false, cfg.lives), ...botNames(cfg).map((n) => newPlayer(n, true, cfg.lives))],
    used: { fifty: false, skip: false, freeze: false }, goalHit: false, events: [],
  };
  planBots(s);
  s.events.push({ k: 'ask', i: 0 });
  return s;
}

/** A friends-room game (no bots): everyone answers the same questions. */
export function newFriendsGame(names: string[], seed: number, bank: Q[], rounds = 10, theme = 'mixed'): State {
  const cfg: LevelConfig = { ...levelConfig(30), goal: 'beat', n: rounds, time: 15, bots: 0, theme, fifty: false, skip: false, freeze: false, friends: true, mix: [0.5, 0.35, 0.15] };
  const qs = pickQuestions(bank, cfg, hash(seed, 1), rounds, undefined);
  const r = rng(hash(seed, 2));
  const s: State = {
    level: 0, cfg, seed: hash(seed, 3),
    qs: qs.map((q) => ({ id: q.id, d: q.d, cat: q.cat, order: shuffledOrder(r) })),
    qi: 0, asked: 0, phase: 'ask', t: -ASK_DELAY, rt: 0, limit: cfg.time, hidden: [],
    players: names.map((n) => newPlayer(n, false, 99)),
    used: { fifty: true, skip: true, freeze: true }, goalHit: false, events: [{ k: 'ask', i: 0 }],
  };
  return s;
}

export const current = (s: State) => s.qs[s.qi];
/** The shown index of the right answer for the question on screen. */
export const answerIndex = (s: State) => current(s).order.indexOf(0);

/** Bots decide (secretly) what they'll answer and when. */
function planBots(s: State) {
  const q = current(s); if (!q) return;
  const ans = q.order.indexOf(0);
  for (const p of s.players) {
    if (!p.bot) continue;
    const acc = Math.max(0.12, Math.min(0.95, s.cfg.botSkill + (q.d === 1 ? 0.16 : q.d === 3 ? -0.14 : 0)));
    const right = rand(s) < acc;
    let pick = ans;
    if (!right) { const wrong = [0, 1, 2, 3].filter((i) => i !== ans); pick = wrong[Math.floor(rand(s) * 3)]; }
    p.planPick = pick;
    const base = s.cfg.botSpeed * (right ? 0.85 : 1.15);
    p.planAt = Math.max(1.2, Math.min(s.limit - 0.3, s.limit * (base + (rand(s) - 0.5) * 0.45)));
    p.pick = -1; p.at = 0;
  }
}

const points = (at: number, limit: number, streak: number) => 100 + Math.round(100 * Math.max(0, 1 - at / limit)) + 25 * Math.min(4, Math.max(0, streak - 1));

/** You (or seat `p` in a room) lock an answer. Returns false if not allowed. */
export function answer(s: State, p: number, pick: number): boolean {
  const pl = s.players[p];
  if (s.phase !== 'ask' || !pl || pl.left || pl.pick !== -1 || s.t < 0 || pick < 0 || pick > 3 || s.hidden.includes(pick)) return false;
  pl.pick = pick; pl.at = Math.min(s.t, s.limit);
  s.events.push({ k: 'lock', p });
  if (s.cfg.friends) { if (s.players.every((x) => x.left || x.pick !== -1)) reveal(s); return true; }
  // the bots who haven't locked yet lock now (their plans were already made)
  for (let i = 0; i < s.players.length; i++) { const b = s.players[i]; if (b.bot && b.pick === -1) { b.pick = b.planPick; b.at = b.planAt; s.events.push({ k: 'lock', p: i }); } }
  reveal(s);
  return true;
}

function reveal(s: State) {
  const ans = answerIndex(s);
  const right: boolean[] = [], gained: number[] = [];
  for (let i = 0; i < s.players.length; i++) {
    const p = s.players[i];
    if (p.pick === -1) { p.pick = -2; p.at = s.limit; }
    const ok = p.pick === ans;
    right.push(ok);
    if (ok) {
      p.streak++; p.right++; p.best = Math.max(p.best, p.streak);
      p.gained = points(p.at, s.limit, p.streak); p.score += p.gained;
      if (p.streak >= 3) s.events.push({ k: 'streak', p: i, n: p.streak });
    } else {
      p.streak = 0; p.gained = 0;
      if (!s.cfg.friends && (s.cfg.goal === 'lives') && !p.bot) { p.lives--; s.events.push({ k: 'heart', left: p.lives }); }
    }
    gained.push(p.gained);
  }
  s.phase = 'reveal'; s.rt = 0; s.asked++;
  s.events.push({ k: 'reveal', ans, right, gained });
  const you = s.players[0], c = s.cfg;
  if (!c.friends && !s.goalHit && ((c.goal === 'score' && you.score >= c.target) || (c.goal === 'streak' && you.best >= c.streak))) { s.goalHit = true; s.events.push({ k: 'goal' }); }
}

/** Is the level over after this reveal, and how did it end? */
function verdict(s: State): Phase | null {
  const c = s.cfg, you = s.players[0];
  if (c.friends) return s.asked >= c.n ? 'over' : null;
  if (c.goal === 'lives' && you.lives <= 0) return 'lost';
  if (s.goalHit) return 'won';
  if (s.asked < c.n) return null;
  if (c.goal === 'beat' || c.goal === 'boss') return s.players.slice(1).every((b) => you.score > b.score) ? 'won' : 'lost';
  if (c.goal === 'lives') return 'won';
  return 'lost';
}

function nextQuestion(s: State) {
  s.qi++;
  if (s.qi >= s.qs.length) { s.phase = s.cfg.friends ? 'over' : 'lost'; return; }
  s.phase = 'ask'; s.t = -ASK_DELAY; s.rt = 0; s.limit = s.cfg.time; s.hidden = [];
  for (const p of s.players) { p.pick = -1; p.at = 0; p.gained = 0; }
  planBots(s);
  s.events.push({ k: 'ask', i: s.asked });
}

/** Move time on by `dt` seconds: bots lock, the timer runs out, reveals end. */
export function tick(s: State, dt: number) {
  if (s.phase === 'ask') {
    s.t += dt;
    if (s.t < 0) return;
    if (!s.cfg.friends) {
      for (let i = 1; i < s.players.length; i++) { const b = s.players[i]; if (b.bot && b.pick === -1 && s.t >= b.planAt) { b.pick = b.planPick; b.at = b.planAt; s.events.push({ k: 'lock', p: i }); } }
    }
    if (s.t >= s.limit) reveal(s);
  } else if (s.phase === 'reveal') {
    s.rt += dt;
    if (s.rt >= REVEAL_TIME) {
      const v = verdict(s);
      if (v) end(s, v); else nextQuestion(s);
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

/** 50:50 — hides two wrong options. */
export function takeFifty(s: State): boolean {
  if (!s.cfg.fifty || s.used.fifty || s.phase !== 'ask' || s.t < 0 || s.players[0].pick !== -1) return false;
  const ans = answerIndex(s), wrong = [0, 1, 2, 3].filter((i) => i !== ans);
  const keep = wrong[Math.floor(rand(s) * 3)];
  s.hidden = wrong.filter((i) => i !== keep);
  s.used.fifty = true;
  s.events.push({ k: 'fifty', hide: s.hidden });
  return true;
}
/** Skip — swap this question for a spare one (no points lost, streak kept). */
export function takeSkip(s: State): boolean {
  if (!s.cfg.skip || s.used.skip || s.phase !== 'ask' || s.players[0].pick !== -1) return false;
  const spare = s.qs.length - 1;
  if (spare <= s.qi) return false;
  // move a spare into this slot
  const [q] = s.qs.splice(spare, 1);
  s.qs[s.qi] = q;
  s.used.skip = true; s.t = -ASK_DELAY; s.hidden = []; s.limit = s.cfg.time;
  for (const p of s.players) { p.pick = -1; p.at = 0; }
  planBots(s);
  s.events.push({ k: 'skip' });
  s.events.push({ k: 'ask', i: s.asked });
  return true;
}
/** Time freeze — 10 more seconds on this question. */
export function takeFreeze(s: State): boolean {
  if (!s.cfg.freeze || s.used.freeze || s.phase !== 'ask' || s.t < 0 || s.players[0].pick !== -1) return false;
  s.limit += 10; s.used.freeze = true;
  s.events.push({ k: 'freeze' });
  return true;
}

// ---------------------------------------------------------------- results

export function rightCount(s: State) { return s.players[0].right; }
export function starsFor(s: State): number {
  if (s.phase !== 'won') return 0;
  const r = rightCount(s), c = s.cfg;
  return r >= c.star3 ? 3 : r >= c.star2 ? 2 : 1;
}
export function scoreOf(s: State) { return s.players[0].score; }
/** Places by score (1 = top), for the podium. */
export function places(s: State): number[] {
  return s.players.map((p) => 1 + s.players.filter((o) => o.score > p.score).length);
}
