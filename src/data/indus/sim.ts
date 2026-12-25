// Copy of skrimfront src/lib/indus (Indus Seal Decoder's rules), kept the same so the server can replay the daily puzzle. Re-copy when the app rules change.
/**
 * Indus Seal Decoder — the rules of one puzzle. A clay board of n × n tags;
 * each tag gets one of n seals so that every row and every column has each
 * seal once (the traders' rule). Some tags come stamped already. Clues add
 * more rules: a balance between two tags says the left (or upper) bundle is
 * heavier (its seal's number is bigger); a trade route says the seals rise in
 * order along it. Every puzzle has exactly one answer, found by logic alone.
 *
 * Only whole frames are counted (60 a second), so a solve plays the same way
 * everywhere and the server can replay it. Every move is a short code:
 * p<r><c><v> stamps seal v (0 clears) on row r, column c; h asks for a hint
 * (the first tag in reading order that is empty or wrong gets its seal, and
 * is locked); u undoes the last stamp.
 */
export const FPS = 60;
export const DT = 1 / FPS;
export const MAX_FRAMES = 30 * 60 * FPS;

export type Clue = { kind: 'gt'; a: number; b: number } | { kind: 'route'; cells: number[] };
export type Goal = { kind: 'nohint' } | { kind: 'time' } | { kind: 'clean' };
export interface IndusLevel {
  id: number; part: number; seed: number;
  n: number;
  /** stamped tags (0 = empty), and the one answer */
  givens: number[];
  solution: number[];
  clues: Clue[];
  /** which seal picture stands for 1 … n */
  seals: number[];
  par: number;
  goal: Goal;
  kind: 'normal' | 'challenge' | 'boss' | 'finale';
}

export interface IndusState {
  f: number;
  grid: number[];
  locked: boolean[];
  undo: [number, number][];
  hints: number; wrong: number; stamps: number;
  done: boolean; solved: boolean;
  /** the last frame's stamp, for sounds and the turning seal */
  ev: { cell: number; v: number; hint: boolean } | null;
}

export function initState(l: IndusLevel): IndusState {
  return { f: 0, grid: [...l.givens], locked: l.givens.map((v) => v > 0), undo: [], hints: 0, wrong: 0, stamps: 0, done: false, solved: false, ev: null };
}

export const okCode = (c: string) => /^p[0-5][0-5][0-6]$/.test(c) || c === 'h' || c === 'u';

export function step(l: IndusLevel, s: IndusState, codes: string[]): void {
  if (s.done) return;
  s.ev = null;
  for (const c of codes) {
    if (!okCode(c)) continue;
    if (c === 'u') {
      const last = s.undo.pop();
      if (last && !s.locked[last[0]]) s.grid[last[0]] = last[1];
      continue;
    }
    if (c === 'h') {
      const at = s.grid.findIndex((v, i) => v !== l.solution[i]);
      if (at < 0) continue;
      s.grid[at] = l.solution[at]; s.locked[at] = true; s.hints++;
      s.ev = { cell: at, v: l.solution[at], hint: true };
      continue;
    }
    const r = +c[1], col = +c[2], v = +c[3];
    if (r >= l.n || col >= l.n || v > l.n) continue;
    const i = r * l.n + col;
    if (s.locked[i] || s.grid[i] === v) continue;
    s.undo.push([i, s.grid[i]]);
    if (s.undo.length > 200) s.undo.shift();
    s.grid[i] = v; s.stamps++;
    if (v && v !== l.solution[i]) s.wrong++;
    s.ev = { cell: i, v, hint: false };
  }
  s.f++;
  if (s.grid.every((v, i) => v === l.solution[i])) { s.done = true; s.solved = true; }
  else if (s.f >= MAX_FRAMES) s.done = true;
}

export function replay(l: IndusLevel, inputs: { f: number; c: string }[]): IndusState {
  const s = initState(l);
  const by = new Map<number, string[]>();
  for (const i of inputs) { const a = by.get(i.f) ?? []; a.push(i.c); by.set(i.f, a); }
  while (!s.done) step(l, s, by.get(s.f) ?? []);
  return s;
}

/** Tags that break the traders' rule right now (the same seal twice in a row or column), shown in red. */
export function clashes(l: IndusLevel, grid: number[]): Set<number> {
  const out = new Set<number>();
  const n = l.n;
  for (let i = 0; i < n * n; i++) {
    const v = grid[i]; if (!v) continue;
    const r = Math.floor(i / n), c = i % n;
    for (let k = 0; k < n; k++) {
      if (k !== c && grid[r * n + k] === v) out.add(i);
      if (k !== r && grid[k * n + c] === v) out.add(i);
    }
  }
  return out;
}

export interface Result { won: boolean; stars: number; score: number; secs: number; hints: number; wrong: number }

export function goalMet(l: IndusLevel, s: IndusState): boolean {
  const secs = s.f / FPS;
  return l.goal.kind === 'nohint' ? s.hints === 0 : l.goal.kind === 'time' ? secs <= l.par : s.wrong === 0;
}

export function result(l: IndusLevel, s: IndusState): Result {
  const secs = Math.round(s.f / FPS);
  if (!s.solved) return { won: false, stars: 0, score: 0, secs, hints: s.hints, wrong: s.wrong };
  const quick = Math.min(1000, Math.max(0, l.par - secs) * 10);
  const score = Math.max(300, Math.min(3000, 1000 + quick + (s.hints === 0 ? 600 : 0) + l.n * 60 - s.hints * 200 - s.wrong * 60));
  const g = goalMet(l, s);
  const stars = 1 + (g ? 1 : 0) + (g && s.hints === 0 && s.wrong === 0 && secs <= l.par ? 1 : 0);
  return { won: true, stars, score, secs, hints: s.hints, wrong: s.wrong };
}

/** A careful solver that stamps the answer tag by tag, a little over a second apart (it never guesses). */
export function carefulInputs(l: IndusLevel): { inputs: { f: number; c: string }[]; state: IndusState } {
  const s = initState(l);
  const inputs: { f: number; c: string }[] = [];
  const todo = l.solution.map((v, i) => [i, v]).filter(([i]) => !l.givens[i]);
  let next = 30;
  while (!s.done) {
    const codes: string[] = [];
    if (s.f === next && todo.length) { const [i, v] = todo.shift()!; codes.push(`p${Math.floor(i / l.n)}${i % l.n}${v}`); next += 70; }
    for (const c of codes) inputs.push({ f: s.f, c });
    step(l, s, codes);
  }
  return { inputs, state: s };
}
