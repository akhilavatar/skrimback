// COPY of the phone app's src/lib/ttt/engine.ts (main-app repo) — keep the two identical
// (only the import below differs: ".js" for Node ESM). The server runs it so
// online Tic Tac Toe party games check every move here.
/**
 * Tic Tac Toe — 10,000 missions against bots, plus friends games. Pure
 * logic; the whole state is plain JSON (the bot's dice seed lives in it), so
 * a half-played level can be saved and continued anywhere, and the server
 * can run online party games with a copy of this file.
 *
 * Boards: 3×3 (3 in a row) → 4×4 (3) → 5×5 (4) → 6×6 (4) → 7×7 (5 in a row,
 * like Gomoku), and Ultimate Tic Tac Toe (9 small boards inside a big one:
 * the square you play sends the other player to that small board).
 * Special squares (grid boards from 4×4): 🧱 blocked, 💣 bomb (clears the 8
 * squares around it), 🔒 lock (opens after a few moves), 🌀 swap (the first
 * opponent mark next to it becomes yours), ⭐ star (on ⭐ missions only your
 * lines through a ⭐ count).
 * Goals: WIN, win in N MOVES, SURVIVE (a draw is fine), best of 3 (MATCH,
 * first to 2 wins), STAR. t = log10(level)/4; tough every 10th (the bot
 * starts), extra tough every 50th, breather on 5s.
 * Marks: 1 = you / player 1 (⚡), 2 = bot / player 2 (💜).
 */
import { EASED_LEVELS } from './levelFixes.js';

export const MAX_LEVEL = 10_000;
const EASED = new Set(EASED_LEVELS);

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

// ---------------------------------------------------------------- boards

export type Kind = 0 | 1 | 2 | 3 | 4 | 5; // normal, block, bomb, lock, swap, star
export const K_BLOCK = 1, K_BOMB = 2, K_LOCK = 3, K_SWAP = 4, K_STAR = 5;
export interface Variant { n: number; k: number; ultimate: boolean }
export const VARIANTS: Record<string, Variant> = {
  v3: { n: 3, k: 3, ultimate: false }, v4: { n: 4, k: 3, ultimate: false }, v5: { n: 5, k: 4, ultimate: false },
  v6: { n: 6, k: 4, ultimate: false }, v7: { n: 7, k: 5, ultimate: false }, ult: { n: 9, k: 3, ultimate: true },
};

/** All winning windows (k cells in a row) of an n×n board, and per cell the windows through it. */
const WIN_CACHE = new Map<string, { wins: number[][]; byCell: number[][] }>();
export function windows(n: number, k: number) {
  const key = `${n}/${k}`;
  let w = WIN_CACHE.get(key);
  if (w) return w;
  const wins: number[][] = [];
  const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (const [dx, dy] of dirs) {
    const ex = x + dx * (k - 1), ey = y + dy * (k - 1);
    if (ex < 0 || ex >= n || ey < 0 || ey >= n) continue;
    wins.push(Array.from({ length: k }, (_, i) => (y + dy * i) * n + (x + dx * i)));
  }
  const byCell: number[][] = Array.from({ length: n * n }, () => []);
  wins.forEach((win, i) => win.forEach((c) => byCell[c].push(i)));
  w = { wins, byCell };
  WIN_CACHE.set(key, w);
  return w;
}
const SUB = windows(3, 3);

// ---------------------------------------------------------------- levels

export type Goal = 'win' | 'moves' | 'survive' | 'match' | 'star';
export interface LevelConfig {
  level: number; goal: Goal; tough: boolean; superTough: boolean; breather: boolean; eased: boolean;
  variant: string; n: number; k: number; ultimate: boolean;
  botSkill: number; youStart: boolean;
  blocks: number; bombs: number; locks: number; swaps: number; stars: number;
  maxMoves: number;          // moves goal: your moves allowed (0 = no limit)
  par: number; star3: number; star2: number;
  friends?: boolean;
}

const EARLY: Goal[] = ['win', 'win', 'win', 'survive', 'win', 'win', 'match', 'win', 'moves', 'win', 'win', 'survive', 'win', 'match', 'win', 'win', 'moves', 'win', 'survive', 'win'];
export function goalFor(level: number, ultimate: boolean, n: number): Goal {
  let g: Goal;
  if (level <= EARLY.length) g = EARLY[level - 1];
  else { const r = (hash(level, 71) % 100) / 100; g = r < 0.4 ? 'win' : r < 0.55 ? 'moves' : r < 0.7 ? 'survive' : r < 0.85 ? 'match' : 'star'; }
  if (g === 'star' && (ultimate || n < 5 || n > 6)) g = 'win';
  return g;
}

function variantFor(L: number, k: number, r: () => number): string {
  if (L <= 15) return 'v3';
  const x = r();
  if (k < 0.3) return x < 0.2 ? 'v3' : 'v4';
  if (k < 0.45) return x < 0.5 ? 'v4' : 'v5';
  if (k < 0.62) return x < 0.1 ? 'ult' : x < 0.55 ? 'v5' : 'v6';
  return x < 0.15 ? 'ult' : x < 0.5 ? 'v6' : 'v7';
}

export function levelConfig(level: number): LevelConfig {
  const L = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  const cached = CFG.get(L); if (cached) return cached;
  const t = Math.log10(L) / 4;
  const tough = L % 10 === 0, superTough = L % 50 === 0, breather = L % 10 === 5, eased = EASED.has(L);
  const k = Math.max(0, Math.min(1, t + (tough ? 0.08 : 0) + (superTough ? 0.06 : 0) - (breather ? 0.08 : 0) - (eased ? 0.15 : 0)));
  const r = rng(hash(L, 919));
  const variant = variantFor(L, k, r);
  const v = VARIANTS[variant];
  const goal = goalFor(L, v.ultimate, v.n);
  const grid = !v.ultimate && v.n >= 4;
  const cfg: LevelConfig = {
    level: L, goal, tough, superTough, breather, eased, variant, n: v.n, k: v.k, ultimate: v.ultimate,
    botSkill: Math.max(0.1, Math.min(0.95, (v.n === 3 && !v.ultimate ? 0.15 : 0.2) + 0.5 * k + (goal === 'survive' ? 0.15 : 0) - (goal === 'star' ? 0.2 : 0) - (variant === 'v7' ? 0.1 : 0) - (eased ? 0.3 : 0))),
    youStart: goal === 'survive' ? eased : !(tough && !eased),
    blocks: grid && L >= 25 && goal !== 'star' && !eased ? Math.floor(r() * (v.n >= 6 ? 4 : 3)) : 0,
    bombs: grid && v.n >= 5 && L >= 40 && r() < 0.6 ? 1 : 0,
    locks: grid && L >= 60 && r() < 0.5 ? 1 + Math.floor(r() * 2) : 0,
    swaps: grid && L >= 80 && r() < 0.5 ? 1 : 0,
    stars: goal === 'star' ? (eased ? 4 : 2) : 0,
    maxMoves: 0, par: 0, star3: 0, star2: 0,
  };
  const runs = parRuns(cfg);
  cfg.par = runs[3]; cfg.star3 = runs[2]; cfg.star2 = runs[5];
  if (goal === 'moves') cfg.maxMoves = Math.round(cfg.par * (1.5 - 0.25 * k + (breather ? 0.2 : 0) + (eased ? 0.4 : 0))) + 2;
  CFG.set(L, cfg);
  return cfg;
}
const CFG = new Map<number, LevelConfig>();

/** Your moves a careful player usually needs (quick simulations against this level's bot). */
function parRuns(cfg: LevelConfig): number[] {
  const out: number[] = [];
  for (let i = 0; i < 8; i++) {
    const s = newGame(cfg.level, 500 + i, { ...cfg, goal: cfg.goal === 'moves' ? 'win' : cfg.goal, maxMoves: 0 });
    const r = rng(hash(cfg.level, i, 3));
    let g = 0;
    while (s.phase === 'play' && g++ < 600) move(s, s.turn === 1 ? bestMove(s, 1, 0.9, r)! : bestMove(s, 2, cfg.botSkill)!);
    out.push(s.phase === 'won' ? s.yourMoves : s.yourMoves + 6);
  }
  return out.sort((a, b) => a - b);
}

// ---------------------------------------------------------------- state

export type Ev =
  | { k: 'place'; c: number; p: number }
  | { k: 'bomb'; c: number; cleared: number[] }
  | { k: 'swap'; c: number; flipped: number }
  | { k: 'unlock'; c: number }
  | { k: 'sub'; b: number; p: number }          // ultimate: a small board was won (p 3 = full, nobody)
  | { k: 'line'; cells: number[]; p: number }    // a game was won with this line
  | { k: 'draw' }
  | { k: 'round'; winner: number; you: number; bot: number } // match: a game ended, next one starts
  | { k: 'won' } | { k: 'lost' };

export interface State {
  cfg: LevelConfig;
  seed: number;
  round: number;
  board: number[];        // 0 empty, 1 you, 2 bot
  kinds: number[];        // Kind per cell
  unlockAt: number[];     // lock: total moves needed before it opens
  macro: number[];        // ultimate: 0 open, 1/2 won, 3 full
  next: number;           // ultimate: small board you must play in (-1 = any)
  turn: 1 | 2;
  phase: 'play' | 'won' | 'lost' | 'draw';
  winner: number;         // friends: 1/2 (0 = none)
  yourMoves: number;      // all your moves this level (all games of a match)
  totalMoves: number;     // moves in the current game
  lastMove: number;
  winLine: number[] | null;
  score: { you: number; bot: number; games: number };
  hints: number;
  events: Ev[];
}

function freshBoard(s: State) {
  const c = s.cfg, size = c.ultimate ? 81 : c.n * c.n;
  s.board = Array(size).fill(0); s.kinds = Array(size).fill(0); s.unlockAt = Array(size).fill(0);
  s.macro = c.ultimate ? Array(9).fill(0) : []; s.next = -1;
  s.totalMoves = 0; s.lastMove = -1; s.winLine = null;
  if (c.ultimate || c.friends) return;
  const r = rng(hash(c.level, s.round, 77));
  const free = () => { for (let g = 0; g < 200; g++) { const i = Math.floor(r() * size); if (!s.kinds[i]) return i; } return -1; };
  const put = (n: number, kind: number) => { for (let i = 0; i < n; i++) { const at = free(); if (at >= 0) s.kinds[at] = kind; } };
  put(c.blocks, K_BLOCK); put(c.bombs, K_BOMB); put(c.swaps, K_SWAP); put(c.stars, K_STAR);
  for (let i = 0; i < c.locks; i++) { const at = free(); if (at >= 0) { s.kinds[at] = K_LOCK; s.unlockAt[at] = 4 + Math.floor(r() * 5); } }
}

export function newGame(level: number, attempt = 0, cfgIn?: LevelConfig): State {
  const cfg = cfgIn ?? levelConfig(level);
  const s: State = {
    cfg, seed: hash(cfg.level, attempt, 5151), round: 0, board: [], kinds: [], unlockAt: [], macro: [], next: -1,
    turn: cfg.youStart ? 1 : 2, phase: 'play', winner: 0, yourMoves: 0, totalMoves: 0, lastMove: -1, winLine: null,
    score: { you: 0, bot: 0, games: 0 }, hints: 1, events: [],
  };
  freshBoard(s);
  return s;
}

/** A game between 2 friends (same phone or online). `variant`: v3 v4 v5 v6 v7 ult. */
export function newFriendsGame(variant: string, seed: number, starter: 1 | 2 = 1): State {
  const v = VARIANTS[variant] ?? VARIANTS.v3;
  const cfg: LevelConfig = {
    level: 1, goal: 'win', tough: false, superTough: false, breather: false, eased: false, variant: VARIANTS[variant] ? variant : 'v3', n: v.n, k: v.k, ultimate: v.ultimate,
    botSkill: 0, youStart: starter === 1, blocks: 0, bombs: 0, locks: 0, swaps: 0, stars: 0, maxMoves: 0, par: 0, star3: 0, star2: 0, friends: true,
  };
  const s = newGame(1, 0, cfg);
  s.seed = seed >>> 0; s.turn = starter;
  return s;
}

// ---------------------------------------------------------------- rules

export function legalMoves(s: State): number[] {
  const out: number[] = [];
  if (s.phase !== 'play') return out;
  if (s.cfg.ultimate) {
    const boards = s.next >= 0 && s.macro[s.next] === 0 ? [s.next] : [0, 1, 2, 3, 4, 5, 6, 7, 8].filter((b) => s.macro[b] === 0);
    for (const b of boards) for (let c = 0; c < 9; c++) if (!s.board[b * 9 + c]) out.push(b * 9 + c);
    return out;
  }
  for (let i = 0; i < s.board.length; i++) {
    if (s.board[i] || s.kinds[i] === K_BLOCK) continue;
    if (s.kinds[i] === K_LOCK && s.totalMoves < s.unlockAt[i]) continue;
    out.push(i);
  }
  return out;
}

/** Does this window count as a line for player p? (⭐ missions: yours must pass a ⭐) */
function windowCounts(s: State, win: number[], p: number) {
  if (s.cfg.goal === 'star' && p === 1) return win.some((c) => s.kinds[c] === K_STAR);
  return true;
}
/** A winning line of player p on a grid board, or null. */
function gridWin(s: State, p: number, only?: number): number[] | null {
  const { wins, byCell } = windows(s.cfg.n, s.cfg.k);
  const list = only !== undefined ? byCell[only].map((i) => wins[i]) : wins;
  for (const w of list) if (w.every((c) => s.board[c] === p) && windowCounts(s, w, p)) return w;
  return null;
}
function subWin(board: number[], b: number, p: number): number[] | null {
  for (const w of SUB.wins) if (w.every((c) => board[b * 9 + c] === p)) return w.map((c) => b * 9 + c);
  return null;
}
function macroWin(macro: number[], p: number): number[] | null {
  for (const w of SUB.wins) if (w.every((b) => macro[b] === p)) return w;
  return null;
}
const NEIGH = (n: number, c: number) => { const x = c % n, y = Math.floor(c / n), out: number[] = []; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { if (!dx && !dy) continue; const a = x + dx, b = y + dy; if (a >= 0 && a < n && b >= 0 && b < n) out.push(b * n + a); } return out; };

/** Play cell c for whoever's turn it is. */
export function move(s: State, c: number) {
  if (s.phase !== 'play' || !legalMoves(s).includes(c)) return;
  const p = s.turn, o = p === 1 ? 2 : 1;
  s.board[c] = p; s.lastMove = c; s.totalMoves++;
  if (p === 1) s.yourMoves++;
  s.events.push({ k: 'place', c, p });
  let line: number[] | null = null;
  if (s.cfg.ultimate) {
    const b = Math.floor(c / 9);
    if (subWin(s.board, b, p)) { s.macro[b] = p; s.events.push({ k: 'sub', b, p }); }
    else if ([0, 1, 2, 3, 4, 5, 6, 7, 8].every((i) => s.board[b * 9 + i])) { s.macro[b] = 3; s.events.push({ k: 'sub', b, p: 3 }); }
    s.next = c % 9;
    const mw = macroWin(s.macro, p);
    if (mw) line = mw;
  } else {
    const n = s.cfg.n;
    if (s.kinds[c] === K_BOMB) {
      const cleared = NEIGH(n, c).filter((x) => s.board[x]);
      cleared.forEach((x) => { s.board[x] = 0; });
      s.kinds[c] = 0;
      s.events.push({ k: 'bomb', c, cleared });
    } else if (s.kinds[c] === K_SWAP) {
      const f = NEIGH(n, c).find((x) => s.board[x] === o);
      s.kinds[c] = 0;
      if (f !== undefined) { s.board[f] = p; s.events.push({ k: 'swap', c, flipped: f }); }
    }
    for (let i = 0; i < s.kinds.length; i++) if (s.kinds[i] === K_LOCK && s.unlockAt[i] === s.totalMoves) s.events.push({ k: 'unlock', c: i });
    line = gridWin(s, p);
  }
  if (line) return endGame(s, p, line);
  if (p === 1 && s.cfg.goal === 'moves' && s.cfg.maxMoves && s.yourMoves >= s.cfg.maxMoves) return finish(s, false);
  s.turn = o;
  if (!legalMoves(s).length) return endGame(s, 0, null);
}

function endGame(s: State, w: number, line: number[] | null) {
  s.winLine = line;
  if (line) s.events.push({ k: 'line', cells: line, p: w }); else s.events.push({ k: 'draw' });
  const c = s.cfg;
  if (c.friends) { s.phase = w ? 'won' : 'draw'; s.winner = w; return; }
  if (c.goal === 'match') {
    s.score.games++;
    if (w === 1) s.score.you++; else if (w === 2) s.score.bot++;
    if (s.score.you >= 2) return finish(s, true);
    if (s.score.bot >= 2 || s.score.games >= 5) return finish(s, false);
    s.events.push({ k: 'round', winner: w, you: s.score.you, bot: s.score.bot });
    s.round++;
    const starter: 1 | 2 = (c.youStart ? s.round % 2 === 0 : s.round % 2 === 1) ? 1 : 2;
    freshBoard(s); s.turn = starter;
    return;
  }
  if (w === 1) return finish(s, c.goal !== 'moves' || s.yourMoves <= c.maxMoves);
  if (w === 0 && c.goal === 'survive') return finish(s, true);
  return finish(s, false);
}
function finish(s: State, won: boolean) {
  s.phase = won ? 'won' : 'lost';
  s.events.push({ k: won ? 'won' : 'lost' });
}

/** Out of moves on a moves mission (checked before your move): the mission is lost. */
export function movesLeft(s: State) { return s.cfg.goal === 'moves' && s.cfg.maxMoves ? Math.max(0, s.cfg.maxMoves - s.yourMoves) : Infinity; }

/** Player p (a friend) left an online game: the other one wins. */
export function leavePlayer(s: State, p: number) {
  if (s.phase !== 'play') return;
  s.phase = 'won'; s.winner = p === 1 ? 2 : 1; s.events.push({ k: 'won' });
}

// ---------------------------------------------------------------- choosing a move (bot, hints, test player)

/** Value of a window for its owner after the move: m of k marks (attack) / blocking a window with b of k (defence). */
const att = (m: number, k: number) => (m >= k ? 1e8 : m === k - 1 ? 1000 : m === k - 2 ? 60 : m === k - 3 ? 8 : 1);
const def = (b: number, k: number) => (b >= k - 1 ? 5e7 : b === k - 2 ? 700 : b === k - 3 ? 40 : 1);

/** How good is cell c for player p (higher = better). */
export function cellValue(s: State, c: number, p: number): number {
  return s.cfg.ultimate ? ultValue(s, c, p) : gridValue(s, c, p);
}

function gridValue(s: State, c: number, p: number): number {
  const { n, k } = s.cfg, o = p === 1 ? 2 : 1;
  const { wins, byCell } = windows(n, k);
  let v = 0;
  for (const wi of byCell[c]) {
    const w = wins[wi];
    let own = 0, opp = 0, blocked = false;
    for (const x of w) { if (s.kinds[x] === K_BLOCK) { blocked = true; break; } if (s.board[x] === p) own++; else if (s.board[x] === o) opp++; }
    if (blocked) continue;
    if (opp === 0 && windowCounts(s, w, p)) v += att(own + 1, k);
    if (own === 0 && opp > 0 && windowCounts(s, w, o)) v += def(opp, k);
  }
  if (s.kinds[c] === K_BOMB) { let g = 0; for (const x of NEIGH(n, c)) g += s.board[x] === o ? 60 : s.board[x] === p ? -45 : 0; v += g; }
  if (s.kinds[c] === K_SWAP && NEIGH(n, c).some((x) => s.board[x] === o)) v += 80;
  if (s.kinds[c] === K_STAR && p === 1 && s.cfg.goal === 'star') v += 30;
  const cx = (n - 1) / 2, x = c % n, y = Math.floor(c / n);
  return v + (n - Math.abs(x - cx) - Math.abs(y - cx)) * 0.5;
}

function ultValue(s: State, c: number, p: number): number {
  const o = p === 1 ? 2 : 1, b = Math.floor(c / 9), cell = c % 9;
  let v = 0;
  const after = s.board.slice(); after[c] = p;
  const winsSub = !!subWin(after, b, p);
  if (winsSub) {
    const m = s.macro.slice(); m[b] = p;
    if (macroWin(m, p)) return 1e9;
    v += 1000;
    for (const w of SUB.wins) if (w.includes(b)) { const own = w.filter((x) => m[x] === p).length, opp = w.filter((x) => m[x] === o).length; if (!opp) v += own * own * 150; }
  }
  // block the other player's small-board win
  const blk = s.board.slice(); blk[c] = o;
  if (subWin(blk, b, o)) { v += 700; const m = s.macro.slice(); m[b] = o; if (macroWin(m, o)) v += 4000; }
  // where this sends them
  const t = cell, mAfter = s.macro.slice(); if (winsSub) mAfter[b] = p;
  const tFull = mAfter[t] !== 0 || (t === b && [0, 1, 2, 3, 4, 5, 6, 7, 8].every((i) => after[b * 9 + i]));
  if (tFull) v -= 350;
  else {
    for (let i = 0; i < 9; i++) {
      const x = t * 9 + i; if (after[x]) continue;
      const tb = after.slice(); tb[x] = o;
      if (subWin(tb, t, o)) { v -= 900; const m = mAfter.slice(); m[t] = o; if (macroWin(m, o)) v -= 5e6; break; }
    }
  }
  // small-board shape
  for (const w of SUB.wins) if (w.includes(cell)) { const own = w.filter((x) => after[b * 9 + x] === p).length, opp = w.filter((x) => after[b * 9 + x] === o).length; if (!opp) v += own * own * 6; }
  if (cell === 4) v += 8; if (b === 4) v += 6;
  return v;
}

/** Perfect play on a plain 3×3 board (tiny search). */
function minimax3(board: number[], p: number): number {
  const o = p === 1 ? 2 : 1;
  let best = -1, bv = -Infinity;
  const empties = board.map((x, i) => (x ? -1 : i)).filter((i) => i >= 0);
  const score = (bd: number[], turn: number, depth: number): number => {
    for (const w of SUB.wins) { const a = bd[w[0]]; if (a && a === bd[w[1]] && a === bd[w[2]]) return a === p ? 10 - depth : depth - 10; }
    if (bd.every((x) => x)) return 0;
    let r = turn === p ? -Infinity : Infinity;
    for (let i = 0; i < 9; i++) if (!bd[i]) { bd[i] = turn; const v = score(bd, turn === 1 ? 2 : 1, depth + 1); bd[i] = 0; r = turn === p ? Math.max(r, v) : Math.min(r, v); }
    return r;
  };
  for (const i of empties) { const bd = board.slice(); bd[i] = p; const v = score(bd, o, 1) + (i === 4 ? 0.1 : 0); if (v > bv) { bv = v; best = i; } }
  return best;
}

/** The best cell for player p, or (with chance 1 − skill) a weaker one. */
export function bestMove(s: State, p: number, skill: number, r: () => number = () => nextRand(s)): number | null {
  const legal = legalMoves(s);
  if (!legal.length) return null;
  const plain3 = !s.cfg.ultimate && s.cfg.n === 3 && s.kinds.every((x) => !x);
  const sloppy = r() > skill;
  if (plain3 && !sloppy) return minimax3(s.board, p);
  const scored = legal.map((c) => ({ c, v: cellValue(s, c, p) + r() * 0.01 })).sort((a, b) => b.v - a.v);
  if (!sloppy) return scored[0].c;
  // a weaker move — but never miss an instant win, and a sloppy bot still blocks most instant losses
  if (scored[0].v >= 1e8) return scored[0].c;
  if (scored[0].v >= 5e7 && r() < 0.6) return scored[0].c;
  const pool = scored.slice(1, Math.min(scored.length, 5));
  return pool.length ? pool[Math.floor(r() * pool.length)].c : scored[0].c;
}

export function botMove(s: State) {
  if (s.phase !== 'play' || s.turn !== 2 || s.cfg.friends) return;
  const c = bestMove(s, 2, s.cfg.botSkill);
  if (c !== null) move(s, c);
}

/** A hint for you: the best cell (uses up a hint). */
export function takeHint(s: State): number | null {
  if (s.hints <= 0 || s.phase !== 'play' || s.turn !== 1) return null;
  s.hints--;
  return bestMove(s, 1, 1, () => 0.5);
}

export function starsFor(s: State) {
  if (s.phase !== 'won' || s.cfg.friends) return 0;
  return s.yourMoves <= s.cfg.star3 ? 3 : s.yourMoves <= s.cfg.star2 ? 2 : 1;
}
export function scoreOf(s: State) {
  let sc = s.yourMoves * 25 + s.score.you * 150;
  if (s.phase === 'won') sc += 1000 + Math.max(0, Math.min(30, s.cfg.par + 8 - s.yourMoves)) * 50 + (s.cfg.tough ? 300 : 0) + (s.cfg.superTough ? 300 : 0);
  return Math.round(Math.min(4000, sc));
}
export const GOAL_TEXT: Record<Goal, (c: LevelConfig) => string> = {
  win: (c) => `Get ${c.k} in a row before the bot`,
  moves: (c) => `Get ${c.k} in a row within ${c.maxMoves} moves`,
  survive: () => 'Don’t lose — a draw is fine',
  match: () => 'Best of 3 — win 2 games first',
  star: (c) => `Get ${c.k} in a row through a ⭐`,
};
