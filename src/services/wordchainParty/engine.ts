// COPY of the phone app's src/lib/wordchain/engine.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Word Chain rooms.
/**
 * Word Chain — game rules, 10,000 levels and the bot. Pure logic, no
 * drawing; the screen calls tick() with real time and submit() with words.
 *
 * Rules: each word must start with the last letter of the previous word,
 * be a real English word (dictionary.ts), be long enough for the level, not
 * be used before, and (category levels) be in the category. You have a timer
 * (the fuse). Run out of time = lose a heart and the chain breaks (combo
 * resets, a new letter). The bot answers each of your words.
 *
 * Points per word: 10 per letter, +30 for each J/Q/X/Z, +10 for each K/V/W/Y,
 * speed bonus up to +40, long word (8+) +40; combo ×1.1 per word in a row
 * (up to ×2). Level difficulty grows with t = log10(level)/4: shorter fuse,
 * longer minimum word, smarter bot that loves "trap" letters. Every 10th
 * level is tough, every 50th extra tough, levels ending in 5 are a breather.
 */
import type { Dict } from './dict.js';
import { CATEGORY_WORDS, type Category } from './categories.js';
import { EASED_LEVELS } from './levelFixes.js';

export const MAX_LEVEL = 10_000;
const EASED = new Set(EASED_LEVELS);

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hash(...n: number[]) {
  let h = 2166136261;
  for (const v of n) { h ^= v | 0; h = Math.imul(h, 16777619); h ^= h >>> 13; }
  return h >>> 0;
}
export function strHash(s: string, salt = 0) {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 13;
  return h >>> 0;
}

// ---------------------------------------------------------------- levels

export type Goal = 'score' | 'words' | 'long' | 'beat';
export const GOAL_TEXT: Record<Goal, (c: LevelConfig) => string> = {
  score: (c) => `Score ${c.target} points in ${c.turns} words`,
  words: (c) => `Keep the chain going for ${c.target} words`,
  long: (c) => `Play ${c.target} words of ${c.longLen}+ letters (${c.turns} turns)`,
  beat: (c) => `Beat the bot over ${c.turns} words each`,
};

export interface LevelConfig {
  level: number; goal: Goal; tough: boolean; superTough: boolean; breather: boolean; eased: boolean;
  target: number; turns: number; longLen: number;
  minLen: number; fuse: number; lives: number;
  category: Category | null;
  botSkill: number;   // share of common words the bot knows (0..1)
  botTrap: number;    // chance the bot picks a word ending in a hard letter
  botSlip: number;    // chance the bot can't think of a word
  startLetter: string;
  star3: number;      // points for the third star
}

const EARLY: Goal[] = ['words', 'score', 'words', 'score', 'long', 'beat', 'score', 'words', 'long', 'beat', 'score', 'long', 'words', 'beat', 'score', 'long', 'beat', 'words', 'score', 'beat'];
export function goalFor(level: number): Goal {
  if (level <= EARLY.length) return EARLY[level - 1];
  const r = (hash(level, 31) % 100) / 100;
  return r < 0.32 ? 'score' : r < 0.52 ? 'words' : r < 0.74 ? 'long' : 'beat';
}
const FRIENDLY = 'sctpbmrdafghlw';
const CATS: Category[] = ['animals', 'food', 'countries', 'cities'];

export function levelConfig(level: number): LevelConfig {
  const L = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  const t = Math.log10(L) / 4;
  const tough = L % 10 === 0, superTough = L % 50 === 0, breather = L % 10 === 5;
  const eased = EASED.has(L);
  const r = rng(hash(L, 4242));
  const k = Math.max(0, Math.min(1, t + (tough ? 0.08 : 0) + (superTough ? 0.06 : 0) - (breather ? 0.08 : 0) - (eased ? 0.15 : 0)));
  const goal = goalFor(L);
  const category: Category | null = L >= 15 && !eased && !breather && r() < 0.18 + k * 0.1 ? CATS[Math.floor(r() * CATS.length)] : (r(), null);
  const minLen = category ? 3 : k < 0.32 ? 3 : k < 0.62 ? 4 : 5;
  const fuse = Math.round((26 - 14 * k + (category ? 8 : 0) + (eased ? 6 : 0)) * 10) / 10;
  const lives = 3 + (breather || eased ? 1 : 0);
  const turns = goal === 'words' ? 0 : 6 + Math.floor(r() * 3) + (breather ? 1 : 0);
  const longLen = Math.min(9, minLen + 2 + (k > 0.5 ? 1 : 0));
  let target = 0;
  if (goal === 'score') target = Math.round((48 + 52 * k + (category ? -20 : 0)) * turns / 10) * 10;
  else if (goal === 'words') target = 6 + Math.round(k * 10) + (tough ? 2 : 0) + (category ? -4 : 0);
  else if (goal === 'long') target = Math.max(2, Math.round(turns * (0.42 + 0.3 * k) + (tough ? 1 : 0) + (category ? -1 : 0)));
  const per = goal === 'words' ? target : turns;
  const star3 = Math.round((goal === 'score' ? target * 1.3 + 300 : per * (90 + 60 * k) + 300) / 10) * 10;
  return {
    level: L, goal, tough, superTough, breather, eased, target, turns: goal === 'words' ? target + 3 : turns, longLen,
    minLen, fuse, lives, category,
    botSkill: 0.2 + 0.55 * k, botTrap: L < 12 ? 0 : Math.min(0.55, 0.05 + 0.6 * k), botSlip: Math.max(0.03, 0.22 - 0.2 * k),
    startLetter: FRIENDLY[hash(L, 77) % FRIENDLY.length], star3,
  };
}

// ---------------------------------------------------------------- state

export type Who = 'you' | 'bot' | 'p2';
export interface Link { word: string; by: Who; pts: number; broke?: boolean }
export type FxKind = 'skip' | 'word' | 'combo' | 'long' | 'rare' | 'timeout' | 'stump' | 'botword' | 'bad' | 'won' | 'lost';
export interface Fx { kind: FxKind; text?: string; at: number }
export type Reason = 'start' | 'used' | 'short' | 'notword' | 'category' | 'turn';

export interface State {
  cfg: LevelConfig;
  friend: boolean;          // pass & play (no levels, two people)
  phase: 'you' | 'bot' | 'p2' | 'won' | 'lost';
  letter: string;
  chain: Link[];
  used: Set<string>;
  turnT: number;            // seconds into this turn
  botWait: number;          // seconds the bot "thinks"
  yourWords: number; yourTurns: number; longCount: number;
  lives: number; score: number; botScore: number; combo: number; bestCombo: number; botCombo: number;
  hints: number;
  t: number;
  fx: Fx[];
  rand: () => number;
}

export function newGame(level: number, friend = false): State {
  const cfg = friend
    ? { ...levelConfig(1), goal: 'beat' as Goal, turns: 8, lives: 99, category: null, minLen: 3, fuse: 30, startLetter: FRIENDLY[Math.floor(Math.random() * FRIENDLY.length)] }
    : levelConfig(level);
  return {
    cfg, friend, phase: 'you', letter: cfg.startLetter, chain: [], used: new Set(),
    turnT: 0, botWait: 0, yourWords: 0, yourTurns: 0, longCount: 0,
    lives: cfg.lives, score: 0, botScore: 0, combo: 0, bestCombo: 0, botCombo: 0, hints: cfg.breather || cfg.eased ? 2 : 1, t: 0, fx: [],
    rand: rng(friend ? (Math.random() * 1e9) | 0 : hash(cfg.level, 7, 31337)),
  };
}

const RARE3 = new Set(['j', 'q', 'x', 'z']), RARE1 = new Set(['k', 'v', 'w', 'y']);
export function wordPoints(word: string, secs: number, fuse: number, combo: number) {
  let p = word.length * 10;
  for (const ch of word) p += RARE3.has(ch) ? 30 : RARE1.has(ch) ? 10 : 0;
  if (word.length >= 8) p += 40;
  p += Math.max(0, Math.round(40 * (1 - secs / (fuse * 0.6))));
  return Math.round(p * Math.min(2, 1 + 0.1 * combo));
}

export function clean(raw: string) { return raw.toLowerCase().replace(/[^a-z]/g, ''); }

export function check(s: State, dict: Dict, raw: string): Reason | null {
  const w = clean(raw);
  if (s.phase !== 'you' && s.phase !== 'p2') return 'turn';
  if (!w || w[0] !== s.letter) return 'start';
  if (w.length < s.cfg.minLen) return 'short';
  if (s.used.has(w)) return 'used';
  if (s.cfg.category) { if (!CATEGORY_WORDS[s.cfg.category].includes(w)) return 'category'; }
  else if (!dict.has(w)) return 'notword';
  return null;
}
export const REASON_TEXT: Record<Reason, (s: State) => string> = {
  start: (s) => `Must start with “${s.letter.toUpperCase()}”`,
  short: (s) => `At least ${s.cfg.minLen} letters`,
  used: () => 'Already used in this chain',
  notword: () => 'Not a real word',
  category: (s) => `Not in ${s.cfg.category ?? ''} list`,
  turn: () => 'Wait for your turn',
};

/**
 * The next letter is the word's last letter — unless (almost) no words start
 * with it (e.g. "x" in Animals), then the letter before it, and so on.
 */
function wordsFrom(s: State, dict: Dict, ch: string) {
  const pool = s.cfg.category ? dict.cat[s.cfg.category].get(ch) ?? [] : dict.common.get(ch) ?? [];
  const minLen = s.cfg.category ? 2 : s.cfg.minLen;
  let n = 0;
  for (const w of pool) if (w.length >= minLen && !s.used.has(w) && ++n >= 6) break;
  return n;
}
function nextLetterOf(s: State, dict: Dict, word: string) {
  const need = s.cfg.category ? 1 : 6;
  for (let i = word.length - 1; i >= 0; i--) {
    if (wordsFrom(s, dict, word[i]) >= need) {
      if (i < word.length - 1) s.fx.push({ kind: 'skip', text: `No words start with “${word[word.length - 1].toUpperCase()}” → use “${word[i].toUpperCase()}”`, at: s.t });
      return word[i];
    }
  }
  return randomLetter(s);
}

export function submit(s: State, dict: Dict, raw: string): { ok: true; pts: number } | { ok: false; reason: Reason } {
  const reason = check(s, dict, raw);
  if (reason) { s.fx.push({ kind: 'bad', text: REASON_TEXT[reason](s), at: s.t }); return { ok: false, reason }; }
  const w = clean(raw);
  const who: Who = s.phase === 'p2' ? 'p2' : 'you';
  const pts = wordPoints(w, s.turnT, s.cfg.fuse, s.combo);
  s.used.add(w);
  s.chain.push({ word: w, by: who, pts });
  s.letter = nextLetterOf(s, dict, w);
  if (who === 'p2') {
    s.botScore += pts;
    s.fx.push({ kind: 'botword', text: w, at: s.t });
    s.phase = 'you'; s.turnT = 0;
    if (s.yourTurns >= s.cfg.turns) endBeat(s);
    return { ok: true, pts };
  }
  s.score += pts; s.yourWords++; s.yourTurns++; s.combo++; s.bestCombo = Math.max(s.bestCombo, s.combo);
  if (w.length >= s.cfg.longLen) s.longCount++;
  s.fx.push({ kind: 'word', text: `+${pts}`, at: s.t });
  if (s.combo >= 3) s.fx.push({ kind: 'combo', text: `Combo ×${s.combo}`, at: s.t });
  if (w.length >= 8) s.fx.push({ kind: 'long', text: 'Long word!', at: s.t });
  if ([...w].some((c) => RARE3.has(c))) s.fx.push({ kind: 'rare', text: 'Rare letter!', at: s.t });
  afterYourTurn(s);
  return { ok: true, pts };
}

function afterYourTurn(s: State) {
  const c = s.cfg;
  if (!s.friend) {
    if (c.goal === 'score' && s.score >= c.target) return win(s);
    if (c.goal === 'words' && s.yourWords >= c.target) return win(s);
    if (c.goal === 'long' && s.longCount >= c.target) return win(s);
    if (s.lives <= 0) return lose(s);
    if (c.goal !== 'beat' && s.yourTurns >= c.turns) return lose(s);
  }
  s.turnT = 0;
  if (s.friend) { s.phase = 'p2'; return; }
  s.phase = 'bot';
  s.botWait = 1.1 + s.rand() * 1.4;
}

function win(s: State) {
  s.phase = 'won';
  s.score += s.lives * 150 + (s.cfg.tough ? 300 : 0);
  s.fx.push({ kind: 'won', at: s.t });
}
function lose(s: State) { s.phase = 'lost'; s.fx.push({ kind: 'lost', at: s.t }); }
function endBeat(s: State) {
  if (s.friend) { s.phase = s.score >= s.botScore ? 'won' : 'lost'; s.fx.push({ kind: s.phase === 'won' ? 'won' : 'lost', at: s.t }); return; }
  if (s.score > s.botScore) win(s); else lose(s);
}

function randomLetter(s: State) { return FRIENDLY[Math.floor(s.rand() * FRIENDLY.length)]; }

/** Time ran out on your turn. */
export function timeout(s: State) {
  if (s.phase !== 'you' && s.phase !== 'p2') return;
  s.chain.push({ word: '', by: s.phase === 'p2' ? 'p2' : 'you', pts: 0, broke: true });
  s.fx.push({ kind: 'timeout', text: s.friend ? 'Time up!' : '💔 Time up — chain broken', at: s.t });
  s.letter = randomLetter(s);
  if (s.phase === 'p2') { s.phase = 'you'; s.turnT = 0; if (s.yourTurns >= s.cfg.turns) endBeat(s); return; }
  s.combo = 0; s.yourTurns++;
  if (!s.friend) s.lives--;
  afterYourTurn(s);
}

// ---------------------------------------------------------------- bot

function hardness(dict: Dict, ch: string) { return 1 / Math.max(1, dict.starts.get(ch) ?? 1); }

export function botPick(s: State, dict: Dict): string | null {
  const c = s.cfg;
  const pool = c.category ? dict.cat[c.category].get(s.letter) ?? [] : dict.common.get(s.letter) ?? [];
  const minLen = c.category ? 2 : c.minLen;
  const cands = pool.filter((w) => w.length >= minLen && w.length <= 10 && !s.used.has(w) && (c.category || (strHash(w, c.level) % 1000) < c.botSkill * 1000));
  if (!cands.length || s.rand() < c.botSlip) return null;
  if (s.rand() < c.botTrap) {
    let best = cands[0], bh = -1;
    for (let i = 0; i < 40; i++) { const w = cands[Math.floor(s.rand() * cands.length)]; const h = hardness(dict, w[w.length - 1]); if (h > bh) { bh = h; best = w; } }
    return best;
  }
  let pick = cands[Math.floor(s.rand() * cands.length)];
  for (let i = 0; i < Math.floor(c.botSkill * 2); i++) { const w = cands[Math.floor(s.rand() * cands.length)]; if (w.length > pick.length) pick = w; }
  return pick;
}

function botPlay(s: State, dict: Dict) {
  const w = botPick(s, dict);
  if (!w) {
    s.chain.push({ word: '', by: 'bot', pts: 0, broke: true });
    s.score += 60; s.botCombo = 0;
    s.fx.push({ kind: 'stump', text: '🤯 Bot is stumped! +60', at: s.t });
    s.letter = randomLetter(s);
  } else {
    const pts = Math.round(wordPoints(w, s.cfg.fuse, s.cfg.fuse, Math.min(3, s.botCombo++)) * 0.85);
    s.used.add(w); s.chain.push({ word: w, by: 'bot', pts }); s.botScore += pts;
    s.letter = nextLetterOf(s, dict, w);
    s.fx.push({ kind: 'botword', text: w, at: s.t });
  }
  s.turnT = 0;
  if (s.cfg.goal === 'beat' && s.yourTurns >= s.cfg.turns) return endBeat(s);
  s.phase = 'you';
}

/** Advance real time (seconds). */
export function tick(s: State, dict: Dict, dt: number) {
  if (s.phase === 'won' || s.phase === 'lost') return;
  s.t += dt; s.turnT += dt;
  if (s.phase === 'bot') { if (s.turnT >= s.botWait) botPlay(s, dict); return; }
  if (s.turnT >= s.cfg.fuse) timeout(s);
}

export function goalProgress(s: State): number {
  const c = s.cfg;
  return c.goal === 'score' ? s.score : c.goal === 'words' ? s.yourWords : c.goal === 'long' ? s.longCount : s.score - s.botScore;
}
export function turnsLeft(s: State) { return Math.max(0, s.cfg.turns - s.yourTurns); }

export function starsFor(s: State): number {
  if (s.phase !== 'won' || s.friend) return 0;
  const lost = s.cfg.lives - s.lives;
  return 1 + (lost === 0 ? 1 : 0) + (s.score >= s.cfg.star3 ? 1 : 0);
}

/**
 * Hint: shows the start of a common word that fits (costs 30 points, a few
 * per level). Returns the letters to put in the box, or null.
 */
export const HINT_COST = 30;
export function takeHint(s: State, dict: Dict): string | null {
  if (s.hints <= 0 || (s.phase !== 'you' && s.phase !== 'p2')) return null;
  const pool = s.cfg.category ? dict.cat[s.cfg.category].get(s.letter) ?? [] : (dict.common.get(s.letter) ?? []).filter((w) => dict.level(w) === 1);
  const ok = pool.filter((w) => !check(s, dict, w));
  if (!ok.length) return null;
  const w = ok[Math.floor(s.rand() * ok.length)];
  s.hints--; s.score = Math.max(0, s.score - HINT_COST);
  return w.slice(0, Math.max(2, Math.ceil(w.length / 2)));
}

/** Test player helper: play one of your turns with this word after `secs`. */
export function playYourTurn(s: State, dict: Dict, word: string | null, secs: number) {
  if (word === null || secs >= s.cfg.fuse) { s.turnT = s.cfg.fuse; timeout(s); }
  else { s.turnT = secs; const r = submit(s, dict, word); if (!r.ok) { s.turnT = s.cfg.fuse; timeout(s); } }
  if (s.phase === 'bot') { s.turnT = s.botWait; botPlay(s, dict); }
}
