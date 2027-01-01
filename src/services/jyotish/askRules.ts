// -----------------------------------------------------------------------------
// Ask Jyotish Mitra (Jan 2027, round 3) — rules for the specific part of a
// question ("love or arranged?", "which career field?", "will my spouse be
// from far away?").
//
// Each rule reads a few classical signs and gives an outcome with the signs it
// saw. Outcomes are tendencies worded in the texts (ask.rule.<id>.<outcome>);
// none of them is a yes/no verdict about a person. Rules about marriage,
// money, children and family disputes are gentle by design: they say "some
// traditional signs" or "few signs", never "will happen".
// -----------------------------------------------------------------------------
import type { GrahaId } from "./astro.js";
import type { BhavaRow, ChartAnalysis } from "./analysis.js";
import type { BirthChart } from "./chartService.js";
import type { Dignity, Planet7 } from "./dignity.js";
import { atmakaraka, jobOrBusiness } from "./extras.js";
import { manglik } from "./matching.js";
import { registerCatalogEntries } from "./textCatalog.js";

export interface RuleFact {
  text: string;
  /** true: points towards the outcome; false: points away; null: context. */
  toward: boolean | null;
}

export interface RuleResult {
  id: string;
  outcome: string;
  facts: RuleFact[];
  /** Planets whose fields, gifts or purposes the texts describe (in order). */
  planets: GrahaId[];
  keys: string[];
}

const GOOD = new Set<Dignity>(["exalted", "moolatrikona", "own", "great_friend", "friend"]);
const WEAK = new Set<Dignity>(["debilitated", "great_enemy", "enemy"]);
const DUST = new Set([6, 8, 12]);
const KENDRA_TRIKONA = new Set([1, 4, 5, 7, 9, 10]);
const MALEFIC = new Set<GrahaId>(["mars", "saturn", "rahu", "ketu", "sun"]);
const DUAL_SIGNS = new Set([3, 6, 9, 12]);
const MOVABLE_SIGNS = new Set([1, 4, 7, 10]);
const ORDER: GrahaId[] = ["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn", "rahu", "ketu"];
const ord = (n: number) => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"}`;
const cap = (g: string) => g[0].toUpperCase() + g.slice(1);

/** Outcomes of each rule (used for the text catalog and the tests). */
export const RULE_OUTCOMES: Record<string, string[]> = {
  love_or_arranged: ["love", "arranged", "either"],
  more_than_one_marriage: ["some", "few"],
  spouse_nature: [],
  spouse_work: [],
  spouse_money: ["steady", "mixed", "effort"],
  spouse_place: ["far", "near", "either"],
  marriage_delay: ["some", "few"],
  govt_job: ["leans", "possible", "other"],
  work_abroad: ["leans", "less"],
  career_field: [],
  // Uses the report's existing career.job / career.business / career.both texts.
  job_or_business: [],
  inheritance: ["signs", "few"],
  many_incomes: ["many", "one"],
  study_field: [],
  study_abroad: ["leans", "less"],
  scholarship: ["signs", "few"],
  mental_peace: ["calm", "mixed", "care"],
  parents: ["warm", "mixed", "effort"],
  family_disputes: ["some", "few"],
  ancestral_property: ["signs", "few"],
  siblings: ["warm", "mixed", "distance"],
  settle_abroad: ["leans", "less"],
  return_home: ["home", "away", "either"],
  business_type: [],
  strengths: [],
  life_purpose: [],
  talents: [],
};

/** Planet-keyed texts: career/study/business fields, gifts, growth areas, purpose. */
export const PLANET_TEXT_GROUPS = ["field.career", "field.study", "field.business", "gift", "growth", "purpose"] as const;

registerCatalogEntries({ id: "ask_rules", label: "Ask Jyotish Mitra (rules)" }, [
  ...Object.entries(RULE_OUTCOMES).flatMap(([id, outs]) =>
    id === "parents"
      ? (["mother", "father"] as const).flatMap((p) => outs.map((o) => ({ key: `ask.rule.parents.${p}.${o}`, label: `Rule: relationship with ${p}, ${o}`, hasTone: false })))
      : outs.map((o) => ({ key: `ask.rule.${id}.${o}`, label: `Rule: ${id.replace(/_/g, " ")}, ${o}`, hasTone: false })),
  ),
  ...Array.from({ length: 12 }, (_, i) => ({ key: `ask.spouse.sign.${i + 1}`, label: `Spouse: 7th house in sign ${i + 1}`, hasTone: false })),
  ...PLANET_TEXT_GROUPS.flatMap((g) => ORDER.map((p) => ({ key: `ask.${g}.${p}`, label: `Ask ${g.replace(".", " ")}: ${cap(p)}`, hasTone: false }))),
]);

interface Ctx {
  chart: BirthChart;
  a: ChartAnalysis;
  house: (g: GrahaId) => number;
  sign: (g: GrahaId) => number;
  bhava: (h: number) => BhavaRow;
  lordAt: (h: number) => number;
  dig: (g: GrahaId) => Dignity | null;
  /** Planets in a house (Rahu and Ketu included). */
  inHouse: (h: number) => GrahaId[];
  /** Planets in or aspecting a house. */
  on: (h: number) => GrahaId[];
}

function ctx(chart: BirthChart, a: ChartAnalysis): Ctx {
  const byId = Object.fromEntries(chart.grahas.map((g) => [g.id, g])) as Record<GrahaId, BirthChart["grahas"][number]>;
  const bhava = (h: number) => a.bhavas.find((b) => b.house === h)!;
  return {
    chart,
    a,
    house: (g) => byId[g].house,
    sign: (g) => byId[g].rashi,
    bhava,
    lordAt: (h) => bhava(h).lordHouse,
    dig: (g) => (g === "rahu" || g === "ketu" ? null : a.dignities[g as Planet7]),
    inHouse: (h) => chart.grahas.filter((g) => g.house === h).map((g) => g.id),
    on: (h) => [...new Set([...bhava(h).occupants, ...bhava(h).aspectedBy])],
  };
}

/** Houses x and y are linked: a lord sits in the other house, the lords sit together, or a lord is in the other's sign-lord's house. */
function linked(c: Ctx, x: number, y: number): boolean {
  const lx = c.bhava(x).lord;
  const ly = c.bhava(y).lord;
  return c.lordAt(x) === y || c.lordAt(y) === x || c.lordAt(x) === c.lordAt(y) || lx === ly;
}

/** The planets that shape a house most: its occupants (not the nodes first), then its lord. */
function shapers(c: Ctx, h: number, n = 2): GrahaId[] {
  const occ = c.inHouse(h).sort((p, q) => (p === "rahu" || p === "ketu" ? 1 : 0) - (q === "rahu" || q === "ketu" ? 1 : 0));
  return [...new Set<GrahaId>([...occ, c.bhava(h).lord])].slice(0, n);
}

function count(signs: Array<[boolean, string]>): { n: number; facts: RuleFact[] } {
  const facts = signs.filter(([on]) => on).map(([, text]) => ({ text, toward: true }));
  return { n: facts.length, facts };
}

type RuleFn = (c: Ctx) => Omit<RuleResult, "id" | "keys">;

const RULES: Record<string, RuleFn> = {
  love_or_arranged: (c) => {
    const love = count([
      [linked(c, 5, 7), "The lords of the 5th (romance) and 7th (marriage) houses are linked"],
      [[5, 7].includes(c.house("venus")), `Venus sits in the ${ord(c.house("venus"))} house`],
      [c.house("rahu") === 5 || c.house("rahu") === 7, "Rahu in the 5th or 7th house, traditionally a choice of one's own"],
    ]);
    const arranged = count([
      [[2, 4, 9, 10].includes(c.lordAt(7)), `The 7th lord sits in the ${ord(c.lordAt(7))} house, a family house`],
      [c.on(7).includes("jupiter"), "Jupiter, the traditional elder, blesses the 7th house"],
      [GOOD.has(c.bhava(7).lordDignity), "The 7th lord is strong"],
    ]);
    const outcome = love.n >= 2 && love.n > arranged.n ? "love" : arranged.n >= 2 && arranged.n > love.n ? "arranged" : "either";
    return { outcome, facts: [...love.facts, ...arranged.facts.map((f) => ({ ...f, toward: outcome === "arranged" }))], planets: [] };
  },
  more_than_one_marriage: (c) => {
    const s = count([
      [DUAL_SIGNS.has(c.bhava(7).sign), "The 7th house is in a dual sign"],
      [c.inHouse(7).filter((g) => MALEFIC.has(g)).length >= 2, "Two or more strong planets in the 7th house"],
      [c.sign("venus") === c.sign("rahu") || c.sign("venus") === c.sign("ketu"), "Venus with Rahu or Ketu"],
      [DUST.has(c.lordAt(7)), `The 7th lord sits in the ${ord(c.lordAt(7))} house`],
    ]);
    return { outcome: s.n >= 2 ? "some" : "few", facts: s.facts, planets: [] };
  },
  spouse_nature: (c) => ({ outcome: String(c.bhava(7).sign), facts: [{ text: `The 7th house is in sign ${c.bhava(7).sign}, ruled by ${cap(c.bhava(7).lord)}`, toward: null }], planets: c.inHouse(7) }),
  spouse_work: (c) => {
    const ps = shapers(c, 4);
    return { outcome: ps[0], facts: [{ text: `The 10th house from the 7th (your 4th) is shaped by ${ps.map(cap).join(" and ")}`, toward: null }], planets: ps };
  },
  spouse_money: (c) => {
    const l8 = c.bhava(8).lordDignity;
    const l5 = c.bhava(5).lordDignity;
    const good = [l8, l5].filter((d) => GOOD.has(d)).length + (c.on(8).includes("jupiter") || c.on(5).includes("jupiter") ? 1 : 0);
    const weak = [l8, l5].filter((d) => WEAK.has(d)).length;
    const facts: RuleFact[] = [
      { text: `The lord of the 2nd from the 7th (your 8th) is ${l8.replace("_", " ")}`, toward: null },
      { text: `The lord of the 11th from the 7th (your 5th) is ${l5.replace("_", " ")}`, toward: null },
    ];
    return { outcome: good >= 2 && weak === 0 ? "steady" : weak >= 2 ? "effort" : "mixed", facts, planets: [] };
  },
  spouse_place: (c) => {
    const at = c.lordAt(7);
    const far = count([
      [[9, 12, 3].includes(at), `The 7th lord sits in the ${ord(at)} house, a house of distance`],
      [c.sign(c.bhava(7).lord) === c.sign("rahu"), "The 7th lord is with Rahu"],
      [MOVABLE_SIGNS.has(c.bhava(7).sign), "The 7th house is in a moving sign"],
    ]);
    const near = count([
      [[1, 2, 4].includes(at), `The 7th lord sits in the ${ord(at)} house, close to home`],
      [c.inHouse(4).includes(c.bhava(7).lord), "The 7th lord is in the house of home"],
    ]);
    return { outcome: far.n >= 2 ? "far" : near.n >= 1 && far.n === 0 ? "near" : "either", facts: [...far.facts, ...near.facts.map((f) => ({ ...f, toward: false }))], planets: [] };
  },
  marriage_delay: (c) => {
    const m = manglik(c.chart);
    const s = count([
      [c.on(7).includes("saturn"), "Saturn is in or aspects the 7th house"],
      [c.sign(c.bhava(7).lord) === c.sign("saturn") && c.bhava(7).lord !== "saturn", "The 7th lord is with Saturn"],
      [WEAK.has(c.bhava(7).lordDignity), "The 7th lord is weak"],
      [m.level !== "none" && m.cancelledBy.length === 0, "Manglik dosha without a cancellation"],
    ]);
    return { outcome: s.n >= 2 ? "some" : "few", facts: s.facts, planets: [] };
  },
  govt_job: (c) => {
    const sunGood = GOOD.has(c.dig("sun")!);
    const s = count([
      [sunGood, "The Sun, the planet of authority, is strong"],
      [[10, 1, 9, 6].includes(c.house("sun")), `The Sun sits in the ${ord(c.house("sun"))} house`],
      [c.bhava(10).lord === "sun" || c.sign(c.bhava(10).lord) === c.sign("sun"), "The Sun rules or joins the 10th lord"],
      [c.on(10).includes("jupiter") || c.on(6).includes("saturn"), "Jupiter blesses the 10th, or Saturn the 6th (public service)"],
    ]);
    return { outcome: s.n >= 3 ? "leans" : s.n >= 1 ? "possible" : "other", facts: s.facts, planets: ["sun"] };
  },
  work_abroad: (c) => {
    const s = count([
      [linked(c, 10, 12) || linked(c, 10, 9), "The 10th house (work) is linked with the 12th or 9th (far places)"],
      [[10, 12].includes(c.house("rahu")), `Rahu, the planet of foreign lands, sits in the ${ord(c.house("rahu"))} house`],
      [c.lordAt(12) === 10 || c.lordAt(10) === 12, "The 10th and 12th lords meet"],
    ]);
    return { outcome: s.n >= 2 ? "leans" : "less", facts: s.facts, planets: [] };
  },
  career_field: (c) => {
    const ps = shapers(c, 10);
    return { outcome: ps[0], facts: [{ text: `Your 10th house is shaped by ${ps.map(cap).join(" and ")}`, toward: null }], planets: ps };
  },
  job_or_business: (c) => {
    const k = jobOrBusiness(c.chart);
    return { outcome: k.lean, facts: k.reasons.map((r) => ({ text: r.text, toward: r.side === k.lean || k.lean === "both" })), planets: [] };
  },
  inheritance: (c) => {
    const s = count([
      [linked(c, 8, 2) || linked(c, 8, 4) || linked(c, 8, 11), "The 8th house (inheritance) is linked with the houses of wealth or land"],
      [GOOD.has(c.bhava(8).lordDignity), "The 8th lord is strong"],
      [c.on(8).includes("jupiter"), "Jupiter blesses the 8th house"],
    ]);
    return { outcome: s.n >= 2 ? "signs" : "few", facts: s.facts, planets: [] };
  },
  many_incomes: (c) => {
    const s = count([
      [c.inHouse(11).length >= 2, "Two or more planets in the 11th house (gains)"],
      [DUAL_SIGNS.has(c.bhava(11).sign), "The 11th house is in a dual sign"],
      [[2, 11, 10].includes(c.lordAt(11)) && !WEAK.has(c.bhava(11).lordDignity), "The 11th lord sits well in a house of earning"],
    ]);
    return { outcome: s.n >= 2 ? "many" : "one", facts: s.facts, planets: [] };
  },
  study_field: (c) => {
    const ps = [...new Set([...shapers(c, 5, 1), ...shapers(c, 4, 1), ...shapers(c, 9, 1)])].slice(0, 2);
    return { outcome: ps[0], facts: [{ text: `Your study houses are shaped by ${ps.map(cap).join(" and ")}`, toward: null }], planets: ps };
  },
  study_abroad: (c) => {
    const s = count([
      [linked(c, 9, 12) || linked(c, 4, 12) || linked(c, 5, 12), "A study house is linked with the 12th (far lands)"],
      [[4, 9, 12].includes(c.house("rahu")), `Rahu sits in the ${ord(c.house("rahu"))} house`],
    ]);
    return { outcome: s.n >= 1 ? "leans" : "less", facts: s.facts, planets: [] };
  },
  scholarship: (c) => {
    const s = count([
      [linked(c, 5, 11) || linked(c, 9, 11), "The study houses are linked with the 11th (gains)"],
      [[5, 9, 11].includes(c.house("jupiter")) && !WEAK.has(c.dig("jupiter")!), `Jupiter sits well in the ${ord(c.house("jupiter"))} house`],
    ]);
    return { outcome: s.n >= 1 ? "signs" : "few", facts: s.facts, planets: [] };
  },
  mental_peace: (c) => {
    const calm = count([
      [GOOD.has(c.dig("moon")!), "The Moon, the mind, is strong"],
      [KENDRA_TRIKONA.has(c.house("moon")), `The Moon sits in the ${ord(c.house("moon"))} house, a strong house`],
      [GOOD.has(c.bhava(4).lordDignity), "The 4th lord (peace of mind) is strong"],
    ]);
    const care = count([
      [(["saturn", "rahu", "ketu"] as GrahaId[]).some((g) => c.sign(g) === c.sign("moon")), "The Moon is with Saturn, Rahu or Ketu"],
      [WEAK.has(c.dig("moon")!), "The Moon is weak"],
      [DUST.has(c.house("moon")), `The Moon sits in the ${ord(c.house("moon"))} house`],
    ]);
    return { outcome: calm.n - care.n >= 2 ? "calm" : care.n - calm.n >= 2 ? "care" : "mixed", facts: [...calm.facts, ...care.facts.map((f) => ({ ...f, toward: false }))], planets: ["moon"] };
  },
  parents: (c) => {
    const score = (lordH: number, k: GrahaId) => (GOOD.has(c.bhava(lordH).lordDignity) ? 1 : WEAK.has(c.bhava(lordH).lordDignity) ? -1 : 0) + (GOOD.has(c.dig(k)!) ? 1 : WEAK.has(c.dig(k)!) ? -1 : 0) + (DUST.has(c.lordAt(lordH)) ? -1 : 0);
    const out = (n: number) => (n >= 1 ? "warm" : n <= -1 ? "effort" : "mixed");
    const mother = out(score(4, "moon"));
    const father = out(score(9, "sun"));
    return { outcome: `${mother}.${father}`, facts: [{ text: `Mother: the 4th lord and the Moon read ${mother}`, toward: null }, { text: `Father: the 9th lord and the Sun read ${father}`, toward: null }], planets: [] };
  },
  family_disputes: (c) => {
    const s = count([
      [c.inHouse(2).some((g) => MALEFIC.has(g) && g !== "sun"), "Mars, Saturn, Rahu or Ketu in the 2nd house (family)"],
      [c.inHouse(4).some((g) => MALEFIC.has(g) && g !== "sun"), "Mars, Saturn, Rahu or Ketu in the 4th house (home)"],
      [WEAK.has(c.bhava(2).lordDignity) || WEAK.has(c.bhava(4).lordDignity), "A family lord is weak"],
    ]);
    return { outcome: s.n >= 2 ? "some" : "few", facts: s.facts, planets: [] };
  },
  ancestral_property: (c) => {
    const s = count([
      [linked(c, 4, 9), "The 4th (land) and 9th (father's side) houses are linked"],
      [[8, 9].includes(c.lordAt(4)), `The 4th lord sits in the ${ord(c.lordAt(4))} house`],
      [c.on(4).includes("jupiter") || GOOD.has(c.bhava(4).lordDignity), "The 4th house is blessed or its lord is strong"],
    ]);
    return { outcome: s.n >= 2 ? "signs" : "few", facts: s.facts, planets: [] };
  },
  siblings: (c) => {
    const n = (GOOD.has(c.bhava(3).lordDignity) ? 1 : WEAK.has(c.bhava(3).lordDignity) ? -1 : 0) + (GOOD.has(c.dig("mars")!) ? 1 : WEAK.has(c.dig("mars")!) ? -1 : 0) + (c.on(3).includes("jupiter") ? 1 : 0) - (c.inHouse(3).some((g) => g === "saturn" || g === "rahu") ? 1 : 0);
    return { outcome: n >= 1 ? "warm" : n <= -1 ? "distance" : "mixed", facts: [{ text: `The 3rd lord is ${c.bhava(3).lordDignity.replace("_", " ")} and Mars is ${c.dig("mars")!.replace("_", " ")}`, toward: null }], planets: [] };
  },
  settle_abroad: (c) => {
    const s = count([
      [c.lordAt(12) === 4 || c.lordAt(4) === 12, "The 4th (home) and 12th (far lands) lords swap or meet"],
      [[4, 12].includes(c.house("rahu")), `Rahu sits in the ${ord(c.house("rahu"))} house`],
      [GOOD.has(c.bhava(12).lordDignity) && c.inHouse(12).length > 0, "A strong, occupied 12th house"],
    ]);
    return { outcome: s.n >= 2 ? "leans" : "less", facts: s.facts, planets: [] };
  },
  return_home: (c) => {
    const home = count([
      [GOOD.has(c.bhava(4).lordDignity), "The 4th lord (home) is strong"],
      [KENDRA_TRIKONA.has(c.lordAt(4)), `The 4th lord sits in the ${ord(c.lordAt(4))} house`],
      [c.house("moon") === 4 || c.on(4).includes("moon"), "The Moon looks after the 4th house"],
    ]);
    const away = count([
      [c.lordAt(4) === 12, "The 4th lord sits in the 12th house"],
      [c.house("rahu") === 4 || c.house("ketu") === 4, "Rahu or Ketu in the 4th house"],
    ]);
    return { outcome: home.n >= 2 && away.n === 0 ? "home" : away.n >= 1 && home.n <= 1 ? "away" : "either", facts: [...home.facts, ...away.facts.map((f) => ({ ...f, toward: false }))], planets: [] };
  },
  business_type: (c) => {
    const ps = [...new Set([...shapers(c, 7, 1), ...shapers(c, 10, 1), c.bhava(7).lord])].slice(0, 2);
    return { outcome: ps[0], facts: [{ text: `Your 7th and 10th houses are shaped by ${ps.map(cap).join(" and ")}`, toward: null }], planets: ps };
  },
  strengths: (c) => {
    const rank = (["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn"] as Planet7[]).map((p) => ({ p, s: (GOOD.has(c.a.dignities[p]) ? 2 : WEAK.has(c.a.dignities[p]) ? -2 : 0) + (KENDRA_TRIKONA.has(c.house(p)) ? 1 : DUST.has(c.house(p)) ? -1 : 0) }));
    rank.sort((x, y) => y.s - x.s);
    const strong = rank.slice(0, 2).map((x) => x.p as GrahaId);
    const weak = rank.slice(-2).reverse().map((x) => x.p as GrahaId);
    return { outcome: strong[0], facts: [{ text: `Strongest: ${strong.map(cap).join(", ")}; needing care: ${weak.map(cap).join(", ")}`, toward: null }], planets: [...strong, ...weak] };
  },
  life_purpose: (c) => {
    const ak = atmakaraka(c.chart);
    return { outcome: ak, facts: [{ text: `Your soul planet (Atmakaraka) is ${cap(ak)}, and your 9th house (dharma) is ruled by ${cap(c.bhava(9).lord)}`, toward: null }], planets: [ak, c.bhava(9).lord] };
  },
  talents: (c) => {
    const ps = [...new Set<GrahaId>([...shapers(c, 5, 2), c.bhava(1).lord])].slice(0, 2);
    return { outcome: ps[0], facts: [{ text: `Your 5th house (gifts) is shaped by ${ps.map(cap).join(" and ")}`, toward: null }], planets: ps };
  },
};

/** Which planet-text group each planet-based rule uses. */
const PLANET_KEYS: Record<string, (p: GrahaId, i: number) => string> = {
  spouse_nature: (p) => `graha_in_house.${p}.7`,
  spouse_work: (p) => `ask.field.career.${p}`,
  career_field: (p) => `ask.field.career.${p}`,
  study_field: (p) => `ask.field.study.${p}`,
  business_type: (p) => `ask.field.business.${p}`,
  strengths: (p, i) => (i < 2 ? `ask.gift.${p}` : `ask.growth.${p}`),
  life_purpose: (p, i) => (i === 0 ? `ask.purpose.${p}` : `ask.gift.${p}`),
  talents: (p) => `ask.gift.${p}`,
  govt_job: () => "",
  mental_peace: () => "",
};

/** Runs one rule on a chart. Unknown rules give null. */
export function runRule(id: string, chart: BirthChart, analysis: ChartAnalysis): RuleResult | null {
  const fn = RULES[id];
  if (!fn) return null;
  const r = fn(ctx(chart, analysis));
  const keys: string[] = [];
  if (id === "parents") {
    const [m, f] = r.outcome.split(".");
    keys.push(`ask.rule.parents.mother.${m}`, `ask.rule.parents.father.${f}`);
  } else if (id === "spouse_nature") keys.push(`ask.spouse.sign.${r.outcome}`);
  else if (id === "job_or_business") keys.push(`career.${r.outcome}`);
  else if (RULE_OUTCOMES[id].length) keys.push(`ask.rule.${id}.${r.outcome}`);
  const pk = PLANET_KEYS[id];
  if (pk) r.planets.forEach((p, i) => { const k = pk(p, i); if (k) keys.push(k); });
  return { id, ...r, keys: [...new Set(keys)] };
}

export const RULE_IDS = Object.keys(RULES);
