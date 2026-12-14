// COPY of the phone app's src/lib/quiz/gen/index.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Quiz Battle rooms.
/**
 * Auto-made quiz questions, built from the checked lists in data.ts:
 * capitals (both ways), continents, currencies, Indian state capitals,
 * chemical elements, Roman numerals, days of the week, maths, spelling and
 * odd-one-out. Fully deterministic — the same list every time, on the phone
 * and on the server.
 */
import { COUNTRIES, CURRENCIES, ELEMENTS, ODD_GROUPS, SPELL_WORDS, STATES } from './data.js';

export interface RawQ { d: 1 | 2 | 3; cat: string; q: string; a: [string, string, string, string]; gen?: true }

function hash(...n: number[]) {
  let h = 2166136261;
  for (const v of n) { h ^= v | 0; h = Math.imul(h, 16777619); h ^= h >>> 13; }
  return h >>> 0;
}
function rnd(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0; let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Three different picks from `pool` (not equal to `not`), seeded. */
function pick3<T>(pool: T[], not: T[], r: () => number, key: (x: T) => string = String): T[] {
  const bad = new Set(not.map(key)), out: T[] = [], seen = new Set<string>();
  let g = 0;
  while (out.length < 3 && g++ < 500) {
    const x = pool[Math.floor(r() * pool.length)], k = key(x);
    if (bad.has(k) || seen.has(k)) continue;
    seen.add(k); out.push(x);
  }
  return out;
}
const four = (c: string, w: string[]) => [c, w[0], w[1], w[2]] as [string, string, string, string];

// ---------------------------------------------------------------- places

function capitals(out: RawQ[]) {
  const r = rnd(11);
  for (const [country, cap, cont, fame] of COUNTRIES) {
    const same = COUNTRIES.filter((c) => c[2] === cont && c[0] !== country);
    const pool = same.length >= 3 ? same : COUNTRIES.filter((c) => c[0] !== country);
    const d = fame as 1 | 2 | 3;
    if (cap !== country) {
      const w = pick3(pool, [], r, (c) => c[1]).map((c) => c[1]);
      if (w.length === 3 && !w.includes(cap)) out.push({ d, cat: 'geography', q: `What is the capital of ${country}?`, a: four(cap, w) });
      const w2 = pick3(pool, [], r, (c) => c[0]).map((c) => c[0]);
      if (w2.length === 3) out.push({ d: Math.min(3, d + 1) as 1 | 2 | 3, cat: 'geography', q: `${cap} is the capital of which country?`, a: four(country, w2) });
    }
  }
  // continents (transcontinental countries are not in the list)
  const CONT = ['Asia', 'Europe', 'Africa', 'North America', 'South America', 'Oceania'];
  for (const [country, , cont, fame] of COUNTRIES) {
    if (fame === 1 && ['India', 'China', 'Japan', 'France', 'Germany', 'Italy', 'United Kingdom', 'United States'].includes(country)) continue;
    const w = pick3(CONT, [cont], r);
    out.push({ d: fame === 3 ? 2 : 1, cat: 'geography', q: `In which continent is ${country}?`, a: four(cont, w) });
  }
  // currencies
  const names = [...new Set(CURRENCIES.map((c) => c[1]))];
  for (const [country, cur, only] of CURRENCIES) {
    const w = pick3(names, [cur], r);
    out.push({ d: 2, cat: 'world', q: `What is the currency of ${country}?`, a: four(cur, w) });
    if (only && !/rupee|dollar|peso|pound|krone|krona|franc|riyal|rial|dinar|dirham|shilling|euro/i.test(cur)) {
      const others = CURRENCIES.filter((c) => c[1] !== cur).map((c) => c[0]);
      const w2 = pick3([...new Set(others)], [country], r);
      out.push({ d: 3, cat: 'world', q: `Which country uses the ${cur} as its currency?`, a: four(country, w2) });
    }
  }
  // Indian states and UTs
  for (const [st, cap] of STATES) {
    if (st === cap) continue;
    const w = pick3(STATES.map((x) => x[1]), [cap], r);
    out.push({ d: ['Maharashtra', 'Tamil Nadu', 'West Bengal', 'Karnataka', 'Telangana', 'Rajasthan', 'Bihar', 'Uttar Pradesh', 'Kerala', 'Gujarat', 'Delhi'].includes(st) ? 1 : 2,
      cat: 'india', q: `What is the capital of ${st}?`, a: four(cap, w) });
    if (cap === 'Chandigarh' || cap === 'New Delhi') continue; // shared / national capital: no reverse question
    const w2 = pick3(STATES.map((x) => x[0]), [st], r);
    out.push({ d: 2, cat: 'india', q: `${cap} is the capital of which Indian state or union territory?`, a: four(st, w2) });
  }
}

// ---------------------------------------------------------------- science

function elements(out: RawQ[]) {
  const r = rnd(23);
  const famous = new Set(['H', 'He', 'C', 'N', 'O', 'Na', 'Mg', 'Al', 'Si', 'S', 'Cl', 'K', 'Ca', 'Fe', 'Cu', 'Zn', 'Ag', 'Au', 'Hg', 'Pb', 'Sn', 'U', 'Ne', 'P', 'I']);
  ELEMENTS.forEach(([sym, name], i) => {
    const near = ELEMENTS.filter((_, j) => j !== i && Math.abs(j - i) <= 12);
    const easy = famous.has(sym);
    out.push({ d: easy ? 2 : 3, cat: 'science', q: `Which element has the chemical symbol ${sym}?`, a: four(name, pick3(near, [], r, (e) => e[1]).map((e) => e[1])) });
    out.push({ d: easy ? 2 : 3, cat: 'science', q: `What is the chemical symbol for ${name}?`, a: four(sym, pick3(near, [], r, (e) => e[0]).map((e) => e[0])) });
    if (i < 30 || easy) out.push({ d: 3, cat: 'science', q: `Which element has the atomic number ${i + 1}?`, a: four(name, pick3(near.filter((e) => Math.abs(ELEMENTS.indexOf(e) - i) <= 4), [], r, (e) => e[1]).map((e) => e[1])) });
  });
}

// ---------------------------------------------------------------- numbers

function roman(n: number) {
  const map: [number, string][] = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let s = '';
  for (const [v, t] of map) while (n >= v) { s += t; n -= v; }
  return s;
}
function romans(out: RawQ[]) {
  const nums = [...Array.from({ length: 60 }, (_, i) => i + 1), 64, 69, 75, 77, 84, 88, 90, 95, 99, 100, 150, 200, 250, 400, 444, 500, 600, 900, 999, 1000, 1947, 1950, 2000, 2024, 2026];
  const r = rnd(31);
  for (const n of nums) {
    const d: 1 | 2 | 3 = n <= 20 ? 1 : n <= 100 ? 2 : 3;
    const near = [n + 1, n - 1, n + 10, n - 10, n + 5, n - 5, n + 2, n * 2].filter((x) => x > 0 && x !== n);
    const w = pick3(near, [], r);
    out.push({ d, cat: 'maths', q: `What is ${n} in Roman numerals?`, a: four(roman(n), w.map(roman)) });
    if (n > 3) out.push({ d, cat: 'maths', q: `What number is the Roman numeral ${roman(n)}?`, a: four(String(n), w.map(String)) });
  }
}

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
function days(out: RawQ[]) {
  const r = rnd(41);
  for (let i = 0; i < 7; i++) {
    for (const n of [2, 3, 4, 5, 6, 8, 9, 10, 12, 15, 20, 25, 30, 45, 50, 100]) {
      const ans = DAYS[(i + n) % 7];
      out.push({ d: n <= 6 ? 1 : n <= 20 ? 2 : 3, cat: 'maths', q: `If today is ${DAYS[i]}, what day will it be ${n} days from now?`, a: four(ans, pick3(DAYS, [ans], r)) });
    }
    for (const n of [1, 2, 3]) {
      const ans = DAYS[(i - n + 7) % 7];
      out.push({ d: 1, cat: 'maths', q: `Which day comes ${n === 1 ? 'just' : `${n} days`} before ${DAYS[i]}?`, a: four(ans, pick3(DAYS, [ans, DAYS[i]], r)) });
    }
  }
}

/** Three believable wrong numbers near `ans`. */
function nearNums(ans: number, r: () => number, step = 1): string[] {
  const c = new Set<number>();
  const opts = [ans + step, ans - step, ans + 10 * step, ans - 10 * step, ans + 2 * step, ans - 2 * step, ans + 5 * step];
  const sw = String(Math.abs(ans)); if (sw.length >= 2) { const t = Number(sw[1] + sw[0] + sw.slice(2)); if (t !== Math.abs(ans)) opts.push(ans < 0 ? -t : t); }
  let g = 0;
  while (c.size < 3 && g++ < 100) { const v = opts[Math.floor(r() * opts.length)]; if (v !== ans && v > 0) c.add(v); }
  return [...c].map((v) => v.toLocaleString('en-IN'));
}
function maths(out: RawQ[]) {
  const r = rnd(53);
  const n = (x: number) => x.toLocaleString('en-IN');
  const push = (d: 1 | 2 | 3, q: string, ans: number, step = 1) => { const w = nearNums(ans, r, step); if (w.length === 3) out.push({ d, cat: 'maths', q, a: four(n(ans), w) }); };
  // tables
  for (let a = 2; a <= 12; a++) for (let b = 2; b <= 12; b++) if (a <= b) push(a <= 5 && b <= 10 ? 1 : 2, `What is ${a} × ${b}?`, a * b, a);
  for (let a = 13; a <= 25; a++) for (const b of [3, 4, 5, 6, 7, 8, 9]) push(3, `What is ${a} × ${b}?`, a * b, b);
  // addition / subtraction
  const rr = rnd(57);
  for (let i = 0; i < 560; i++) {
    const a = 10 + Math.floor(rr() * 89), b = 10 + Math.floor(rr() * 89);
    if (i % 2) push(1, `What is ${a} + ${b}?`, a + b); else if (a !== b) push(1, `What is ${Math.max(a, b)} − ${Math.min(a, b)}?`, Math.abs(a - b));
  }
  for (let i = 0; i < 300; i++) {
    const a = 100 + Math.floor(rr() * 899), b = 100 + Math.floor(rr() * 899);
    if (i % 2) push(2, `What is ${a} + ${b}?`, a + b, 10); else if (a !== b) push(2, `What is ${Math.max(a, b)} − ${Math.min(a, b)}?`, Math.abs(a - b), 10);
  }
  // two-digit × two-digit
  for (let i = 0; i < 220; i++) {
    const a = 11 + Math.floor(rr() * 39), b = 11 + Math.floor(rr() * 39);
    push(3, `What is ${a} × ${b}?`, a * b, 10);
  }
  // doubles and halves
  for (let i = 0; i < 70; i++) { const a = 6 + Math.floor(rr() * 194); push(1, `What is double ${a}?`, a * 2, 2); }
  for (let i = 0; i < 70; i++) { const a = 2 * (5 + Math.floor(rr() * 245)); push(1, `What is half of ${a}?`, a / 2, 1); }
  // division
  for (let a = 2; a <= 12; a++) for (let b = 2; b <= 12; b++) push(a * b <= 50 ? 1 : 2, `What is ${a * b} ÷ ${a}?`, b);
  // squares, cubes, roots
  for (let a = 2; a <= 30; a++) push(a <= 12 ? 2 : 3, `What is ${a} squared (${a}²)?`, a * a, a <= 12 ? 1 : 10);
  for (let a = 2; a <= 30; a++) push(a <= 12 ? 2 : 3, `What is the square root of ${n(a * a)}?`, a);
  for (let a = 2; a <= 12; a++) push(3, `What is ${a} cubed (${a}³)?`, a * a * a, 10);
  // percentages and fractions
  for (const p of [10, 20, 25, 50, 75, 5, 15, 40]) for (const base of [40, 80, 120, 200, 240, 360, 400, 500, 600, 800, 1000, 1200]) {
    const ans = (p * base) / 100; if (!Number.isInteger(ans)) continue;
    push(p === 50 || p === 10 ? 1 : p === 25 || p === 20 ? 2 : 3, `What is ${p}% of ${n(base)}?`, ans, Math.max(1, Math.round(ans / 10)));
  }
  for (const [num, den] of [[1, 2], [1, 3], [1, 4], [3, 4], [2, 3], [1, 5], [2, 5], [3, 5], [1, 8], [3, 8], [1, 10], [7, 10]]) for (const base of [24, 40, 60, 120, 240, 360]) {
    const ans = (num * base) / den; if (!Number.isInteger(ans)) continue;
    push(num === 1 && den <= 4 ? 1 : 2, `What is ${num}/${den} of ${base}?`, ans, Math.max(1, Math.round(ans / 8)));
  }
  // money, time, measures
  for (const [q, ans, d, st] of [
    ['How many minutes are in 2 hours?', 120, 1, 10], ['How many minutes are in 3 hours?', 180, 1, 10], ['How many minutes are in 1½ hours?', 90, 1, 10],
    ['How many seconds are in 5 minutes?', 300, 1, 10], ['How many seconds are in an hour?', 3600, 2, 100], ['How many hours are in 3 days?', 72, 1, 1],
    ['How many hours are in a week?', 168, 2, 10], ['How many days are in 4 weeks?', 28, 1, 1], ['How many days are in a leap year?', 366, 1, 1],
    ['How many months are in 3 years?', 36, 1, 1], ['How many grams are in 2.5 kg?', 2500, 2, 100], ['How many metres are in 3.5 km?', 3500, 2, 100],
    ['How many centimetres are in 4 metres?', 400, 1, 10], ['How many millimetres are in 1 centimetre?', 10, 1, 1], ['How many paise are in ₹5?', 500, 1, 10],
    ['How many ₹10 notes make ₹500?', 50, 1, 5], ['How many ₹50 notes make ₹1,000?', 20, 1, 2], ['How many ₹20 notes make ₹2,000?', 100, 2, 10],
    ['How many sides do 3 triangles have in total?', 9, 1, 1], ['How many sides do 2 hexagons have in total?', 12, 1, 1], ['How many legs do 5 spiders have in total?', 40, 2, 2],
    ['How many legs do 7 cows have in total?', 28, 1, 2], ['How many wheels do 6 autos (3-wheelers) have in total?', 18, 1, 3], ['How many eggs are in 3 dozen?', 36, 1, 2],
    ['How many degrees are in a straight angle?', 180, 2, 10], ['How many degrees are in a full turn?', 360, 1, 10], ['How many degrees are in half a right angle?', 45, 2, 5],
    ['How many zeros are in one lakh?', 5, 1, 1], ['How many zeros are in one crore?', 7, 1, 1], ['How many zeros are in one million?', 6, 1, 1],
    ['How many zeros are in one billion?', 9, 2, 1], ['How many thousands are in one lakh?', 100, 2, 10], ['How many lakhs are in ten crore?', 1000, 3, 100],
  ] as [string, number, 1 | 2 | 3, number][]) push(d, q, ans, st);
  // clock times
  const hm = (m: number) => { m = ((m % 1440) + 1440) % 1440; const h = Math.floor(m / 60), mi = m % 60, h12 = h % 12 || 12; return `${h12}:${String(mi).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
  for (let i = 0; i < 140; i++) {
    const start = (6 * 60) + Math.floor(rr() * 64) * 15, add = [30, 45, 75, 90, 120, 135, 150, 180, 210, 240][i % 10];
    const ans = hm(start + add), w = [hm(start + add + 15), hm(start + add - 15), hm(start + add + 60), hm(start + add - 60), hm(start + add + 30)];
    const ws = [...new Set(w.filter((x) => x !== ans))].slice(i % 2, (i % 2) + 3);
    if (ws.length === 3) out.push({ d: 2, cat: 'maths', q: `What time is it ${add >= 60 ? `${Math.floor(add / 60)} hour${add >= 120 ? 's' : ''}${add % 60 ? ` ${add % 60} minutes` : ''}` : `${add} minutes`} after ${hm(start)}?`, a: four(ans, ws) });
  }
  // simple word problems
  const items = ['mangoes', 'pencils', 'samosas', 'laddus', 'marbles', 'stickers', 'chocolates', 'books'];
  const names = ['Ravi', 'Priya', 'Arjun', 'Sita', 'Kiran', 'Meena', 'Rahul', 'Anu'];
  for (let i = 0; i < 260; i++) {
    const it = items[i % items.length], nm = names[(i * 3) % names.length];
    const a = 5 + Math.floor(rr() * 40), b = 2 + Math.floor(rr() * Math.min(20, a - 1));
    if (i % 4 === 0) push(1, `${nm} has ${a} ${it} and gets ${b} more. How many ${it} now?`, a + b);
    else if (i % 4 === 1) push(1, `${nm} has ${a} ${it} and gives away ${b}. How many are left?`, a - b);
    else if (i % 4 === 2) { const k = 2 + (i % 8), c = 2 + Math.floor(rr() * 10); push(2, `${nm} buys ${k} packets with ${c} ${it} in each. How many ${it} in all?`, k * c); }
    else { const k = 2 + (i % 6), c = 2 + Math.floor(rr() * 12); push(2, `${k * c} ${it} are shared equally among ${k} friends. How many does each get?`, c); }
  }
  for (let i = 0; i < 80; i++) {
    const price = [5, 10, 12, 15, 20, 25, 30, 40, 45, 50][i % 10], k = 2 + Math.floor(rr() * 9);
    push(2, `One pen costs ₹${price}. How much do ${k} pens cost?`, price * k, price);
  }
  // number sequences
  for (let i = 0; i < 120; i++) {
    const kind = i % 4, a = 1 + Math.floor(rr() * 20), st = 2 + Math.floor(rr() * 9);
    let seq: number[];
    if (kind === 0) seq = [a, a + st, a + 2 * st, a + 3 * st, a + 4 * st];
    else if (kind === 1) { const m = [2, 3][i % 2]; seq = [a, a * m, a * m * m, a * m ** 3, a * m ** 4]; if (seq[4] > 5000) continue; }
    else if (kind === 2) { const b = 1 + (i % 9); seq = [b * b, (b + 1) ** 2, (b + 2) ** 2, (b + 3) ** 2, (b + 4) ** 2]; }
    else seq = [a + 4 * st, a + 3 * st, a + 2 * st, a + st, a];
    push(kind === 0 || kind === 3 ? 2 : 3, `What comes next: ${seq.slice(0, 4).map(n).join(', ')}, …?`, seq[4], kind === 1 ? Math.max(1, Math.round(seq[4] / 10)) : st);
  }
  // even / odd and biggest
  for (let i = 0; i < 60; i++) {
    const xs = Array.from({ length: 4 }, () => 100 + Math.floor(rr() * 9900));
    if (new Set(xs).size < 4) continue;
    const big = Math.max(...xs), small = Math.min(...xs);
    if (i % 2) out.push({ d: 1, cat: 'maths', q: 'Which is the biggest number?', a: four(n(big), xs.filter((x) => x !== big).map(n)) });
    else out.push({ d: 1, cat: 'maths', q: 'Which is the smallest number?', a: four(n(small), xs.filter((x) => x !== small).map(n)) });
  }
}

// ---------------------------------------------------------------- words

function misspell(w: string, k: number): string {
  const lower = w.toLowerCase(), cap = w[0] !== lower[0];
  let s = lower;
  const rules = [
    (x: string) => x.replace(/(.)\1/, '$1'),                       // drop a double letter
    (x: string) => x[0] + x.slice(1).replace(/([aeiou])([bcdfglmnprst])(?!\2)([aeiou])/, '$1$2$2$3'), // double a single consonant
    (x: string) => x.includes('ie') ? x.replace('ie', 'ei') : x.includes('ei') ? x.replace('ei', 'ie') : x[0] + x.slice(1).replace(/a/, 'e'),
    (x: string) => x.replace(/e(?=[^e]*$)/, 'a'),                  // last e → a
    (x: string) => x.replace(/ou/, 'o').replace(/ph/, 'f'),
    (x: string) => x.replace(/i(?=[^i]*$)/, 'e'),
    (x: string) => x.replace(/c(?=e|i)/, 's'),
    (x: string) => x.length > 6 ? x.slice(0, 3) + x.slice(4) : x + 'e',
  ];
  s = rules[k % rules.length](s);
  return cap ? s[0].toUpperCase() + s.slice(1) : s;
}
function spelling(out: RawQ[]) {
  for (const w of SPELL_WORDS) {
    const wrong: string[] = [];
    for (let k = 0; k < 8 && wrong.length < 3; k++) { const m = misspell(w, k + w.length); if (m !== w && !wrong.includes(m) && m.length > 2) wrong.push(m); }
    if (wrong.length < 3) continue;
    out.push({ d: w.length >= 10 ? 3 : 2, cat: 'english', q: 'Which word is spelt correctly?', a: four(w, wrong) });
  }
}

function oddOneOut(out: RawQ[]) {
  const r = rnd(71);
  const seen = new Set<string>();
  let made = 0, g = 0;
  while (made < 900 && g++ < 20000) {
    const A = ODD_GROUPS[Math.floor(r() * ODD_GROUPS.length)], B = ODD_GROUPS[Math.floor(r() * ODD_GROUPS.length)];
    if (A[1] === B[1]) continue;
    const three = pick3(A[2], [], r), odd = B[2][Math.floor(r() * B[2].length)];
    const key = [...three].sort().join(',') + '|' + odd;
    if (three.length < 3 || seen.has(key)) continue;
    seen.add(key); made++;
    out.push({ d: 1, cat: 'words', q: 'Which one is the odd one out?', a: four(odd, three) });
  }
}

let CACHE: RawQ[] | null = null;
export function generatedQuestions(): RawQ[] {
  if (CACHE) return CACHE;
  const out: RawQ[] = [];
  capitals(out); elements(out); romans(out); days(out); maths(out); spelling(out); oddOneOut(out);
  void hash;
  for (const x of out) x.gen = true;
  CACHE = out;
  return out;
}
