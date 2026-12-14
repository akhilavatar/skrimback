// COPY of the phone app's src/lib/bluff/engine.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM, quiz bank → ../quizParty). The server runs it for online Bluff Quiz rooms.
/**
 * Bluff Quiz — 10,000 levels of "fool your friends" trivia, plus friends
 * rooms. Pure logic: the whole state is plain JSON, so a half-played level
 * can be saved and continued, and the server runs online rooms with a copy.
 *
 * Every round has two steps:
 *  1. WRITE — a question with a strange true answer. Everyone writes a fake
 *     answer (a bluff). Solo: type your own or pick one of 3 suggestions
 *     (a typed bluff scores ×1.5 when it fools someone).
 *  2. VOTE — the truth and all the bluffs are dealt as cards (house fakes
 *     fill the table). Everyone picks the card they think is true (never
 *     their own).
 * Points: find the truth = 100 (+ up to 50 for speed in solo); each player
 * who falls for your bluff = 60 (90 if you typed it; 50 in friends rooms).
 * Bots fall for believable bluffs (text.ts `believable`) and find the truth
 * more often on easy questions and at higher levels.
 * Goals: TRUTH (find the truth in enough rounds), FOOL (fool the bots enough
 * times), WIN (finish on top of the table), BOSS (every 50th: out-score the
 * Bluff Master). t = log10(level)/4: more bots, more cards, less time.
 * Lifelines: 🔍 remove one fake card (L4+), ✂️ remove half the fakes (L12+).
 */
import type { B, Cat } from './bank.js';
import { believable, MAX_ANSWER, sameAnswer, tidy } from './text.js';
import { EASED_LEVELS } from './levelFixes.js';

export const MAX_LEVEL = 10_000;
const EASED = new Set(EASED_LEVELS);
export const REVEAL_TIME = 4.5;  // seconds the reveal stays on screen
export const ASK_DELAY = 0.8;    // seconds before the write timer starts
export const TRUTH_PTS = 100, FOOL_PTS = 60, FRIEND_FOOL_PTS = 50, SPEED_PTS = 50;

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

export interface Theme { id: string; name: string; icon: string; cats: Cat[]; strangeOnly?: boolean; hue: number }
export const THEMES: Theme[] = [
  { id: 'mixed', name: 'Mixed Bag', icon: '🃏', cats: [], hue: 140 },
  { id: 'strange', name: 'Strange but True', icon: '🤯', cats: [], strangeOnly: true, hue: 285 },
  { id: 'filmy', name: 'Filmy Fibs', icon: '🎬', cats: ['cinema', 'music'], hue: 330 },
  { id: 'desi', name: 'Desi Dhamaka', icon: '🪔', cats: ['india', 'food', 'culture', 'myth'], hue: 28 },
  { id: 'wild', name: 'Wild & Weird', icon: '🦒', cats: ['animals', 'body', 'science'], hue: 110 },
  { id: 'world', name: 'Around the World', icon: '🌍', cats: ['world', 'history', 'brands'], hue: 205 },
  { id: 'wordy', name: 'Word Nerds', icon: '🔤', cats: ['words', 'gk', 'life'], hue: 50 },
  { id: 'sporty', name: 'Sports Bar', icon: '🏏', cats: ['sports', 'gk'], hue: 165 },
  { id: 'numbers', name: 'Number Crunch', icon: '🔢', cats: ['maths', 'science', 'life'], hue: 240 },
];
export const themeById = (id: string) => THEMES.find((x) => x.id === id) ?? THEMES[0];

// ---------------------------------------------------------------- levels

export type Goal = 'truth' | 'fool' | 'win' | 'boss';
export interface LevelConfig {
  level: number; goal: Goal; tough: boolean; superTough: boolean; breather: boolean; eased: boolean;
  n: number;            // rounds
  bots: number;         // bot players
  cards: number;        // cards on the table (truth + bluffs + house fakes)
  writeTime: number; voteTime: number;
  mix: [number, number, number];
  strangeShare: number; // share of strange-but-true questions
  theme: string;
  need: number;         // TRUTH: rounds to get right · FOOL: bots to fool
  botSkill: number;     // how often bots spot the truth (0–1)
  elims: number; halves: number;
  friends?: boolean;
}

export function levelConfig(level: number): LevelConfig {
  const L = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  const t = Math.min(1, Math.log10(L) / 4);
  const superTough = L % 50 === 0, tough = !superTough && L % 10 === 0, breather = !tough && !superTough && L % 5 === 0 && L > 5;
  const eased = EASED.has(L);
  const r = rng(hash(L, 5113));
  let goal: Goal = 'truth';
  if (superTough) goal = 'boss';
  else if (L >= 4 && !breather) { const roll = r(); goal = roll < 0.4 ? 'truth' : roll < 0.7 ? 'fool' : 'win'; }
  const n = goal === 'boss' ? 8 : L <= 10 ? 4 : t > 0.5 ? 6 : 5;
  const bots = goal === 'boss' ? 3 : goal === 'win' ? Math.min(3, 2 + Math.floor(t * 4)) : Math.min(5, 2 + Math.floor(t * 4));
  const cards = Math.min(7, Math.max(4, bots + 2 + (tough ? 1 : 0)));
  let writeTime = Math.round(45 - 18 * t), voteTime = Math.round(25 - 11 * t);
  if (tough) { writeTime -= 3; voteTime -= 2; }
  let mix: [number, number, number] = [0.75 - 0.45 * t, 0.2 + 0.2 * t, 0.05 + 0.25 * t];
  if (breather) mix = [0.85, 0.15, 0];
  if (L <= 3) { mix = [1, 0, 0]; writeTime = 50; voteTime = 28; }
  const themeIdx = L <= 3 || breather ? 0 : goal === 'boss' ? 1 : hash(L, 91) % THEMES.length;
  let botSkill = 0.3 + 0.38 * t + (tough ? 0.05 : 0) + (goal === 'boss' ? 0.12 : 0) - (breather ? 0.08 : 0) - (goal === 'win' ? 0.12 : 0);
  let need = goal === 'truth' ? Math.ceil(n * (0.45 + 0.15 * t + (tough ? 0.1 : 0))) : goal === 'fool' ? Math.max(1, Math.round(n * bots * (0.08 + 0.03 * t) + (tough ? 1 : 0))) : 0;
  if (L <= 3) need = 2;
  let elims = L >= 4 ? 2 : 0, halves = L >= 12 ? 1 : 0;
  if (eased) { botSkill -= goal === 'win' || goal === 'boss' ? 0.24 : 0.12; if (need > 0) need = Math.max(1, need - (goal === 'fool' ? 2 : 1)); writeTime += 8; voteTime += 5; elims += 1; }
  return {
    level: L, goal, tough, superTough, breather, eased, n, bots, cards, writeTime, voteTime, mix,
    strangeShare: Math.min(0.75, 0.25 + 0.4 * t), theme: THEMES[themeIdx].id, need,
    botSkill: Math.max(0.15, Math.min(0.85, botSkill)), elims, halves,
  };
}

export const GOAL_TEXT: Record<Goal, (c: LevelConfig) => string> = {
  truth: (c) => `Find the truth in ${c.need} of ${c.n} rounds`,
  fool: (c) => `Fool the bots ${c.need} times in ${c.n} rounds`,
  win: (c) => `Finish on top of the table after ${c.n} rounds`,
  boss: () => 'Out-score the Bluff Master over 8 rounds',
};

// ---------------------------------------------------------------- picking questions

interface PoolIndex { by: Map<string, B[]>; all: B[] }
const POOLS = new WeakMap<B[], PoolIndex>();
function poolIndex(bank: B[]): PoolIndex {
  let p = POOLS.get(bank);
  if (p) return p;
  const by = new Map<string, B[]>();
  for (const q of bank) for (const k of [`${q.cat}/${q.d}/${q.strange ? 's' : 'q'}`, `*/${q.d}/${q.strange ? 's' : 'q'}`]) { let a = by.get(k); if (!a) by.set(k, (a = [])); a.push(q); }
  p = { by, all: bank };
  POOLS.set(bank, p);
  return p;
}

/** `count` questions for a level: theme, difficulty mix, share of strange ones, unseen first, no repeated category in a row. */
export function pickQuestions(bank: B[], cfg: LevelConfig, seed: number, count: number, seen?: Set<number>): B[] {
  const idx = poolIndex(bank), r = rng(seed), theme = themeById(cfg.theme);
  const out: B[] = [], used = new Set<number>();
  let lastCat = '';
  for (let i = 0; i < count; i++) {
    const roll = r();
    const d = roll < cfg.mix[0] ? 1 : roll < cfg.mix[0] + cfg.mix[1] ? 2 : 3;
    const wantStrange = theme.strangeOnly || r() < cfg.strangeShare;
    let found: B | null = null;
    for (let tries = 0; tries < 30 && !found; tries++) {
      const cat = theme.cats.length ? theme.cats[Math.floor(r() * theme.cats.length)] : '*';
      if (cat === lastCat && theme.cats.length > 1 && tries < 6) continue;
      const dd = tries < 10 ? d : 1 + ((d + tries) % 3);
      const st = tries < 18 ? wantStrange : !wantStrange;
      if (theme.strangeOnly && !st) continue;
      const list = idx.by.get(`${cat}/${dd}/${st ? 's' : 'q'}`);
      if (!list?.length) continue;
      const start = Math.floor(r() * list.length);
      for (let k = 0; k < list.length && k < 400; k++) {
        const q = list[(start + k) % list.length];
        if (used.has(q.id) || (seen?.has(q.id) && tries < 22)) continue;
        found = q; break;
      }
    }
    if (!found) { const start = Math.floor(r() * idx.all.length); for (let k = 0; k < idx.all.length; k++) { const q = idx.all[(start + k) % idx.all.length]; if (!used.has(q.id)) { found = q; break; } } }
    if (!found) break;
    used.add(found.id); lastCat = found.cat; out.push(found);
  }
  return out;
}

// ---------------------------------------------------------------- state

export interface Player {
  name: string; bot: boolean; score: number;
  found: number;          // rounds where they found the truth
  fooled: number;         // players they fooled (all game)
  bluff: string | null;   // this round's bluff
  typed: boolean;         // typed it themselves (×1.5)
  wroteAt: number;        // bot: when it "writes" (seconds)
  vote: number;           // card index voted this round (-1 = not yet)
  votedAt: number;
  planVote: number; planAt: number; // bot: which card, when
  gained: number;         // points from the last round
  skill: number;          // bot: chance to spot the truth
  left?: boolean;
}
export interface Card { text: string; by: number[]; truth: boolean; house: boolean }
export interface AskedQ { id: number; d: 1 | 2 | 3; cat: Cat; q: string; t: string; f: string[]; strange: boolean }
export type Phase = 'write' | 'vote' | 'reveal' | 'won' | 'lost' | 'over';
export type Ev =
  | { k: 'ask'; i: number }
  | { k: 'wrote'; p: number }
  | { k: 'cards' }
  | { k: 'voted'; p: number }
  | { k: 'reveal'; truth: number; votes: number[]; gained: number[]; fooledBy: number[] }  // fooledBy[p] = seat whose bluff p fell for (-1 none/house/truth)
  | { k: 'elim'; card: number } | { k: 'half' }
  | { k: 'goal' }
  | { k: 'won' } | { k: 'lost' } | { k: 'over'; winners: number[] };

export interface State {
  level: number; cfg: LevelConfig; seed: number;
  qs: AskedQ[]; qi: number;
  phase: Phase;
  t: number; rt: number; limit: number;
  cards: Card[];
  gone: boolean[];      // cards removed by your lifelines
  ideas: string[];      // bluff suggestions for you (solo)
  left: { elims: number; halves: number };
  lifelinesUsed: number;
  goalHit: boolean;
  players: Player[];
  events: Ev[];
}

const BOTS = ['Bluffing Bunty', 'Sneaky Sita', 'Fibber Farhan', 'Cheeky Chinni', 'Poker-face Pooja', 'Tall-tale Tarun', 'Gappi Gopi', 'Jhooti Jaya', 'Masala Manoj', 'Kahani Kavya',
  'Shady Sunny', 'Twisty Tanvi', 'Bhola Bheem', 'Sly Sreeja', 'Rumour Raju', 'Fake-news Firoz'];
export const BOSS_NAMES = ['The Bluff Master', 'Raja of Rumours', 'Queen of Fibs', 'Professor Poker-face', 'Baba Bakwas', 'Lady Lies-a-lot'];
export function botNames(cfg: LevelConfig): string[] {
  const out: string[] = [];
  if (cfg.goal === 'boss') out.push(BOSS_NAMES[Math.floor(cfg.level / 50) % BOSS_NAMES.length]);
  const start = hash(cfg.level, 707) % BOTS.length;
  for (let i = 0; out.length < cfg.bots; i++) out.push(BOTS[(start + i * 5) % BOTS.length]);
  return out;
}
function newPlayer(name: string, bot: boolean, skill = 0): Player {
  return { name, bot, score: 0, found: 0, fooled: 0, bluff: null, typed: false, wroteAt: 0, vote: -1, votedAt: 0, planVote: -1, planAt: 0, gained: 0, skill };
}
const rand = (s: State) => { const o = { seed: s.seed }; const v = nextRand(o); s.seed = o.seed; return v; };
const asked = (list: B[]): AskedQ[] => list.map((q) => ({ id: q.id, d: q.d, cat: q.cat, q: q.q, t: q.t, f: [...q.f], strange: q.strange }));

function base(level: number, cfg: LevelConfig, seed: number, qs: AskedQ[], players: Player[]): State {
  return { level, cfg, seed, qs, qi: 0, phase: 'write', t: -ASK_DELAY, rt: 0, limit: cfg.writeTime, cards: [], gone: [], ideas: [],
    left: { elims: cfg.elims, halves: cfg.halves }, lifelinesUsed: 0, goalHit: false, players, events: [] };
}

/** A fresh level. `seen` = question ids this player has had before (asked last). */
export function newGame(level: number, attempt: number, bank: B[], seen?: Set<number>, you = 'You'): State {
  const cfg = levelConfig(level);
  const seed = hash(level, attempt, 6211);
  const list = pickQuestions(bank, cfg, hash(seed, 1), cfg.n, seen);
  const names = botNames(cfg);
  const players = [newPlayer(you, false), ...names.map((n, i) => newPlayer(n, true, Math.min(0.92, cfg.botSkill + (cfg.goal === 'boss' && i === 0 ? (cfg.eased ? 0.05 : 0.15) : 0) + (i - names.length / 2) * 0.03)))];
  const s = base(cfg.level, cfg, hash(seed, 3), asked(list), players);
  startRound(s);
  return s;
}

/** A friends-room game (no bots): everyone writes bluffs and votes. */
export function newFriendsGame(names: string[], seed: number, bank: B[], rounds = 6, theme = 'mixed'): State {
  const b = levelConfig(150);
  const cfg: LevelConfig = { ...b, goal: 'win', n: rounds, bots: 0, cards: 0, writeTime: 60, voteTime: 30, theme, friends: true, mix: [0.4, 0.4, 0.2], strangeShare: 0.65, elims: 0, halves: 0, need: 0 };
  const list = pickQuestions(bank, cfg, hash(seed, 1), rounds);
  const s = base(0, cfg, hash(seed, 3), asked(list), names.map((n) => newPlayer(n, false)));
  startRound(s);
  return s;
}

export const current = (s: State) => s.qs[s.qi];
const live = (s: State) => s.players.map((p, i) => ({ p, i })).filter((x) => !x.p.left);

function startRound(s: State) {
  const q = current(s);
  if (!q) { s.phase = s.cfg.friends ? 'over' : 'lost'; return; }
  s.phase = 'write'; s.t = -ASK_DELAY; s.rt = 0; s.limit = s.cfg.writeTime; s.cards = []; s.gone = [];
  for (const p of s.players) { p.bluff = null; p.typed = false; p.vote = -1; p.votedAt = 0; p.gained = 0; p.planVote = -1; }
  // bots take fakes from the question (in a shuffled order); you get the next ones as ideas
  const fakes = [...q.f];
  for (let i = fakes.length - 1; i > 0; i--) { const j = Math.floor(rand(s) * (i + 1)); [fakes[i], fakes[j]] = [fakes[j], fakes[i]]; }
  let k = 0;
  for (const p of s.players) if (p.bot) { p.bluff = fakes[k % fakes.length]; k++; p.wroteAt = 2 + rand(s) * Math.max(3, s.limit * 0.5); }
  s.ideas = s.cfg.friends ? [] : [0, 1, 2].map((i) => fakes[(k + i) % fakes.length]).filter((x, i, a) => a.indexOf(x) === i);
  s.events.push({ k: 'ask', i: s.qi });
}

export type WriteResult = 'ok' | 'truth' | 'empty' | 'late' | 'taken';
/** Seat `p` writes their bluff. `typed` = their own words (not a suggestion). */
export function writeBluff(s: State, p: number, text: string, typed = true): WriteResult {
  const pl = s.players[p];
  if (s.phase !== 'write' || s.t < 0 || !pl || pl.left || pl.bot) return 'late';
  const b = tidy(text);
  if (b.length < 1) return 'empty';
  if (sameAnswer(b, current(s).t)) return 'truth';
  pl.bluff = b; pl.typed = typed && !s.ideas.some((x) => sameAnswer(x, b));
  s.events.push({ k: 'wrote', p });
  if (allWritten(s)) toVote(s);
  return 'ok';
}
const allWritten = (s: State) => live(s).every(({ p }) => p.bluff !== null);

/** Deal the cards: truth + every different bluff (same bluffs share a card) + house fakes. */
function toVote(s: State) {
  const q = current(s), cards: Card[] = [{ text: q.t, by: [], truth: true, house: false }];
  s.players.forEach((p, i) => {
    if (p.left || !p.bluff) return;
    const same = cards.find((c) => !c.truth && sameAnswer(c.text, p.bluff!));
    if (same) same.by.push(i); else cards.push({ text: p.bluff, by: [i], truth: false, house: false });
  });
  const want = s.cfg.friends ? Math.min(8, Math.max(4, live(s).length + 1)) : s.cfg.cards;
  for (const f of q.f) { if (cards.length >= want) break; if (!cards.some((c) => sameAnswer(c.text, f))) cards.push({ text: f, by: [], truth: false, house: true }); }
  for (let i = cards.length - 1; i > 0; i--) { const j = Math.floor(rand(s) * (i + 1)); [cards[i], cards[j]] = [cards[j], cards[i]]; }
  s.cards = cards; s.gone = cards.map(() => false);
  s.phase = 'vote'; s.t = 0; s.limit = s.cfg.voteTime;
  planBots(s);
  s.events.push({ k: 'cards' });
}

/** Bots decide (secretly) which card they'll pick, and when. */
function planBots(s: State) {
  const q = current(s);
  for (let i = 0; i < s.players.length; i++) {
    const b = s.players[i];
    if (!b.bot) continue;
    const dAdj = q.d === 1 ? 0.15 : q.d === 3 ? -0.15 : 0;
    const pTruth = Math.max(0.08, Math.min(0.95, (q.strange ? 0.12 + 0.55 * b.skill : 0.15 + 0.7 * b.skill) + dAdj));
    const options = s.cards.map((c, k) => ({ c, k })).filter(({ c }) => !c.by.includes(i));
    let pick = options.find(({ c }) => c.truth)!.k;
    if (rand(s) >= pTruth) {
      const fakes = options.filter(({ c }) => !c.truth);
      const w = fakes.map(({ c }) => { const typedBy = c.by.find((x) => !s.players[x].bot); return Math.pow(typedBy !== undefined && s.players[typedBy].typed ? believable(c.text, q.t) : c.house ? 0.6 : 0.75, 2); });
      let r = rand(s) * w.reduce((a, x) => a + x, 0);
      for (let k = 0; k < fakes.length; k++) { r -= w[k]; if (r <= 0) { pick = fakes[k].k; break; } }
    }
    b.planVote = pick; b.planAt = 1.5 + rand(s) * s.limit * 0.6;
  }
}

/** Seat `p` picks card `card` as the truth. */
export function vote(s: State, p: number, card: number): boolean {
  const pl = s.players[p];
  if (s.phase !== 'vote' || !pl || pl.left || pl.vote >= 0 || !s.cards[card] || s.cards[card].by.includes(p)) return false;
  if (!pl.bot && !s.cfg.friends && s.gone[card]) return false;
  pl.vote = card; pl.votedAt = Math.max(0, s.t);
  s.events.push({ k: 'voted', p });
  if (!pl.bot && !s.cfg.friends) { // solo: the bots lock in their picks now
    for (let i = 1; i < s.players.length; i++) { const b = s.players[i]; if (b.vote < 0) { b.vote = b.planVote; b.votedAt = Math.min(b.planAt, s.t); } }
  }
  if (live(s).every(({ p: x }) => x.vote >= 0)) reveal(s);
  return true;
}

function reveal(s: State) {
  const truthIdx = s.cards.findIndex((c) => c.truth);
  const gained = s.players.map(() => 0), fooledBy = s.players.map(() => -1);
  s.players.forEach((pl, i) => {
    if (pl.left || pl.vote < 0) return;
    const c = s.cards[pl.vote];
    if (c.truth) {
      pl.found++;
      gained[i] += TRUTH_PTS + (s.cfg.friends ? 0 : Math.round(SPEED_PTS * Math.max(0, 1 - pl.votedAt / s.limit)));
    } else {
      for (const a of c.by) {
        const author = s.players[a];
        gained[a] += s.cfg.friends ? FRIEND_FOOL_PTS : Math.round(FOOL_PTS * (author.typed && !author.bot ? 1.5 : 1));
        author.fooled++;
      }
      fooledBy[i] = c.by[0] ?? -1;
    }
  });
  s.players.forEach((p, i) => { p.gained = gained[i]; p.score += gained[i]; });
  s.phase = 'reveal'; s.rt = 0;
  s.events.push({ k: 'reveal', truth: truthIdx, votes: s.players.map((p) => p.vote), gained, fooledBy });
  if (!s.cfg.friends && !s.goalHit) {
    const you = s.players[0];
    if ((s.cfg.goal === 'truth' && you.found >= s.cfg.need) || (s.cfg.goal === 'fool' && you.fooled >= s.cfg.need)) { s.goalHit = true; s.events.push({ k: 'goal' }); }
  }
}

function verdict(s: State): Phase | null {
  const c = s.cfg, you = s.players[0], done = s.qi + 1 >= s.qs.length, leftRounds = s.qs.length - s.qi - 1;
  if (c.friends) return done ? 'over' : null;
  if (c.goal === 'truth') { if (you.found >= c.need) return done ? 'won' : null; if (you.found + leftRounds < c.need) return 'lost'; }
  if (c.goal === 'fool' && you.fooled + leftRounds * c.bots < c.need) return 'lost';
  if (!done) return null;
  if (c.goal === 'truth' || c.goal === 'fool') return s.goalHit ? 'won' : 'lost';
  const others = s.players.slice(1).map((p) => p.score);
  if (c.goal === 'boss') return you.score > others[0] ? 'won' : 'lost';
  return you.score > Math.max(...others) ? 'won' : 'lost';
}

/** Move time on by `dt` seconds: bots write and vote, timers run out, reveals end. */
export function tick(s: State, dt: number) {
  if (s.phase === 'write') {
    s.t += dt;
    if (s.t < 0) return;
    for (let i = 0; i < s.players.length; i++) { const b = s.players[i]; if (b.bot && s.t >= b.wroteAt && b.wroteAt > 0) { b.wroteAt = 0; s.events.push({ k: 'wrote', p: i }); } }
    if (s.t >= s.limit) toVote(s);
  } else if (s.phase === 'vote') {
    s.t += dt;
    for (let i = 0; i < s.players.length; i++) {
      const b = s.players[i];
      if (b.bot && b.vote < 0 && s.t >= b.planAt) { b.vote = b.planVote; b.votedAt = s.t; s.events.push({ k: 'voted', p: i }); }
    }
    if (s.phase === 'vote' && live(s).every(({ p }) => p.vote >= 0)) { reveal(s); return; }
    if (s.t >= s.limit) {
      for (const b of s.players) if (b.bot && b.vote < 0) { b.vote = b.planVote; b.votedAt = s.limit; }
      reveal(s);
    }
  } else if (s.phase === 'reveal') {
    s.rt += dt;
    if (s.rt >= REVEAL_TIME) {
      const v = verdict(s);
      if (v) end(s, v);
      else { s.qi++; startRound(s); }
    }
  }
}

/** Friends rooms: someone left — skip waiting for them. */
export function checkAll(s: State) {
  if (s.phase === 'write' && s.t >= 0 && allWritten(s)) toVote(s);
  else if (s.phase === 'vote' && live(s).every(({ p }) => p.vote >= 0)) reveal(s);
}

function end(s: State, v: Phase) {
  s.phase = v;
  if (v === 'over') {
    const top = Math.max(...s.players.filter((p) => !p.left).map((p) => p.score));
    s.events.push({ k: 'over', winners: s.players.map((p, i) => (!p.left && p.score === top ? i : -1)).filter((i) => i >= 0) });
  } else s.events.push({ k: v === 'won' ? 'won' : 'lost' });
}

// ---------------------------------------------------------------- lifelines (solo, vote step)

const fakeCards = (s: State) => s.cards.map((c, k) => ({ c, k })).filter(({ c, k }) => !c.truth && !s.gone[k] && !c.by.includes(0));
/** 🔍 Remove one fake card. */
export function takeElim(s: State): boolean {
  if (s.cfg.friends || s.phase !== 'vote' || s.players[0].vote >= 0 || s.left.elims <= 0) return false;
  const f = fakeCards(s); if (f.length < 1) return false;
  const k = f[Math.floor(rand(s) * f.length)].k;
  s.gone[k] = true; s.left.elims--; s.lifelinesUsed++;
  s.events.push({ k: 'elim', card: k });
  return true;
}
/** ✂️ Remove half of the fake cards. */
export function takeHalf(s: State): boolean {
  if (s.cfg.friends || s.phase !== 'vote' || s.players[0].vote >= 0 || s.left.halves <= 0) return false;
  const f = fakeCards(s); if (f.length < 2) return false;
  for (let i = f.length - 1; i > 0; i--) { const j = Math.floor(rand(s) * (i + 1)); [f[i], f[j]] = [f[j], f[i]]; }
  for (const { k } of f.slice(0, Math.floor(f.length / 2))) s.gone[k] = true;
  s.left.halves--; s.lifelinesUsed++;
  s.events.push({ k: 'half' });
  return true;
}

// ---------------------------------------------------------------- results

export function starsFor(s: State): number {
  if (s.phase !== 'won') return 0;
  const you = s.players[0], n = s.qs.length;
  return you.found >= n && s.lifelinesUsed <= 1 ? 3 : you.found >= n - 1 || you.fooled >= n ? 2 : 1;
}
export const scoreOf = (s: State) => s.players[0].score;
export const places = (s: State) => s.players.map((p) => 1 + s.players.filter((o) => o.score > p.score).length);
export { MAX_ANSWER };
