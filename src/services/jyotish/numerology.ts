// -----------------------------------------------------------------------------
// Jyotish Mitra round 14 — numerology.
//
//   Birth number (Mulank): the day of birth, reduced to 1–9.
//   Destiny number (Bhagyank): every digit of the birth date, reduced.
//   Name number: letters by the Chaldean table (default; 9 is never given to
//     a letter) or the Pythagorean table, with the compound number kept.
//   Each number has a ruling planet (1 Sun, 2 Moon, 3 Jupiter, 4 Rahu,
//   5 Mercury, 6 Venus, 7 Ketu, 8 Saturn, 9 Mars). Harmony between numbers
//   follows the friendship of their planets (Rahu read as Saturn, Ketu as
//   Mars, a common convention).
//   Name correction: small spelling changes (a doubled vowel, an added
//   letter) whose number is in harmony with the birth and destiny numbers.
// -----------------------------------------------------------------------------
import type { GrahaId } from "./astro.js";
import { NATURAL, type Planet7 } from "./dignity.js";
import { LUCKY } from "./horoscope.js";
import { registerCatalogEntries } from "./textCatalog.js";

export type NumSystem = "chaldean" | "pythagorean";

const CHALDEAN: Record<string, number> = {
  A: 1, B: 2, C: 3, D: 4, E: 5, F: 8, G: 3, H: 5, I: 1, J: 1, K: 2, L: 3, M: 4,
  N: 5, O: 7, P: 8, Q: 1, R: 2, S: 3, T: 4, U: 6, V: 6, W: 6, X: 5, Y: 1, Z: 7,
};
const pythagorean = (ch: string) => ((ch.charCodeAt(0) - 65) % 9) + 1;

export const NUMBER_PLANET: Record<number, GrahaId> = { 1: "sun", 2: "moon", 3: "jupiter", 4: "rahu", 5: "mercury", 6: "venus", 7: "ketu", 8: "saturn", 9: "mars" };

registerCatalogEntries({ id: "numerology", label: "Numerology" }, [
  { key: "numerology.intro", label: "How numerology works here", hasTone: false },
  ...Array.from({ length: 9 }, (_, i) => ({ key: `numerology.birth.${i + 1}`, label: `Birth number ${i + 1}`, hasTone: false })),
  ...Array.from({ length: 9 }, (_, i) => ({ key: `numerology.destiny.${i + 1}`, label: `Destiny number ${i + 1}`, hasTone: false })),
  ...Array.from({ length: 9 }, (_, i) => ({ key: `numerology.name.${i + 1}`, label: `Name number ${i + 1}`, hasTone: false })),
]);

export function reduce(n: number): number {
  let x = n;
  while (x > 9) x = String(x).split("").reduce((s, d) => s + Number(d), 0);
  return x;
}

/** Letters only (A–Z); other scripts are not counted by these tables. */
export function lettersOf(name: string): string {
  return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z]/g, "");
}

export function nameNumber(name: string, system: NumSystem): { compound: number; number: number } | null {
  const letters = lettersOf(name);
  if (!letters) return null;
  const compound = letters.split("").reduce((s, ch) => s + (system === "chaldean" ? CHALDEAN[ch] : pythagorean(ch)), 0);
  return { compound, number: reduce(compound) };
}

const asPlanet7 = (g: GrahaId): Planet7 => (g === "rahu" ? "saturn" : g === "ketu" ? "mars" : g);

/** "friend", "neutral" or "enemy", both ways considered (the weaker wins). */
export function harmony(a: number, b: number): "friend" | "neutral" | "enemy" {
  const pa = asPlanet7(NUMBER_PLANET[a]);
  const pb = asPlanet7(NUMBER_PLANET[b]);
  if (pa === pb) return "friend";
  const x = NATURAL[pa][pb] ?? 0;
  const y = NATURAL[pb][pa] ?? 0;
  const m = Math.min(x, y);
  return m === 1 ? "friend" : m === 0 ? "neutral" : "enemy";
}

export interface NumerologyReport {
  system: NumSystem;
  birth: number;
  destiny: number;
  name: { compound: number; number: number } | null;
  planets: { birth: GrahaId; destiny: GrahaId; name: GrahaId | null };
  nameHarmony: { withBirth: string; withDestiny: string } | null;
  lucky: { numbers: number[]; colour: string; direction: string };
  suggestions: Array<{ spelling: string; number: number; compound: number }>;
  keys: string[];
}

function variants(name: string): string[] {
  const out = new Set<string>();
  const n = name.trim();
  const vowels = /[aeiou]/i;
  for (let i = 0; i < n.length; i++) if (vowels.test(n[i])) out.add(n.slice(0, i + 1) + n[i].toLowerCase() + n.slice(i + 1));
  for (const add of ["a", "h", "e", "y"]) out.add(n + add);
  for (let i = 1; i < n.length; i++) if (/[bdgkpt]/i.test(n[i - 1]) && !/h/i.test(n[i])) out.add(n.slice(0, i) + "h" + n.slice(i));
  out.delete(n);
  return [...out];
}

export function numerology(name: string, date: string, system: NumSystem = "chaldean"): NumerologyReport {
  const [, , d] = date.split("-").map(Number);
  const birth = reduce(d);
  const destiny = reduce(date.replace(/-/g, "").split("").reduce((s, ch) => s + Number(ch), 0));
  const nn = nameNumber(name, system);
  const good = (n: number) => harmony(n, birth) !== "enemy" && harmony(n, destiny) !== "enemy";
  const suggestions = nn && !good(nn.number)
    ? variants(name)
        .map((v) => ({ spelling: v, ...nameNumber(v, system)! }))
        .filter((v) => good(v.number) && harmony(v.number, birth) === "friend")
        .slice(0, 8)
    : [];
  const luckyNumbers = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => harmony(n, birth) === "friend" && harmony(n, destiny) !== "enemy");
  const lp = LUCKY[NUMBER_PLANET[birth]];
  return {
    system,
    birth,
    destiny,
    name: nn,
    planets: { birth: NUMBER_PLANET[birth], destiny: NUMBER_PLANET[destiny], name: nn ? NUMBER_PLANET[nn.number] : null },
    nameHarmony: nn ? { withBirth: harmony(nn.number, birth), withDestiny: harmony(nn.number, destiny) } : null,
    lucky: { numbers: luckyNumbers, colour: lp.colour, direction: lp.direction },
    suggestions,
    keys: ["numerology.intro", `numerology.birth.${birth}`, `numerology.destiny.${destiny}`, ...(nn ? [`numerology.name.${nn.number}`] : [])],
  };
}
