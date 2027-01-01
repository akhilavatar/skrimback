// -----------------------------------------------------------------------------
// Jyotish Mitra round 6b (Jan 2027): friendship, business and emotional match
// between two saved profiles, and a name (numerology) match.
//
// Kundli matching (round 11) is for marriage. These lighter matches reuse its
// Moon checks (Graha Maitri, Gana, Tara, Bhakoot, Yoni), add how the two
// rising-sign lords get on, and where one person's planets fall in the other's
// chart. Each kind weighs them differently. A score never decides a
// relationship; the texts say so.
// -----------------------------------------------------------------------------
import type { GrahaId } from "./astro.js";
import type { BirthChart } from "./chartService.js";
import { NATURAL, SIGN_LORD, type Planet7 } from "./dignity.js";
import { gunaMilan, type KootaId } from "./matching.js";
import { harmony, nameNumber, NUMBER_PLANET, reduce, type NumSystem } from "./numerology.js";
import { registerCatalogEntries } from "./textCatalog.js";

export const PAIR_KINDS = ["friendship", "business", "emotional"] as const;
export type PairKind = (typeof PAIR_KINDS)[number];
type FactorId = "maitri" | "gana" | "tara" | "bhakoot" | "yoni" | "lords" | "overlay";
const FACTORS: FactorId[] = ["maitri", "gana", "tara", "bhakoot", "yoni", "lords", "overlay"];

registerCatalogEntries({ id: "pair_match", label: "Friendship, business and emotional match" }, [
  { key: "pair.intro", label: "Pair match: how it works", hasTone: false },
  { key: "pair.note", label: "Pair match: a score never decides a relationship", hasTone: false },
  ...PAIR_KINDS.map((k) => ({ key: `pair.kind.${k}`, label: `Pair match: ${k}`, hasTone: false })),
  ...(["high", "good", "low"] as const).map((l) => ({ key: `pair.level.${l}`, label: `Pair match: ${l} score`, hasTone: false })),
  ...FACTORS.map((f) => ({ key: `pair.factor.${f}`, label: `Pair match factor: ${f}`, hasTone: false })),
  { key: "numerology.pair.intro", label: "Name match: how it works", hasTone: false },
  ...(["friend", "neutral", "enemy"] as const).map((h) => ({ key: `numerology.pair.${h}`, label: `Name match: numbers ${h}`, hasTone: false })),
]);

/** Weight of each factor (out of 100) for each kind. */
const WEIGHTS: Record<PairKind, Partial<Record<FactorId, number>>> = {
  friendship: { maitri: 30, gana: 25, tara: 15, lords: 15, overlay: 15 },
  business: { maitri: 25, lords: 30, bhakoot: 15, tara: 10, overlay: 20 },
  emotional: { maitri: 20, gana: 20, bhakoot: 20, yoni: 20, overlay: 20 },
};
/** Planets and houses that count in the overlay for each kind. */
const OVERLAY: Record<PairKind, { planets: GrahaId[]; houses: number[] }> = {
  friendship: { planets: ["moon", "jupiter", "venus", "mercury"], houses: [1, 3, 5, 11] },
  business: { planets: ["mercury", "jupiter", "saturn", "sun"], houses: [2, 7, 10, 11] },
  emotional: { planets: ["moon", "venus"], houses: [1, 4, 5, 7] },
};

const count = (from: number, to: number) => ((to - from + 12) % 12) + 1;
const moonOf = (c: BirthChart) => c.grahas.find((g) => g.id === "moon")!;
const personOf = (c: BirthChart) => ({ nakshatra: moonOf(c).nakshatra, rashi: moonOf(c).rashi, moonDegree: moonOf(c).degreeInRashi });
const baseSign = (c: BirthChart) => c.lagna?.rashi ?? c.summary.moonRashi;

function lordsScore(a: BirthChart, b: BirthChart): number {
  const la: Planet7 = SIGN_LORD[baseSign(a)];
  const lb: Planet7 = SIGN_LORD[baseSign(b)];
  if (la === lb) return 1;
  const x = NATURAL[la][lb] ?? 0;
  const y = NATURAL[lb][la] ?? 0;
  return (x + y + 2) / 4; // both friends 1, both enemies 0
}

export interface PairOverlay {
  owner: "a" | "b";
  graha: GrahaId;
  house: number;
  counts: boolean;
}

function overlays(a: BirthChart, b: BirthChart, kind: PairKind): PairOverlay[] {
  const { planets, houses } = OVERLAY[kind];
  const out: PairOverlay[] = [];
  for (const [owner, mine, theirs] of [["a", a, b], ["b", b, a]] as const) {
    for (const g of planets) {
      const house = count(baseSign(theirs), mine.grahas.find((x) => x.id === g)!.rashi);
      out.push({ owner, graha: g, house, counts: houses.includes(house) });
    }
  }
  return out;
}

export interface PairFactor {
  id: FactorId;
  /** 0 to 1. */
  share: number;
  weight: number;
  key: string;
}

export interface PairMatch {
  kind: PairKind;
  score: number;
  level: "high" | "good" | "low";
  factors: PairFactor[];
  overlays: PairOverlay[];
  keys: string[];
}

export function pairMatch(a: BirthChart, b: BirthChart, kind: PairKind): PairMatch {
  const guna = gunaMilan(personOf(a), personOf(b));
  const koota = (id: KootaId) => {
    const k = guna.kootas.find((x) => x.id === id)!;
    return k.points / k.max;
  };
  const ov = overlays(a, b, kind);
  const share: Record<FactorId, number> = {
    maitri: koota("maitri"),
    gana: koota("gana"),
    tara: koota("tara"),
    bhakoot: koota("bhakoot"),
    yoni: koota("yoni"),
    lords: lordsScore(a, b),
    // Half the planets landing in helpful houses is already a strong tie.
    overlay: Math.min(1, (ov.filter((o) => o.counts).length / ov.length) * 2),
  };
  const factors: PairFactor[] = Object.entries(WEIGHTS[kind]).map(([id, weight]) => ({
    id: id as FactorId,
    share: Math.round(share[id as FactorId] * 100) / 100,
    weight: weight!,
    key: `pair.factor.${id}`,
  }));
  const score = Math.round(factors.reduce((s, f) => s + f.share * f.weight, 0));
  const level = score >= 70 ? "high" : score >= 45 ? "good" : "low";
  return {
    kind,
    score,
    level,
    factors,
    overlays: ov,
    keys: ["pair.intro", `pair.kind.${kind}`, `pair.level.${level}`, ...factors.map((f) => f.key), "pair.note", "disclaimer.general"],
  };
}

export interface NameMatch {
  system: NumSystem;
  a: { number: number; planet: GrahaId; destiny: number | null };
  b: { number: number; planet: GrahaId; destiny: number | null };
  names: "friend" | "neutral" | "enemy";
  destinies: "friend" | "neutral" | "enemy" | null;
  keys: string[];
}

const destinyOf = (date?: string) => (date ? reduce(date.replace(/-/g, "").split("").reduce((s, ch) => s + Number(ch), 0)) : null);

/** Null when either name has no Latin letters (the number tables need A–Z). */
export function nameMatch(nameA: string, nameB: string, system: NumSystem = "chaldean", dateA?: string, dateB?: string): NameMatch | null {
  const na = nameNumber(nameA, system);
  const nb = nameNumber(nameB, system);
  if (!na || !nb) return null;
  const da = destinyOf(dateA);
  const db = destinyOf(dateB);
  const names = harmony(na.number, nb.number);
  const destinies = da && db ? harmony(da, db) : null;
  return {
    system,
    a: { number: na.number, planet: NUMBER_PLANET[na.number], destiny: da },
    b: { number: nb.number, planet: NUMBER_PLANET[nb.number], destiny: db },
    names,
    destinies,
    keys: ["numerology.pair.intro", `numerology.pair.${names}`, ...(destinies && destinies !== names ? [`numerology.pair.${destinies}`] : []), `numerology.name.${na.number}`, `numerology.name.${nb.number}`, "pair.note"],
  };
}
