// COPY of the phone app's src/lib/ludo/engine.ts (main-app repo) — keep the two identical
// (only the import below differs: ".js" for Node ESM). The server runs it so
// online Ludo party games roll the dice and check every move here.
/**
 * Ludo — 10,000 missions against bots, plus friends games. Pure logic; the
 * whole state is plain JSON (the dice seed lives in it), so a half-played
 * level can be saved and continued anywhere, and the server can run online
 * party games with a copy of this file.
 *
 * Real Ludo rules: 52-square track, 4 colours (you are always red), a token
 * leaves the yard on a 6, safe squares (each colour's start + the 4 stars)
 * can't be captured on, landing on an opponent elsewhere sends it home,
 * 5-square home column, exact roll to finish. A 6, a capture or a token
 * reaching home gives another roll; three 6s in a row ends the turn.
 * The decision every turn: WHICH token to move.
 *
 * Levels change: tokens per player (2 → 3 → 4), number of bots (1–3), how
 * smart they are, ⚡ boost squares (+3, from L20), blockades (two of your
 * tokens on one square block everyone, from L50), and the goal — RACE (all
 * your tokens home first), CAPTURE (knock out N bot tokens before a bot
 * finishes) or RUSH (get N tokens home in T rolls). t = log10(level)/4;
 * tough every 10th, extra tough every 50th (bots start with a token out),
 * breather on 5s.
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

// ---------------------------------------------------------------- board geometry (15×15 grid)

/** The 52 track squares as [col, row], clockwise, index 0 = red's start. */
export const TRACK: [number, number][] = (() => {
  const t: [number, number][] = [];
  for (let c = 1; c <= 5; c++) t.push([c, 6]);
  for (let r = 5; r >= 0; r--) t.push([6, r]);
  t.push([7, 0]);
  for (let r = 0; r <= 5; r++) t.push([8, r]);
  for (let c = 9; c <= 14; c++) t.push([c, 6]);
  t.push([14, 7]);
  for (let c = 14; c >= 9; c--) t.push([c, 8]);
  for (let r = 9; r <= 14; r++) t.push([8, r]);
  t.push([7, 14]);
  for (let r = 14; r >= 9; r--) t.push([6, r]);
  for (let c = 5; c >= 0; c--) t.push([c, 8]);
  t.push([0, 7]);
  t.push([0, 6]);
  return t;
})();
export type Color = 'red' | 'green' | 'yellow' | 'blue';
export const COLORS: Color[] = ['red', 'green', 'yellow', 'blue'];
const START: Record<Color, number> = { red: 0, green: 13, yellow: 26, blue: 39 };
const HOME_COL: Record<Color, [number, number][]> = {
  red: [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7], [6, 7]],
  green: [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5], [7, 6]],
  yellow: [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7], [8, 7]],
  blue: [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9], [7, 8]],
};
const YARD: Record<Color, [number, number]> = { red: [2.5, 2.5], green: [11.5, 2.5], yellow: [11.5, 11.5], blue: [2.5, 11.5] };
export const SAFE = new Set([0, 13, 26, 39, 8, 21, 34, 47]);
export const HOME = 56; // relative position of a finished token (51–55 = home column)

/** Grid position of a token: rel −1 = yard (slot k), 0–50 track, 51–56 home column / home. */
export function tokenCell(color: Color, rel: number, k: number): { x: number; y: number } {
  if (rel < 0) { const [cx, cy] = YARD[color]; return { x: cx + (k % 2 ? 1 : -1), y: cy + (k < 2 ? -1 : 1) }; }
  if (rel <= 50) { const [c, r] = TRACK[(START[color] + rel) % 52]; return { x: c, y: r }; }
  const [c, r] = HOME_COL[color][Math.min(5, rel - 51)];
  if (rel >= HOME) { const off = [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]][k] ?? [0, 0]; return { x: c + off[0], y: r + off[1] }; }
  return { x: c, y: r };
}
/** Absolute track index (0–51) for a token on the shared track, else −1. */
export function absOf(color: Color, rel: number) { return rel >= 0 && rel <= 50 ? (START[color] + rel) % 52 : -1; }

// ---------------------------------------------------------------- levels

export type Goal = 'race' | 'capture' | 'rush';
export interface LevelConfig {
  level: number; goal: Goal; tough: boolean; superTough: boolean; breather: boolean; eased: boolean;
  tokens: number; bots: number; botSkill: number; botHead: number;
  youHead: number;        // your tokens that start already on the board
  boosts: number[];       // absolute track squares with ⚡ (+3)
  blockades: boolean;
  openOn1: boolean;       // missions: a token also leaves the yard on a 1 (quicker games)
  target: number;         // capture: tokens to knock out; rush: tokens to get home
  maxTurns: number;       // rush only (0 = no limit)
  par: number; star3: number; star2: number;
  friends?: boolean;
}

const EARLY: Goal[] = ['race', 'race', 'capture', 'race', 'race', 'rush', 'race', 'capture', 'race', 'race', 'rush', 'race', 'capture', 'race', 'race', 'rush', 'capture', 'race', 'rush', 'race'];
export function goalFor(level: number): Goal {
  if (level <= EARLY.length) return EARLY[level - 1];
  const r = (hash(level, 61) % 100) / 100;
  return r < 0.5 ? 'race' : r < 0.75 ? 'capture' : 'rush';
}

export function levelConfig(level: number): LevelConfig {
  const L = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  const cached = CFG.get(L); if (cached) return cached;
  const t = Math.log10(L) / 4;
  const tough = L % 10 === 0, superTough = L % 50 === 0, breather = L % 10 === 5, eased = EASED.has(L);
  const k = Math.max(0, Math.min(1, t + (tough ? 0.08 : 0) + (superTough ? 0.06 : 0) - (breather ? 0.08 : 0) - (eased ? 0.15 : 0)));
  const r = rng(hash(L, 777));
  const goal = goalFor(L);
  const tokens = L <= 10 ? 2 : k < 0.6 || !tough || eased ? 3 : 4;
  const bots = Math.max(1, Math.min(goal === 'race' ? (eased ? 1 : 2) : 3, 1 + (k > 0.45 ? 1 : 0) + (k > 0.7 && (tough || r() < 0.3) ? 1 : 0) - (eased ? 1 : 0)));
  const boosts: number[] = [];
  if (L >= 20) { const n = 1 + Math.floor(r() * 2); for (let i = 0; i < 20 && boosts.length < n; i++) { const a = 2 + Math.floor(r() * 49); if (!SAFE.has(a) && !boosts.includes(a) && !SAFE.has((a + 3) % 52)) boosts.push(a); } }
  const cfg: LevelConfig = {
    level: L, goal, tough, superTough, breather, eased, tokens, bots,
    botSkill: 0.2 + 0.55 * k, botHead: superTough && !eased ? 1 : 0, youHead: tough && !eased ? 0 : 1,
    boosts, blockades: L >= 50 && !eased, openOn1: k < 0.55,
    target: goal === 'capture' ? Math.max(1, Math.min(bots === 1 ? 2 : tokens * bots, eased && bots === 1 ? 1 : 99, 1 + Math.round(k * 2.2) + (tough ? 1 : 0) - (breather || eased ? 1 : 0))) : goal === 'rush' ? Math.max(1, tokens - (k < 0.6 ? 1 : 0) - (breather || eased ? 1 : 0)) : tokens,
    maxTurns: 0, par: 0, star3: 0, star2: 0,
  };
  const runs = parRuns(cfg);
  cfg.par = runs[7]; cfg.star3 = runs[4]; cfg.star2 = runs[10];
  if (goal === 'rush') cfg.maxTurns = Math.round(cfg.par * (1.6 - 0.35 * k + (breather ? 0.2 : 0) + (eased ? 0.35 : 0)) + 3);
  CFG.set(L, cfg);
  return cfg;
}
const CFG = new Map<number, LevelConfig>();

/** Rolls a careful player usually needs to reach the goal (median of quick simulations). */
function parRuns(cfg: LevelConfig): number[] {
  const out: number[] = [];
  for (let i = 0; i < 15; i++) {
    const s = newGame(cfg.level, 900 + i, { ...cfg, maxTurns: 0, goal: cfg.goal === 'capture' ? 'race' : cfg.goal });
    let g = 0;
    while (s.phase !== 'won' && s.phase !== 'lost' && g++ < 2000) {
      if (s.phase === 'roll') { roll(s); if ((s.phase as State['phase']) === 'choose') move(s, bestMove(s, 0, 1)!); }
      else if (s.phase === 'bot') botTurn(s);
    }
    out.push(s.phase === 'won' ? s.yourTurns : s.yourTurns + 10);
  }
  out.sort((a, b) => a - b);
  // capture goals: par is measured on the race, a capture usually comes sooner
  return cfg.goal === 'capture' ? out.map((v) => Math.max(4, Math.round(v * 0.7))) : out;
}

// ---------------------------------------------------------------- state

export interface Player { color: Color; tokens: number[]; bot: boolean; captures: number; home: number; left?: boolean }
export type Ev =
  | { k: 'enter'; p: number; t: number }
  | { k: 'step'; p: number; t: number; to: number }
  | { k: 'boost'; p: number; t: number; to: number }
  | { k: 'capture'; p: number; t: number; vp: number; vt: number }
  | { k: 'home'; p: number; t: number }
  | { k: 'six'; p: number } | { k: 'again'; p: number } | { k: 'nomove'; p: number } | { k: 'threesix'; p: number }
  | { k: 'won' } | { k: 'lost' };

export interface State {
  cfg: LevelConfig;
  seed: number;
  players: Player[];
  cur: number;
  phase: 'roll' | 'choose' | 'bot' | 'won' | 'lost';
  dice: number;            // the current roll (0 = none)
  rollNo: number;          // counts every roll (lets a watching phone spot a new roll)
  lastDice: number; lastMover: number; lastToken: number;
  sixes: number;
  yourTurns: number;
  round: number;
  winner: number;
  events: Ev[];
}

export function colorsFor(n: number): Color[] { return n === 2 ? ['red', 'yellow'] : n === 3 ? ['red', 'green', 'yellow'] : ['red', 'green', 'yellow', 'blue']; }

export function newGame(level: number, attempt = 0, cfgIn?: LevelConfig): State {
  const cfg = cfgIn ?? levelConfig(level);
  const cols = colorsFor(cfg.bots + 1);
  const players: Player[] = cols.map((color, i) => ({ color, tokens: Array.from({ length: cfg.tokens }, (_, j) => (j < (i > 0 ? cfg.botHead : cfg.youHead) ? 0 : -1)), bot: i > 0, captures: 0, home: 0 }));
  return { cfg, seed: hash(cfg.level, attempt, 4242), players, cur: 0, phase: 'roll', dice: 0, rollNo: 0, lastDice: 0, lastMover: 0, lastToken: -1, sixes: 0, yourTurns: 0, round: 0, winner: -1, events: [] };
}

/** A game between 2–4 people (same phone or online party), board options of `boardLevel`, race, no bots. */
export function newFriendsGame(boardLevel: number, players: number, seed: number, tokens = 4): State {
  const base = levelConfig(boardLevel);
  const n = Math.max(2, Math.min(4, players));
  const cfg: LevelConfig = { ...base, goal: 'race', bots: n - 1, botHead: 0, youHead: 0, openOn1: false, tokens, target: tokens, maxTurns: 0, friends: true };
  const s = newGame(boardLevel, 0, cfg);
  s.seed = seed >>> 0;
  s.players.forEach((p) => { p.bot = false; });
  return s;
}

function die(s: State) { return 1 + Math.floor(nextRand(s) * 6); }

/** Tokens of player p that can move with roll d. */
export function legalMoves(s: State, p: number, d: number): number[] {
  const pl = s.players[p], out: number[] = [];
  pl.tokens.forEach((rel, t) => {
    if (rel >= HOME) return;
    if (rel < 0) { if ((d === 6 || (d === 1 && s.cfg.openOn1)) && !blockedAt(s, p, absOf(pl.color, 0))) out.push(t); return; }
    const to = rel + d;
    if (to > HOME) return;
    if (s.cfg.blockades) for (let i = 1; i <= d; i++) { const a = absOf(pl.color, rel + i); if (a >= 0 && blockedAt(s, p, a)) return; }
    out.push(t);
  });
  return out;
}
/** An opponent blockade (2+ tokens of one other player) on absolute square a. */
function blockedAt(s: State, p: number, a: number) {
  if (!s.cfg.blockades || a < 0) return false;
  return s.players.some((o, i) => i !== p && !o.left && o.tokens.filter((r) => absOf(o.color, r) === a).length >= 2);
}

export function roll(s: State) {
  if (s.phase !== 'roll' || s.players[s.cur].bot) return;
  startRoll(s);
}
function startRoll(s: State) {
  const p = s.cur, pl = s.players[p];
  s.dice = die(s); s.lastDice = s.dice; s.lastMover = p; s.rollNo++;
  if (!pl.bot) s.yourTurns++;
  if (s.dice === 6) { s.sixes++; if (s.sixes >= 3) { s.events.push({ k: 'threesix', p }); return passTurn(s); } }
  const legal = legalMoves(s, p, s.dice);
  if (!legal.length) { s.events.push({ k: 'nomove', p }); if (outOfRolls(s)) return; return s.dice === 6 ? again(s) : passTurn(s); }
  s.phase = 'choose';
}

/** Move token t of the current player by the current roll. */
export function move(s: State, t: number) {
  if (s.phase !== 'choose') return;
  const p = s.cur, pl = s.players[p], d = s.dice;
  if (!legalMoves(s, p, d).includes(t)) return;
  s.lastToken = t;
  let extra = d === 6;
  if (pl.tokens[t] < 0) { pl.tokens[t] = 0; s.events.push({ k: 'enter', p, t }); }
  else {
    const from = pl.tokens[t];
    for (let i = 1; i <= d; i++) s.events.push({ k: 'step', p, t, to: from + i });
    pl.tokens[t] = from + d;
  }
  // boost square: +3 (if it stays on the track / home column and not past home)
  const a0 = absOf(pl.color, pl.tokens[t]);
  if (a0 >= 0 && s.cfg.boosts.includes(a0) && pl.tokens[t] + 3 <= HOME) { pl.tokens[t] += 3; s.events.push({ k: 'boost', p, t, to: pl.tokens[t] }); }
  // capture
  const a = absOf(pl.color, pl.tokens[t]);
  if (a >= 0 && !SAFE.has(a)) {
    s.players.forEach((o, vp) => {
      if (vp === p || o.left) return;
      o.tokens.forEach((r, vt) => { if (absOf(o.color, r) === a) { o.tokens[vt] = -1; pl.captures++; extra = true; s.events.push({ k: 'capture', p, t, vp, vt }); } });
    });
  }
  if (pl.tokens[t] >= HOME) { pl.home++; extra = true; s.events.push({ k: 'home', p, t }); }
  s.dice = 0;
  if (checkEnd(s, p)) return;
  if (outOfRolls(s)) return;
  if (extra) return again(s);
  passTurn(s);
}

function outOfRolls(s: State) {
  if (s.cfg.goal === 'rush' && s.cfg.maxTurns > 0 && !s.cfg.friends && s.cur === 0 && s.yourTurns >= s.cfg.maxTurns && s.phase !== 'won') { s.phase = 'lost'; s.events.push({ k: 'lost' }); return true; }
  return false;
}
function checkEnd(s: State, p: number) {
  const c = s.cfg, me = s.players[0], pl = s.players[p];
  if (c.friends) { if (pl.home >= c.tokens) { s.phase = 'won'; s.winner = p; s.events.push({ k: 'won' }); return true; } return false; }
  if (p === 0) {
    if ((c.goal === 'race' && me.home >= c.tokens) || (c.goal === 'capture' && me.captures >= c.target) || (c.goal === 'rush' && me.home >= c.target)) { s.phase = 'won'; s.winner = 0; s.events.push({ k: 'won' }); return true; }
    if (c.goal !== 'race' && me.home >= c.tokens) { s.phase = 'lost'; s.winner = -1; s.events.push({ k: 'lost' }); return true; }
  } else if (pl.home >= c.tokens) { s.phase = 'lost'; s.winner = p; s.events.push({ k: 'lost' }); return true; }
  return false;
}
function again(s: State) {
  s.events.push({ k: s.dice === 6 || s.lastDice === 6 ? 'six' : 'again', p: s.cur });
  s.phase = s.players[s.cur].bot ? 'bot' : 'roll';
}
function passTurn(s: State) {
  s.sixes = 0; s.dice = 0;
  const active = s.players.filter((x) => !x.left);
  if (s.cfg.friends && active.length <= 1) { s.phase = 'won'; s.winner = s.players.findIndex((x) => !x.left); s.events.push({ k: 'won' }); return; }
  for (let i = 0; i < s.players.length * 2; i++) {
    s.cur = (s.cur + 1) % s.players.length;
    if (s.cur === 0) s.round++;
    if (!s.players[s.cur].left) break;
  }
  s.phase = s.players[s.cur].bot ? 'bot' : 'roll';
}

/** A player left a friends game: their tokens leave the board; the last one left wins. */
export function leavePlayer(s: State, p: number) {
  const pl = s.players[p]; if (!pl || pl.left) return;
  pl.left = true; pl.tokens = pl.tokens.map(() => -1);
  if (s.phase === 'won' || s.phase === 'lost') return;
  if (s.cur === p) passTurn(s);
  else if (s.players.filter((x) => !x.left).length <= 1) { s.phase = 'won'; s.winner = s.players.findIndex((x) => !x.left); s.events.push({ k: 'won' }); }
}

// ---------------------------------------------------------------- choosing a move (bots, hints, test player)

/** How good is moving token t with roll d for player p (higher = better). */
export function moveValue(s: State, p: number, t: number, d: number): number {
  const pl = s.players[p], rel = pl.tokens[t];
  if (rel < 0) return 40 + (danger(s, p, 0) ? -15 : 0);
  let to = rel + d;
  const a0 = absOf(pl.color, to);
  if (a0 >= 0 && s.cfg.boosts.includes(a0) && to + 3 <= HOME) to += 3;
  let v = d;
  if (to >= HOME) v += 60;
  else if (to > 50) v += 25;
  const a = absOf(pl.color, to);
  if (a >= 0 && !SAFE.has(a)) {
    let victims = 0;
    s.players.forEach((o, i) => { if (i !== p && !o.left) victims += o.tokens.filter((r) => absOf(o.color, r) === a).length; });
    v += victims * (55 + (s.cfg.goal === 'capture' && p === 0 ? 40 : 0));
  }
  if (a >= 0 && SAFE.has(a)) v += 12;
  if (rel >= 0 && rel <= 50 && danger(s, p, rel)) v += 18;   // escaping danger
  if (to <= 50 && danger(s, p, to)) v -= 22;                // walking into danger
  v += rel * 0.15;                                          // prefer advanced tokens a little
  return v;
}
/** Could an opponent land on this square (rel of player p) with one roll? */
function danger(s: State, p: number, rel: number) {
  const a = absOf(s.players[p].color, rel);
  if (a < 0 || SAFE.has(a)) return false;
  return s.players.some((o, i) => i !== p && !o.left && o.tokens.some((r) => { const b = absOf(o.color, r); if (b < 0 && !(r < 0 && absOf(o.color, 0) === a)) return false; const gap = ((a - (b < 0 ? absOf(o.color, 0) - 6 : b)) % 52 + 52) % 52; return gap >= 1 && gap <= 6; }));
}
/** The best token to move (or a random legal one with chance 1 − skill). */
export function bestMove(s: State, p: number, skill: number, r: () => number = () => nextRand(s)): number | null {
  const legal = legalMoves(s, p, s.dice);
  if (!legal.length) return null;
  if (legal.length > 1 && r() > skill) return legal[Math.floor(r() * legal.length)];
  let best = legal[0], bv = -1e9;
  for (const t of legal) { const v = moveValue(s, p, t, s.dice); if (v > bv) { bv = v; best = t; } }
  return best;
}

/** The roll leaves no real choice (one token, or all movable tokens stand together): that token, else null. */
export function onlyChoice(s: State, p: number): number | null {
  const legal = legalMoves(s, p, s.dice);
  if (!legal.length) return null;
  return new Set(legal.map((t) => s.players[p].tokens[t])).size === 1 ? legal[0] : null;
}

export function botTurn(s: State) {
  if (s.phase !== 'bot') return;
  const p = s.cur;
  startRoll(s);
  if ((s.phase as State['phase']) === 'choose') move(s, bestMove(s, p, s.cfg.botSkill)!);
}

export function starsFor(s: State) {
  if (s.phase !== 'won' || s.cfg.friends) return 0;
  return s.yourTurns <= s.cfg.star3 ? 3 : s.yourTurns <= s.cfg.star2 ? 2 : 1;
}
export function scoreOf(s: State) {
  const me = s.players[0];
  let sc = me.home * 150 + me.captures * 90 + me.tokens.reduce((a, r) => a + Math.max(0, Math.min(HOME, r)) * 3, 0);
  if (s.phase === 'won') sc += 1000 + Math.max(0, Math.min(25, s.cfg.par + 8 - s.yourTurns)) * 30 + (s.cfg.tough ? 300 : 0);
  return Math.round(Math.min(4000, sc));
}
export const GOAL_TEXT: Record<Goal, (c: LevelConfig) => string> = {
  race: (c) => `Get all ${c.tokens} tokens home before ${c.bots === 1 ? 'the bot' : `the ${c.bots} bots`}`,
  capture: (c) => `Knock out ${c.target} bot token${c.target > 1 ? 's' : ''} before a bot gets all home`,
  rush: (c) => `Get ${c.target} token${c.target > 1 ? 's' : ''} home in ${c.maxTurns} rolls`,
};
