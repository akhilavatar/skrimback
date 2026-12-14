// COPY of the phone app's src/lib/wordchain/dict.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Word Chain rooms.
/**
 * Word Chain dictionary. The word list (words.ts, ~400 KB, ~120 KB gzipped)
 * is a separate chunk, loaded only when Word Chain opens.
 */
import { CATEGORY_WORDS, type Category } from './categories.js';

export interface Dict {
  /** Is this a real word (any size)? */
  has(word: string): boolean;
  /** 1 = very common, 2 = common, 3 = less common, 0 = not a word. */
  level(word: string): 0 | 1 | 2 | 3;
  /** Common words (level 1–2), length ≥ 2, by first letter — the bot's words. */
  common: Map<string, string[]>;
  /** Category words by first letter. */
  cat: Record<Category, Map<string, string[]>>;
  /** How many common words start with each letter (for "hard letters"). */
  starts: Map<string, number>;
  size: number;
}

export function buildDict(data: string): Dict {
  const lv = new Map<string, 1 | 2 | 3>();
  let prev = '';
  for (const e of data.split(',')) {
    const n = e.charCodeAt(0) - 48;
    let rest = e.slice(1);
    let l: 1 | 2 | 3 = 3;
    const last = rest[rest.length - 1];
    if (last === '!') { l = 1; rest = rest.slice(0, -1); } else if (last === '+') { l = 2; rest = rest.slice(0, -1); }
    const word = prev.slice(0, n) + rest;
    lv.set(word, l);
    prev = word;
  }
  const common = new Map<string, string[]>();
  const starts = new Map<string, number>();
  for (const [word, l] of lv) {
    if (l === 3 || word.length < 2) continue;
    const c = word[0];
    let a = common.get(c); if (!a) common.set(c, (a = []));
    a.push(word);
    starts.set(c, (starts.get(c) ?? 0) + 1);
  }
  const cat = {} as Dict['cat'];
  for (const k of Object.keys(CATEGORY_WORDS) as Category[]) {
    const m = new Map<string, string[]>();
    for (const word of new Set(CATEGORY_WORDS[k])) { let a = m.get(word[0]); if (!a) m.set(word[0], (a = [])); a.push(word); }
    cat[k] = m;
  }
  return {
    has: (wd) => lv.has(wd),
    level: (wd) => lv.get(wd) ?? 0,
    common, cat, starts, size: lv.size,
  };
}

let cached: Promise<Dict> | null = null;
export function loadDict(): Promise<Dict> {
  if (!cached) cached = import('./words.js').then((m) => buildDict(m.default)).catch((e) => { cached = null; throw e; });
  return cached;
}
