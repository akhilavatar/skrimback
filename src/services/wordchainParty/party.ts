// COPY of the phone app's src/lib/wordchain/party.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Word Chain rooms.
/**
 * Word Chain with friends online (2–8 players) — pure JSON rules, run by the
 * server (skrimchat-signaling copies this file) and mirrored on each phone.
 *
 * - Players take turns round the circle. Each word starts with the letter
 *   the last word ended with (if almost no words start with it, the letter
 *   before — same as the levels), must be a real word, 3+ letters, not used
 *   in this game, and in the list on a category game (Animals / Food /
 *   Countries / Cities).
 * - Each turn has a fuse (25 s, 30 s on a category game). Out of time = no
 *   points, your combo resets, the chain breaks (a new letter).
 * - Points: the same as the levels (10 a letter, rare letters, 8+ letters,
 *   speed, combo).
 * - Everyone plays `rounds` turns (3 / 5 / 8); top score wins.
 */
import type { Dict } from './dict.js';
import { CATEGORY_WORDS, type Category } from './categories.js';
import { clean, wordPoints } from './engine.js';

export const PARTY_ROUNDS = [3, 5, 8];
export const PARTY_THEMES = ['any', 'animals', 'food', 'countries', 'cities'] as const;
export type PartyTheme = (typeof PARTY_THEMES)[number];
export const PARTY_MIN_LEN = 3;
export const PARTY_INTRO = 3;
const FRIENDLY = 'sctpbmrdafghlw';

export interface PPlayer { name: string; score: number; words: number; turns: number; combo: number; bestCombo: number; longest: string; left?: boolean }
export interface PLink { word: string; by: number; pts: number; broke?: boolean }
export type PEv =
  | { k: 'turn'; p: number; letter: string }
  | { k: 'word'; p: number; word: string; pts: number; combo: number }
  | { k: 'timeout'; p: number }
  | { k: 'skip'; from: string; to: string }
  | { k: 'over'; winners: number[] };
export interface PState {
  seed: number;
  theme: PartyTheme; rounds: number; fuse: number;
  phase: 'turn' | 'over';
  t: number;        // seconds into this turn (negative = the countdown before the first turn)
  turn: number;     // turns taken so far in the game (this one included)
  who: number;
  letter: string;
  chain: PLink[];
  used: string[];
  players: PPlayer[];
  events: PEv[];
}

function rand(s: PState) {
  let a = (s.seed + 0x6d2b79f5) >>> 0; s.seed = a;
  a = Math.imul(a ^ (a >>> 15), a | 1);
  a ^= a + Math.imul(a ^ (a >>> 7), a | 61);
  return ((a ^ (a >>> 14)) >>> 0) / 4294967296;
}
const cat = (s: PState): Category | null => (s.theme === 'any' ? null : s.theme);
const live = (s: PState) => s.players.map((p, i) => ({ p, i })).filter((x) => !x.p.left);

export function newPartyGame(names: string[], seed: number, rounds = 5, theme: PartyTheme = 'any'): PState {
  const s: PState = {
    seed: seed >>> 0, theme, rounds, fuse: theme === 'any' ? 25 : 30, phase: 'turn', t: -PARTY_INTRO, turn: 1, who: 0, letter: 's', chain: [], used: [],
    players: names.map((name) => ({ name, score: 0, words: 0, turns: 0, combo: 0, bestCombo: 0, longest: '' })), events: [],
  };
  s.letter = FRIENDLY[Math.floor(rand(s) * FRIENDLY.length)];
  s.who = Math.floor(rand(s) * names.length);
  s.events.push({ k: 'turn', p: s.who, letter: s.letter });
  return s;
}

export type PReason = 'turn' | 'wait' | 'start' | 'short' | 'used' | 'notword' | 'category';
export const P_REASON_TEXT: Record<PReason, (s: PState) => string> = {
  turn: () => "It's not your turn",
  wait: () => 'Get ready — starting…',
  start: (s) => `Must start with “${s.letter.toUpperCase()}”`,
  short: () => `At least ${PARTY_MIN_LEN} letters`,
  used: () => 'Already used in this game',
  notword: () => 'Not a real word',
  category: (s) => `Not in the ${s.theme} list`,
};

export function partyCheck(s: PState, dict: Dict, p: number, raw: string): PReason | null {
  if (s.phase !== 'turn' || p !== s.who || s.players[p]?.left) return 'turn';
  if (s.t < 0) return 'wait';
  const w = clean(raw);
  if (!w || w[0] !== s.letter) return 'start';
  if (w.length < PARTY_MIN_LEN) return 'short';
  if (s.used.includes(w)) return 'used';
  const c = cat(s);
  if (c) { if (!CATEGORY_WORDS[c].includes(w)) return 'category'; }
  else if (!dict.has(w)) return 'notword';
  return null;
}

function wordsFrom(s: PState, dict: Dict, ch: string) {
  const c = cat(s);
  const pool = c ? dict.cat[c].get(ch) ?? [] : dict.common.get(ch) ?? [];
  const used = new Set(s.used);
  let n = 0;
  for (const w of pool) if (w.length >= (c ? 2 : PARTY_MIN_LEN) && !used.has(w) && ++n >= 6) break;
  return n;
}
function nextLetter(s: PState, dict: Dict, word: string) {
  const need = cat(s) ? 1 : 6;
  for (let i = word.length - 1; i >= 0; i--) {
    if (wordsFrom(s, dict, word[i]) >= need) {
      if (i < word.length - 1) s.events.push({ k: 'skip', from: word[word.length - 1], to: word[i] });
      return word[i];
    }
  }
  return FRIENDLY[Math.floor(rand(s) * FRIENDLY.length)];
}

/** Whose turn is next (round the circle, skipping anyone who left or has played all their turns); -1 = game over. */
function nextWho(s: PState): number {
  const n = s.players.length;
  for (let k = 1; k <= n; k++) {
    const i = (s.who + k) % n, p = s.players[i];
    if (!p.left && p.turns < s.rounds) return i;
  }
  return -1;
}
function advance(s: PState) {
  const L = live(s);
  const nx = L.length < 2 ? -1 : nextWho(s);
  if (nx < 0) { end(s); return; }
  s.who = nx; s.t = 0; s.turn++;
  s.events.push({ k: 'turn', p: nx, letter: s.letter });
}
function end(s: PState) {
  s.phase = 'over';
  const L = live(s);
  const top = Math.max(0, ...L.map((x) => x.p.score));
  s.events.push({ k: 'over', winners: L.filter((x) => x.p.score === top).map((x) => x.i) });
}

/** Player `p` plays a word. Returns null when it counts, or why it doesn't (nothing changes then). */
export function partySubmit(s: PState, dict: Dict, p: number, raw: string): PReason | null {
  const r = partyCheck(s, dict, p, raw);
  if (r) return r;
  const w = clean(raw), pl = s.players[p];
  const pts = wordPoints(w, s.t, s.fuse, pl.combo);
  pl.combo++; pl.bestCombo = Math.max(pl.bestCombo, pl.combo);
  pl.score += pts; pl.words++; pl.turns++;
  if (w.length > pl.longest.length) pl.longest = w;
  s.used.push(w);
  s.chain.push({ word: w, by: p, pts });
  s.events.push({ k: 'word', p, word: w, pts, combo: pl.combo });
  s.letter = nextLetter(s, dict, w);
  advance(s);
  return null;
}

/** Move time on: the countdown, then each turn's fuse. */
export function partyTick(s: PState, dt: number) {
  if (s.phase !== 'turn') return;
  s.t += dt;
  if (s.t < s.fuse) return;
  const pl = s.players[s.who];
  pl.combo = 0; pl.turns++;
  s.chain.push({ word: '', by: s.who, pts: 0, broke: true });
  s.events.push({ k: 'timeout', p: s.who });
  s.letter = FRIENDLY[Math.floor(rand(s) * FRIENDLY.length)];
  advance(s);
}

/** Someone left: if it was their turn, move on; alone = game over. */
export function partyLeft(s: PState, p: number) {
  if (s.phase !== 'turn' || !s.players[p]) return;
  s.players[p].left = true;
  if (live(s).length < 2) { end(s); return; }
  if (s.who === p) advance(s);
}

export const partyPlaces = (s: PState) => s.players.map((p) => 1 + s.players.filter((o) => !o.left && o.score > p.score).length);
