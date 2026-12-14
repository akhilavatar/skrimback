// COPY of the phone app's src/lib/snl/engine.ts (main-app repo) — keep the two identical
// (only the import below differs: ".js" for Node ESM). The server runs it so
// online party games roll the dice and check every move here.
/**
 * Snakes & Ladders — 10,000 levels, each with its own board. Pure logic.
 *
 * Every turn you roll TWO dice and choose one to move by (Levels 1–3: one
 * die), so you can steer away from snakes and onto ladders. A 6 gives
 * another turn (max 2 in a row). You must land exactly on 100 (too much
 * bounces back). Special squares arrive level by level: ⚡ boost (+3),
 * ⭐ stars to collect, 🛡️ shield (blocks the next snake), 🌀 portals,
 * 🟫 mud (miss a turn) and moving snakes (their head swaps between two
 * squares every round).
 *
 * Goals: RACE the bots to 100, reach 100 within N ROLLS, or COLLECT the
 * stars and finish within N rolls. Difficulty grows with t = log10(level)/4:
 * more and longer snakes (some guarding the 90s), fewer ladders, more and
 * smarter bots. Tough every 10th, extra tough every 50th, breather on 5s.
 *
 * The whole state is plain JSON (the dice seed lives in it), so a
 * half-played level can be saved on the server and continued anywhere.
 */
import { EASED_LEVELS } from './levelFixes.js';

export const MAX_LEVEL = 10_000;
const EASED = new Set(EASED_LEVELS);

export function hash(...n: number[]) {
  let h = 2166136261;
  for (const v of n) { h ^= v | 0; h = Math.imul(h, 16777619); h ^= h >>> 13; }
  return h >>> 0;
}
/** mulberry32 step on a stored seed (so the state can be saved). */
export function nextRand(o: { seed: number }) {
  o.seed = (o.seed + 0x6d2b79f5) >>> 0;
  let t = o.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export function rng(seed: number) { const o = { seed: seed >>> 0 }; return () => nextRand(o); }

// ---------------------------------------------------------------- board

export interface Snake { head: number; tail: number; head2?: number }  // head2: moving snake
export interface Ladder { foot: number; top: number }
export type Special = 'boost' | 'star' | 'shield' | 'portal' | 'mud';
export interface Board { snakes: Snake[]; ladders: Ladder[]; specials: Record<number, Special>; portals: [number, number][] }

export type Goal = 'race' | 'rolls' | 'collect';
export interface LevelConfig {
  level: number; goal: Goal; tough: boolean; superTough: boolean; breather: boolean; eased: boolean;
  twoDice: boolean; bots: number; botSkill: number; botHead: number; botDice: 1 | 2;
  maxTurns: number; starsNeeded: number; par: number;
  /** rolls for ★★★ / ★★ (fast and median runs of a careful player) */
  star3: number; star2: number;
  /** friends game: everyone is a person, whoever reaches 100 first wins */
  friends?: boolean;
  board: Board;
}

const EARLY: Goal[] = ['rolls', 'race', 'rolls', 'race', 'race', 'rolls', 'race', 'collect', 'race', 'race', 'rolls', 'collect', 'race', 'rolls', 'race', 'collect', 'race', 'rolls', 'collect', 'race'];
export function goalFor(level: number): Goal {
  if (level <= EARLY.length) return EARLY[level - 1];
  const r = (hash(level, 51) % 100) / 100;
  return r < 0.5 ? 'race' : r < 0.75 ? 'rolls' : 'collect';
}

function genBoard(L: number, k: number, opts: { tough: boolean; superTough: boolean; eased: boolean }): Board {
  const r = rng(hash(L, 9090));
  const used = new Set<number>([1, 100]);
  const free = (n: number) => n > 1 && n < 100 && !used.has(n);
  const pick = (lo: number, hi: number) => { for (let i = 0; i < 60; i++) { const n = lo + Math.floor(r() * (hi - lo + 1)); if (free(n)) return n; } return -1; };
  const ladders: Ladder[] = [];
  const nL = Math.max(3, 7 - Math.round(4 * k) + (opts.eased ? 2 : 0) - (opts.superTough ? 1 : 0));
  // ladders never cross each other (keeps the board readable)
  const crosses = (a: number, b: number) => ladders.some((l) => segCross(cellXY(a), cellXY(b), cellXY(l.foot), cellXY(l.top)));
  for (let i = 0, tries = 0; i < nL && tries < 40; tries++) {
    const foot = pick(2, 80); if (foot < 0) continue;
    const len = 10 + Math.floor(r() * (28 - 10 * k));
    let top = Math.min(99, foot + len);
    // a ladder must climb at least one row
    if (Math.floor((top - 1) / 10) === Math.floor((foot - 1) / 10)) top = Math.min(99, foot + 11);
    if (!free(top) || crosses(foot, top)) continue;
    used.add(foot); used.add(top); ladders.push({ foot, top }); i++;
  }
  const snakes: Snake[] = [];
  const nS = 5 + Math.round(6 * k) + (opts.tough ? 1 : 0) + (opts.superTough ? 1 : 0) - (opts.eased ? 3 : 0);
  for (let i = 0; i < nS; i++) {
    // later levels: some snakes guard the top rows
    const guard = r() < 0.25 + 0.35 * k;
    const head = guard ? pick(82, 99) : pick(14, 97); if (head < 0) continue;
    const len = 8 + Math.floor(r() * (14 + 30 * k));
    let tail = Math.max(2, head - len);
    if (Math.floor((tail - 1) / 10) === Math.floor((head - 1) / 10)) tail = Math.max(2, head - 11);
    for (let j = 0; j < 8 && !free(tail); j++) tail = Math.max(2, tail - 1);
    if (!free(tail)) continue;
    used.add(head); used.add(tail);
    const s: Snake = { head, tail };
    if (L >= 80 && !opts.eased && r() < 0.15 + 0.3 * k) {
      const h2 = head + (r() < 0.5 ? 1 : -1) * (1 + Math.floor(r() * 2));
      if (free(h2) && h2 > tail + 9) { used.add(h2); s.head2 = h2; }
    }
    snakes.push(s);
  }
  const specials: Record<number, Special> = {};
  const portals: [number, number][] = [];
  const add = (kind: Special, n: number, lo = 3, hi = 97) => { for (let i = 0; i < n; i++) { const c = pick(lo, hi); if (c > 0) { used.add(c); specials[c] = kind; } } };
  if (L >= 6) add('boost', 1 + Math.floor(r() * 2));
  if (L >= 12) add('shield', 1);
  if (L >= 50 && !opts.eased) add('mud', 1 + Math.floor(k * 2), 20, 95);
  if (L >= 30) { const a = pick(5, 45), b = a > 0 ? pick(55, 95) : -1; if (a > 0 && b > 0) { used.add(a); used.add(b); specials[a] = 'portal'; specials[b] = 'portal'; portals.push([a, b]); } }
  return { snakes, ladders, specials, portals };
}

function segCross(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }, d: { x: number; y: number }) {
  const o = (p: typeof a, q: typeof a, r: typeof a) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
}

export function levelConfig(level: number): LevelConfig {
  const L = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  const cached = CFG.get(L); if (cached) return cached;
  const t = Math.log10(L) / 4;
  const tough = L % 10 === 0, superTough = L % 50 === 0, breather = L % 10 === 5, eased = EASED.has(L);
  const k = Math.max(0, Math.min(1, t + (tough ? 0.08 : 0) + (superTough ? 0.06 : 0) - (breather ? 0.08 : 0) - (eased ? 0.15 : 0)));
  const goal = goalFor(L);
  const board = genBoard(L, k, { tough, superTough, eased });
  const r = rng(hash(L, 3131));
  if (goal === 'collect') {
    const n = 4 + Math.round(2 * k);
    for (let i = 0, tries = 0; i < n && tries < 200; tries++) {
      const c = 8 + Math.floor(r() * 78);
      if (board.specials[c] || board.snakes.some((s) => s.head === c || s.tail === c || s.head2 === c) || board.ladders.some((l) => l.foot === c || l.top === c)) continue;
      board.specials[c] = 'star'; i++;
    }
  }
  const twoDice = L > 3;
  const cfg0: LevelConfig = {
    level: L, goal, tough, superTough, breather, eased, twoDice,
    bots: goal === 'race' ? Math.min(3, 1 + (k > 0.62 ? 1 : 0) + (superTough && !eased ? 1 : 0)) : 0, botDice: tough && k > 0.55 ? 2 : 1,
    botSkill: 0.15 + 0.5 * k, botHead: superTough && !eased && goal === 'race' ? Math.round(2 + 4 * k) : 0,
    maxTurns: 0, star3: 0, star2: 0, starsNeeded: goal === 'collect' ? Math.max(1, Object.values(board.specials).filter((x) => x === 'star').length - 1 - (breather || eased ? 1 : 0)) : 0, par: 0,
    board,
  };
  const runs = parRuns(cfg0);
  cfg0.par = runs[7]; cfg0.star3 = runs[4]; cfg0.star2 = runs[10];
  const slack = 1.75 - 0.45 * k + (breather ? 0.25 : 0) + (eased ? 0.35 : 0);
  cfg0.maxTurns = goal === 'race' ? 999 : Math.round(cfg0.par * slack + (goal === 'collect' ? 9 : 2));
  CFG.set(L, cfg0);
  return cfg0;
}
const CFG = new Map<number, LevelConfig>();

/** Turns a careful player usually needs (median of quick simulations). */
function parRuns(cfg: LevelConfig): number[] {
  const runs: number[] = [];
  for (let i = 0; i < 15; i++) {
    const s = newGame(cfg.level, 777 + i, { ...cfg, goal: 'race', maxTurns: 999, bots: 0 });
    let g = 0;
    while (s.phase !== 'won' && s.phase !== 'lost' && g++ < 300) {
      roll(s);
      const pickI = s.dice!.length > 1 ? bestDie(s, 0) : 0;
      choose(s, pickI);
      if (s.yourTurns > 200) break;
    }
    runs.push(s.yourTurns);
  }
  runs.sort((a, b) => a - b);
  return runs;
}

// ---------------------------------------------------------------- state

export interface Player { pos: number; shield: boolean; skip: boolean; bites: number; climbs: number; bot: boolean; left?: boolean }
export type Ev =
  | { k: 'step'; p: number; to: number }
  | { k: 'bounce'; p: number; to: number }
  | { k: 'ladder'; p: number; from: number; to: number }
  | { k: 'snake'; p: number; from: number; to: number }
  | { k: 'shield'; p: number; at: number }          // snake blocked
  | { k: 'getshield'; p: number; at: number }
  | { k: 'boost'; p: number; from: number; to: number }
  | { k: 'portal'; p: number; from: number; to: number }
  | { k: 'mud'; p: number; at: number }
  | { k: 'skip'; p: number }
  | { k: 'star'; p: number; at: number }
  | { k: 'six'; p: number }
  | { k: 'finish'; p: number }
  | { k: 'won' } | { k: 'lost' };

export interface State {
  cfg: LevelConfig;
  seed: number;
  players: Player[];
  cur: number;
  phase: 'roll' | 'choose' | 'bot' | 'won' | 'lost';
  dice: number[] | null;
  lastDice: number[];      // the dice of the last move (to show a bot's roll)
  lastPick: number;
  sixes: number;
  yourTurns: number;
  stars: number[];          // star squares still on the board
  collected: number;
  round: number;
  winner: number;
  events: Ev[];             // everything that happened (the screen animates new ones)
}

export function newGame(level: number, attempt = 0, cfgIn?: LevelConfig): State {
  const cfg = cfgIn ?? levelConfig(level);
  const players: Player[] = [{ pos: 0, shield: false, skip: false, bites: 0, climbs: 0, bot: false }];
  for (let i = 0; i < cfg.bots; i++) players.push({ pos: cfg.botHead, shield: false, skip: false, bites: 0, climbs: 0, bot: true });
  return {
    cfg, seed: hash(cfg.level, attempt, 4711), players, cur: 0, phase: 'roll', dice: null, lastDice: [], lastPick: 0, sixes: 0, yourTurns: 0,
    stars: Object.entries(cfg.board.specials).filter(([, v]) => v === 'star').map(([c]) => Number(c)), collected: 0, round: 0, winner: -1, events: [],
  };
}

/** Where the head of a snake is this round (moving snakes swap every round). */
export function snakeHead(s: State, sn: Snake) { return sn.head2 && s.round % 2 === 1 ? sn.head2 : sn.head; }

function dieRoll(s: State) { return 1 + Math.floor(nextRand(s) * 6); }

export function roll(s: State) {
  if (s.phase !== 'roll' || s.players[s.cur].bot) return;
  s.dice = s.cfg.twoDice ? [dieRoll(s), dieRoll(s)] : [dieRoll(s)];
  s.phase = 'choose';
}

/** Where a move would end (no state change) — used by bots, hints and the test player. */
export function preview(s: State, p: number, value: number): { pos: number; danger: boolean; gain: number } {
  const pl = s.players[p];
  let pos = pl.pos + value;
  if (pos > 100) pos = 200 - pos;
  const b = s.cfg.board;
  let danger = false;
  const sp = b.specials[pos];
  if (sp === 'boost') pos = Math.min(100, pos + 3);
  else if (sp === 'portal') { const pr = b.portals.find((x) => x[0] === pos || x[1] === pos); if (pr) pos = pr[0] === pos ? pr[1] : pr[0]; }
  const lad = b.ladders.find((l) => l.foot === pos); if (lad) pos = lad.top;
  const sn = b.snakes.find((x) => snakeHead(s, x) === pos);
  if (sn) { danger = true; if (!pl.shield) pos = sn.tail; }
  let gain = pos - pl.pos;
  if (b.specials[pos] === 'mud') gain -= 5;
  if (s.stars.includes(pos) || s.stars.some((c) => c > pl.pos && c <= pl.pos + value)) gain += s.cfg.goal === 'collect' ? 15 : 0;
  if (pos === 100) gain += 50;
  return { pos, danger, gain };
}
export function bestDie(s: State, p: number) {
  const d = s.dice!; if (d.length < 2) return 0;
  const a = preview(s, p, d[0]).gain, b = preview(s, p, d[1]).gain;
  return a >= b ? 0 : 1;
}

/** Move the current player by the chosen die. */
export function choose(s: State, index: number) {
  if (s.phase !== 'choose' || !s.dice) return;
  const i = Math.max(0, Math.min(s.dice.length - 1, index));
  s.lastDice = [...s.dice]; s.lastPick = i;
  move(s, s.cur, s.dice[i]);
}

function move(s: State, p: number, value: number) {
  const pl = s.players[p], b = s.cfg.board, ev = s.events;
  if (!pl.bot) s.yourTurns++;
  const from = pl.pos;
  let pos = from;
  let dir = 1, bounced = false;
  for (let i = 0; i < value; i++) {
    if (pos === 100) { dir = -1; bounced = true; }
    pos += dir;
    ev.push({ k: bounced ? 'bounce' : 'step', p, to: pos });
    if (!pl.bot && s.stars.includes(pos)) { s.stars = s.stars.filter((c) => c !== pos); s.collected++; ev.push({ k: 'star', p, at: pos }); }
  }
  // specials, ladders, snakes (can chain once: boost → ladder etc.)
  for (let guard = 0; guard < 3; guard++) {
    const sp = b.specials[pos];
    if (sp === 'boost') { const to = Math.min(100, pos + 3); ev.push({ k: 'boost', p, from: pos, to }); grabStars(s, p, pos, to); pos = to; }
    else if (sp === 'portal') { const pr = b.portals.find((x) => x[0] === pos || x[1] === pos); if (pr) { const to = pr[0] === pos ? pr[1] : pr[0]; ev.push({ k: 'portal', p, from: pos, to }); pos = to; } }
    else if (sp === 'shield' && !pl.shield) { pl.shield = true; ev.push({ k: 'getshield', p, at: pos }); }
    const lad = b.ladders.find((l) => l.foot === pos);
    if (lad) { ev.push({ k: 'ladder', p, from: pos, to: lad.top }); grabStars(s, p, pos, lad.top); pos = lad.top; pl.climbs++; continue; }
    const sn = b.snakes.find((x) => snakeHead(s, x) === pos);
    if (sn) {
      if (pl.shield) { pl.shield = false; ev.push({ k: 'shield', p, at: pos }); }
      else { ev.push({ k: 'snake', p, from: pos, to: sn.tail }); pos = sn.tail; pl.bites++; continue; }
    }
    break;
  }
  if (!pl.bot && s.stars.includes(pos)) { s.stars = s.stars.filter((c) => c !== pos); s.collected++; ev.push({ k: 'star', p, at: pos }); }
  if (b.specials[pos] === 'mud') { pl.skip = true; ev.push({ k: 'mud', p, at: pos }); }
  pl.pos = pos;
  s.dice = null;
  if (pos === 100) { ev.push({ k: 'finish', p }); return endCheck(s, p); }
  // out of rolls?
  if (!pl.bot && s.cfg.goal !== 'race' && s.yourTurns >= s.cfg.maxTurns) { s.phase = 'lost'; ev.push({ k: 'lost' }); return; }
  // a 6 = roll again (max 2 in a row)
  if (value === 6 && s.sixes < 2 && !pl.skip) { s.sixes++; ev.push({ k: 'six', p }); s.phase = pl.bot ? 'bot' : 'roll'; return; }
  nextPlayer(s);
}

/** Stars on squares a boost or ladder carries you past are picked up too. */
function grabStars(s: State, p: number, from: number, to: number) {
  if (s.players[p].bot) return;
  for (const c of [...s.stars]) if (c > from && c <= to) { s.stars = s.stars.filter((x) => x !== c); s.collected++; s.events.push({ k: 'star', p, at: c }); }
}

function endCheck(s: State, p: number) {
  const g = s.cfg.goal;
  if (s.cfg.friends) { s.phase = 'won'; s.winner = p; s.events.push({ k: 'won' }); return; }
  if (p === 0) {
    if (g === 'collect' && s.collected < s.cfg.starsNeeded) { s.phase = 'lost'; s.events.push({ k: 'lost' }); return; }
    s.phase = 'won'; s.winner = 0; s.events.push({ k: 'won' }); return;
  }
  s.phase = 'lost'; s.winner = p; s.events.push({ k: 'lost' });
}

function nextPlayer(s: State) {
  s.sixes = 0;
  const active = s.players.filter((pl) => !pl.left);
  if (s.cfg.friends && active.length <= 1) { const w = s.players.findIndex((pl) => !pl.left); s.phase = 'won'; s.winner = Math.max(0, w); s.events.push({ k: 'won' }); return; }
  for (let i = 0; i < s.players.length * 2 + 1; i++) {
    s.cur = (s.cur + 1) % s.players.length;
    if (s.cur === 0) s.round++;
    const pl = s.players[s.cur];
    if (pl.left) continue;
    if (pl.skip) { pl.skip = false; s.events.push({ k: 'skip', p: s.cur }); continue; }
    break;
  }
  s.phase = s.players[s.cur].bot ? 'bot' : 'roll';
}

/**
 * A game between 2–4 people (same phone or an online party room) on the
 * board of `boardLevel`: a race, no bots, no stars. `seed` decides the dice.
 */
export function newFriendsGame(boardLevel: number, players: number, seed: number): State {
  const base = levelConfig(boardLevel);
  const specials = Object.fromEntries(Object.entries(base.board.specials).filter(([, v]) => v !== 'star')) as Board['specials'];
  const cfg: LevelConfig = { ...base, goal: 'race', bots: 0, botHead: 0, friends: true, maxTurns: 999, starsNeeded: 0, board: { ...base.board, specials } };
  const s = newGame(boardLevel, 0, cfg);
  s.seed = seed >>> 0;
  s.players = Array.from({ length: Math.max(2, Math.min(4, players)) }, () => ({ pos: 0, shield: false, skip: false, bites: 0, climbs: 0, bot: false }));
  s.stars = [];
  return s;
}

/** A player left a friends game: their turns are skipped; the last one left wins. */
export function leavePlayer(s: State, p: number) {
  const pl = s.players[p]; if (!pl || pl.left) return;
  pl.left = true;
  if (s.phase === 'won' || s.phase === 'lost') return;
  if (s.cur === p) { s.dice = null; nextPlayer(s); }
  else if (s.players.filter((x) => !x.left).length <= 1) { s.phase = 'won'; s.winner = s.players.findIndex((x) => !x.left); s.events.push({ k: 'won' }); }
}

/** The current bot rolls, picks (smart bots pick well) and moves. */
export function botTurn(s: State) {
  if (s.phase !== 'bot') return;
  // bots roll one die; on tough levels late on they roll two (and pick by skill)
  s.dice = s.cfg.twoDice && s.cfg.botDice === 2 ? [dieRoll(s), dieRoll(s)] : [dieRoll(s)];
  let i = 0;
  if (s.dice.length > 1) i = nextRand(s) < s.cfg.botSkill ? bestDie(s, s.cur) : Math.floor(nextRand(s) * 2);
  const v = s.dice[i];
  s.lastDice = [...s.dice]; s.lastPick = i;
  s.phase = 'choose';
  move(s, s.cur, v);
}

export function starsFor(s: State): number {
  if (s.phase !== 'won') return 0;
  const t = s.yourTurns;
  return t <= s.cfg.star3 ? 3 : t <= s.cfg.star2 ? 2 : 1;
}
export function scoreOf(s: State): number {
  const me = s.players[0];
  let sc = me.pos * 5 + Math.min(10, me.climbs) * 25 + s.collected * 80;
  if (s.phase === 'won') {
    const spare = Math.max(0, Math.min(25, s.cfg.par + 8 - s.yourTurns));
    sc += 1000 + spare * 40 + (s.cfg.tough ? 300 : 0) + (me.shield ? 100 : 0);
  }
  return Math.round(Math.min(4000, sc));
}
export const GOAL_TEXT: Record<Goal, (c: LevelConfig) => string> = {
  race: (c) => `Reach 100 before ${c.bots === 1 ? 'the bot' : `all ${c.bots} bots`}${c.botHead ? ` (they start on ${c.botHead})` : ''}`,
  rolls: (c) => `Reach 100 in ${c.maxTurns} rolls`,
  collect: (c) => `Collect ${c.starsNeeded} ⭐ and reach 100 in ${c.maxTurns} rolls`,
};

// ---------------------------------------------------------------- geometry (shared by 2D and 3D)

/** Board square → board coordinates (x right, y up the board), 1 unit per square, centre (0,0). */
export function cellXY(n: number): { x: number; y: number } {
  if (n <= 0) return { x: -5.1, y: -4.5 };
  const i = n - 1, row = Math.floor(i / 10), c = i % 10, col = row % 2 ? 9 - c : c;
  return { x: col - 4.5, y: row - 4.5 };
}
/** A wiggly path from a snake's head to its tail (same for 2D and 3D). */
export function snakePath(head: number, tail: number, n = 28): { x: number; y: number }[] {
  const a = cellXY(head), b = cellXY(tail);
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len;
  const waves = Math.max(1, Math.round(len / 2.6));
  const amp = Math.min(0.55, 0.18 + len * 0.05);
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, w = Math.sin(t * Math.PI * 2 * waves) * amp * Math.sin(t * Math.PI);
    out.push({ x: a.x + dx * t + nx * w, y: a.y + dy * t + ny * w });
  }
  return out;
}
