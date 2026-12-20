// -----------------------------------------------------------------------------
// Jyotish Mitra round 5 — Yogas (planetary combinations) found in a chart.
// Each rule follows the common classical definition. The app only says that a
// yoga is present and which planets form it; what it means comes from the
// astrologer's approved text "yoga.<id>". The astrologer can ask for any rule
// to be tightened (cancellations, strength conditions) later.
// -----------------------------------------------------------------------------
import { aspectHouses, DEBILITATION_SIGN, EXALTATION_SIGN, NATURAL, OWN_SIGNS, PLANETS7, SIGN_LORD, type Planet7 } from "./dignity.js";
import { beneficsOf, jyotishRules, type JyotishRules } from "./ruleSettings.js";
import type { GrahaId } from "./astro.js";
import type { BirthChart } from "./chartService.js";
import { registerCatalogEntries } from "./textCatalog.js";

export interface YogaFound {
  id: string;
  name: string;
  planets: GrahaId[];
  /** Plain description of why the app found it (facts only). */
  because: string;
}

export const YOGA_NAMES: Record<string, string> = {
  gajakesari: "Gajakesari Yoga",
  budhaditya: "Budhaditya Yoga",
  raja: "Raja Yoga",
  dhana: "Dhana Yoga",
  ruchaka: "Ruchaka Yoga (Mars)",
  bhadra: "Bhadra Yoga (Mercury)",
  hamsa: "Hamsa Yoga (Jupiter)",
  malavya: "Malavya Yoga (Venus)",
  sasa: "Sasa Yoga (Saturn)",
  chandra_mangala: "Chandra-Mangala Yoga",
  sunapha: "Sunapha Yoga",
  anapha: "Anapha Yoga",
  durudhara: "Durudhara Yoga",
  kemadruma: "Kemadruma Yoga",
  vesi: "Vesi Yoga",
  vasi: "Vasi Yoga",
  ubhayachari: "Ubhayachari Yoga",
  adhi: "Adhi Yoga",
  amala: "Amala Yoga",
  neecha_bhanga: "Neecha Bhanga Raja Yoga",
  viparita: "Viparita Raja Yoga",
  parivartana: "Parivartana Yoga (exchange)",
};

registerCatalogEntries(
  { id: "yoga", label: "Yogas" },
  Object.entries(YOGA_NAMES).map(([id, label]) => ({ key: `yoga.${id}`, label, hasTone: false })),
);

const GRAHA_LABEL: Record<GrahaId, string> = { sun: "Sun", moon: "Moon", mars: "Mars", mercury: "Mercury", jupiter: "Jupiter", venus: "Venus", saturn: "Saturn", rahu: "Rahu", ketu: "Ketu" };
const nth = (from: number, to: number) => ((to - from + 12) % 12) + 1;

export function findYogas(chart: BirthChart, rules: JyotishRules = jyotishRules()): YogaFound[] {
  const out: YogaFound[] = [];
  const benefics = beneficsOf(chart, rules);
  const graha = (id: GrahaId) => chart.grahas.find((g) => g.id === id)!;
  const sign = Object.fromEntries(chart.grahas.map((g) => [g.id, g.rashi])) as Record<GrahaId, number>;
  const first = chart.houses[0].rashi; // Lagna sign, or the Moon's when time is unknown
  const houseOfSign = (s: number) => nth(first, s);
  const lordOfHouse = (h: number): Planet7 => SIGN_LORD[((first - 1 + h - 1) % 12) + 1];
  const add = (id: string, planets: GrahaId[], because: string) => {
    if (!out.some((y) => y.id === id && y.planets.join() === planets.join())) out.push({ id, name: YOGA_NAMES[id], planets, because });
  };
  const fromMoon = (g: GrahaId) => nth(sign.moon, sign[g]);
  const fromSun = (g: GrahaId) => nth(sign.sun, sign[g]);
  const together = (a: GrahaId, b: GrahaId) => sign[a] === sign[b];
  const mutual7 = (a: GrahaId, b: GrahaId) => nth(sign[a], sign[b]) === 7;
  const exchange = (a: Planet7, b: Planet7) => a !== b && SIGN_LORD[sign[a]] === b && SIGN_LORD[sign[b]] === a;
  const linked = (a: Planet7, b: Planet7) => a !== b && (together(a, b) || mutual7(a, b) || exchange(a, b));

  // Gajakesari (round 26, JYOTISH_RULE_GAJAKESARI).
  //   moon_kendra: Jupiter in a kendra (1, 4, 7, 10) from the Moon.
  //   bphs: Jupiter in a kendra from the Lagna or the Moon, joined or aspected
  //   by a benefic, and not debilitated, combust or in an enemy's sign.
  const aspectsSign = (p: GrahaId, target: number) => aspectHouses(p).some((n) => nth(sign[p], target) === n);
  if (rules.gajakesari === "moon_kendra") {
    if ([1, 4, 7, 10].includes(fromMoon("jupiter"))) add("gajakesari", ["jupiter", "moon"], `Jupiter is in house ${fromMoon("jupiter")} counted from the Moon.`);
  } else {
    const kMoon = [1, 4, 7, 10].includes(fromMoon("jupiter"));
    const kLagna = chart.lagna ? [1, 4, 7, 10].includes(houseOfSign(sign.jupiter)) : false;
    const helper = [...benefics].find((b) => b !== "jupiter" && (sign[b] === sign.jupiter || aspectsSign(b, sign.jupiter)));
    const weak = DEBILITATION_SIGN.jupiter === sign.jupiter || graha("jupiter").combust || NATURAL.jupiter[SIGN_LORD[sign.jupiter]] === -1;
    if ((kMoon || kLagna) && helper && !weak) {
      const where = kMoon ? `house ${fromMoon("jupiter")} from the Moon` : `house ${houseOfSign(sign.jupiter)} from the Lagna`;
      add("gajakesari", ["jupiter", "moon"], `Jupiter is in ${where}, ${GRAHA_LABEL[helper]} joins or aspects it, and Jupiter is not debilitated, combust or in an enemy's sign.`);
    }
  }
  // Budhaditya: Sun and Mercury in the same sign.
  if (together("sun", "mercury")) add("budhaditya", ["sun", "mercury"], "The Sun and Mercury are in the same sign.");
  // Chandra-Mangala: Moon and Mars together.
  if (together("moon", "mars")) add("chandra_mangala", ["moon", "mars"], "The Moon and Mars are in the same sign.");

  // Pancha Mahapurusha: Mars/Mercury/Jupiter/Venus/Saturn in own or exaltation sign, in a kendra.
  const mahapurusha: Array<[Planet7, string]> = [["mars", "ruchaka"], ["mercury", "bhadra"], ["jupiter", "hamsa"], ["venus", "malavya"], ["saturn", "sasa"]];
  for (const [p, id] of mahapurusha) {
    const strong = OWN_SIGNS[p].includes(sign[p]) || EXALTATION_SIGN[p] === sign[p];
    if (strong && [1, 4, 7, 10].includes(houseOfSign(sign[p]))) add(id, [p], `${GRAHA_LABEL[p]} is in its own or exaltation sign, in house ${houseOfSign(sign[p])}.`);
  }

  // Raja Yoga: a kendra lord (1, 4, 7, 10) linked with a trikona lord (1, 5, 9).
  const kendraLords = new Set([1, 4, 7, 10].map(lordOfHouse));
  const trikonaLords = new Set([1, 5, 9].map(lordOfHouse));
  for (const k of kendraLords) for (const t of trikonaLords) {
    if (k < t && linked(k, t)) add("raja", [k, t], `${GRAHA_LABEL[k]} (a kendra lord) and ${GRAHA_LABEL[t]} (a trikona lord) are together, opposite each other or in each other's signs.`);
    else if (t < k && linked(k, t)) add("raja", [t, k], `${GRAHA_LABEL[k]} (a kendra lord) and ${GRAHA_LABEL[t]} (a trikona lord) are together, opposite each other or in each other's signs.`);
  }
  // Dhana Yoga: lord of 2 or 11 together with lord of 1, 5 or 9.
  for (const w of new Set([2, 11].map(lordOfHouse))) for (const t of new Set([1, 5, 9].map(lordOfHouse))) {
    if (w !== t && together(w, t)) add("dhana", [w, t].sort() as GrahaId[], `${GRAHA_LABEL[w]} (lord of a wealth house) and ${GRAHA_LABEL[t]} (a trikona lord) are in the same sign.`);
  }

  // Moon's neighbours (Sun and the nodes don't count).
  const others = (exclude: GrahaId[]) => PLANETS7.filter((p) => !exclude.includes(p));
  const second = others(["sun", "moon"]).filter((p) => fromMoon(p) === 2);
  const twelfth = others(["sun", "moon"]).filter((p) => fromMoon(p) === 12);
  const withMoon = others(["sun", "moon"]).filter((p) => fromMoon(p) === 1);
  if (second.length && twelfth.length) add("durudhara", ["moon", ...second, ...twelfth], "There are planets in both the 2nd and the 12th sign from the Moon.");
  else if (second.length) add("sunapha", ["moon", ...second], "There are planets in the 2nd sign from the Moon.");
  else if (twelfth.length) add("anapha", ["moon", ...twelfth], "There are planets in the 12th sign from the Moon.");
  // Kemadruma cancels (round 26, JYOTISH_RULE_KEMADRUMA): bphs = any planet
  // other than the Sun in a kendra from the Lagna; moon_kendra = only the Moon
  // itself there. Without a birth time there is no Lagna to count from.
  const kendraFromLagna = (p: Planet7) => chart.lagna !== null && [1, 4, 7, 10].includes(houseOfSign(sign[p]));
  const kemaCancel = rules.kemadruma === "moon_kendra" ? kendraFromLagna("moon") : PLANETS7.some((p) => p !== "sun" && kendraFromLagna(p));
  if (!second.length && !twelfth.length && !withMoon.length && !kemaCancel) add("kemadruma", ["moon"], "No planet (other than the Sun, Rahu and Ketu) is with the Moon or on either side of it, and none cancels it from a kendra.");

  // Sun's neighbours (Moon and the nodes don't count).
  const sSecond = others(["sun", "moon"]).filter((p) => fromSun(p) === 2);
  const sTwelfth = others(["sun", "moon"]).filter((p) => fromSun(p) === 12);
  if (sSecond.length && sTwelfth.length) add("ubhayachari", ["sun", ...sSecond, ...sTwelfth], "There are planets in both the 2nd and the 12th sign from the Sun.");
  else if (sSecond.length) add("vesi", ["sun", ...sSecond], "There are planets in the 2nd sign from the Sun.");
  else if (sTwelfth.length) add("vasi", ["sun", ...sTwelfth], "There are planets in the 12th sign from the Sun.");

  // Adhi: benefics in 6, 7, 8 from the Moon.
  const adhi = (["mercury", "venus", "jupiter"] as Planet7[]).filter((p) => [6, 7, 8].includes(fromMoon(p)));
  if (adhi.length >= 2) add("adhi", ["moon", ...adhi], "Natural benefics sit in the 6th, 7th or 8th sign from the Moon.");
  // Amala: a benefic in the 10th from the Lagna or the Moon.
  for (const p of ["mercury", "venus", "jupiter"] as Planet7[]) {
    if (houseOfSign(sign[p]) === 10 || fromMoon(p) === 10) add("amala", [p], `${GRAHA_LABEL[p]} is in the 10th from the Lagna or the Moon.`);
  }

  // Neecha Bhanga: a debilitated planet whose debilitation sign's lord, or the
  // lord of its exaltation sign, is in a kendra from the Lagna or the Moon.
  for (const p of PLANETS7) {
    if (DEBILITATION_SIGN[p] !== sign[p]) continue;
    const helpers = [SIGN_LORD[sign[p]], SIGN_LORD[EXALTATION_SIGN[p]]];
    const helper = helpers.find((h) => [1, 4, 7, 10].includes(houseOfSign(sign[h])) || [1, 4, 7, 10].includes(fromMoon(h)));
    if (helper) add("neecha_bhanga", [p, helper], `${GRAHA_LABEL[p]} is debilitated, and ${GRAHA_LABEL[helper]} cancels it from a kendra.`);
  }
  // Viparita (round 26, JYOTISH_RULE_VIPARITA): lord of 6, 8 or 12 in 6, 8 or 12.
  //   bphs: its own house counts too; Harsha (6th lord) needs a malefic in the
  //   6th, Vimala (12th lord) needs a malefic with the 12th lord.
  //   other_dusthana: only in another of those houses, no other condition.
  const VIPARITA_NAME: Record<number, string> = { 6: "Harsha", 8: "Sarala", 12: "Vimala" };
  const maleficsIn = (s: number, except: GrahaId) => (chart.grahas.map((g) => g.id) as GrahaId[]).filter((id) => id !== except && !benefics.has(id) && sign[id] === s);
  for (const h of [6, 8, 12]) {
    const lord = lordOfHouse(h);
    const at = houseOfSign(sign[lord]);
    if (![6, 8, 12].includes(at)) continue;
    if (rules.viparita === "other_dusthana") {
      if (at !== h) add("viparita", [lord], `${GRAHA_LABEL[lord]}, lord of house ${h}, sits in house ${at}.`);
      continue;
    }
    const sixthSign = ((first - 1 + 5) % 12) + 1;
    if (h === 6 && !maleficsIn(sixthSign, lord).length) continue;
    if (h === 12 && !maleficsIn(sign[lord], lord).length) continue;
    add("viparita", [lord], `${VIPARITA_NAME[h]}: ${GRAHA_LABEL[lord]}, lord of house ${h}, sits in house ${at}.`);
  }
  // Parivartana: two planets in each other's signs.
  for (let i = 0; i < PLANETS7.length; i++) for (let j = i + 1; j < PLANETS7.length; j++) {
    const a = PLANETS7[i], b = PLANETS7[j];
    if (exchange(a, b)) add("parivartana", [a, b], `${GRAHA_LABEL[a]} and ${GRAHA_LABEL[b]} are in each other's signs.`);
  }
  return out;
}
