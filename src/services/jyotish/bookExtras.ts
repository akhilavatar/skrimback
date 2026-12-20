// -----------------------------------------------------------------------------
// Jyotish Mitra round 27 — extras from the books (BPHS, the KP Readers and
// Astro Secrets). Every rule here is written in our own words.
//
//   ashtakavargaReduced  Trikona and Ekadhipatya Shodhana, and Shodhya Pinda
//   argala               support (Argala) and blocking (Virodha) for each house
//   nabhasaYogas         Sankhya, Ashraya and the shape (Akriti) yogas
//   specialLagnas        Bhava, Hora and Ghati Lagna
//   ashtottari           Ashtottari Dasha (108 years, 8 lords)
//   KP:
//     subSubLord         the 4th level (sub-sub lord) of a longitude
//     rulingPlanets      day lord, Moon's sign and star lords, Lagna's sign
//                        and star lords (and the Lagna sub-lord when six are
//                        asked for, as in Astro Secrets)
//     kpBirthTimeCheck   are the birth Lagna's star and sub lords among the
//                        ruling planets of a moment?
//     retrogradeFlags    planets in the star or sub of a retrograde planet
//                        (results delayed or weakened)
//     nodeAgents         what Rahu and Ketu stand in for
//     kpMarriage         is marriage promised by the 7th cusp's sub-lord?
//     kpHorary           a horary chart from a number 1 to 249
//
// These are first versions for the astrologer to check against the books
// and a reference program (SECTION notes in BOOK_EXTRAS_NOTES).
// -----------------------------------------------------------------------------
import { ascendantFromRamc, grahaPositions, norm360, siderealAscendant, siderealBodyLongitude, skyMoment, sunDay, type GrahaId } from "./astro.js";
import type { Ashtakavarga } from "./ashtakavarga.js";
import type { BirthChart } from "./chartService.js";
import { aspectHouses, PLANETS7, SIGN_LORD, type Planet7 } from "./dignity.js";
import { kpChart, kpLords, kpSignificators, placidusCusps, VIMSHOTTARI, type KpChart, type KpPoint } from "./kp.js";
import { krishnamurtiAyanamshaDeg } from "./ayanamsha.js";
import { beneficsOf, jyotishRules, type JyotishRules } from "./ruleSettings.js";
import { registerCatalogEntries } from "./textCatalog.js";

registerCatalogEntries({ id: "book", label: "Book extras" }, [
  { key: "book.shodhana", label: "Ashtakavarga reductions (Shodhana) and Shodhya Pinda", hasTone: false },
  { key: "book.argala", label: "Argala (support) and Virodha (blocking)", hasTone: false },
  { key: "book.nabhasa", label: "Nabhasa Yogas", hasTone: false },
  { key: "book.special_lagnas", label: "Bhava, Hora and Ghati Lagna", hasTone: false },
  { key: "dasha.ashtottari", label: "Ashtottari Dasha", hasTone: false },
  { key: "kp.ruling_planets", label: "KP ruling planets", hasTone: false },
  { key: "kp.sub_sub", label: "KP sub-sub lord", hasTone: false },
  { key: "kp.retrograde", label: "KP: star or sub of a retrograde planet", hasTone: false },
  { key: "kp.node_agents", label: "KP: Rahu and Ketu as agents", hasTone: false },
  { key: "kp.marriage", label: "KP: is marriage promised", hasTone: false },
  { key: "kp.horary", label: "KP horary (number 1 to 249)", hasTone: false },
]);

export const BOOK_EXTRAS_NOTES = [
  "Ekadhipatya Shodhana uses the common reading of BPHS: Cancer and Leo are not reduced; only the seven planets count as occupants.",
  "Nabhasa Yogas use the seven planets (not Rahu and Ketu), counted from the Lagna. Only the clear-cut shape yogas are checked.",
  "Ashtottari counts Abhijit as its own star inside Saturn's group. Books apply it only to some charts; the astrologer decides when to use it.",
  "KP ruling planets use the Vedic day (sunrise to sunrise) for the day lord.",
];

const nth = (from: number, to: number) => ((to - from + 12) % 12) + 1;
const r2 = (x: number) => Math.round(x * 100) / 100;
const ord = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
const NAK = 360 / 27;

// ---- Ashtakavarga reductions ----

const RASI_MULT = [7, 10, 8, 4, 10, 5, 7, 8, 9, 5, 11, 12];
const GRAHA_MULT: Record<Planet7, number> = { sun: 5, moon: 5, mars: 8, mercury: 5, jupiter: 10, venus: 7, saturn: 5 };
/** Pairs of signs with one lord (Cancer and Leo have one sign each). */
const SAME_LORD_PAIRS: Array<[number, number]> = [[1, 8], [2, 7], [3, 6], [9, 12], [10, 11]];

/** Trikona Shodhana on one row of 12 (index 0 = Mesha). */
export function trikonaShodhana(row: number[]): number[] {
  const out = [...row];
  for (let g = 0; g < 4; g++) {
    const idx = [g, g + 4, g + 8];
    const vals = idx.map((i) => out[i]);
    if (vals.some((v) => v === 0)) continue; // a zero in the group: leave it
    const min = Math.min(...vals);
    const allSame = vals.every((v) => v === vals[0]);
    for (const i of idx) out[i] = allSame ? 0 : out[i] - min;
  }
  return out;
}

/** Ekadhipatya Shodhana after Trikona; `occupied[i]` = a planet sits in sign i+1. */
export function ekadhipatyaShodhana(row: number[], occupied: boolean[]): number[] {
  const out = [...row];
  for (const [a, b] of SAME_LORD_PAIRS) {
    const i = a - 1, j = b - 1;
    const x = out[i], y = out[j];
    if (x === 0 || y === 0) continue;
    if (occupied[i] && occupied[j]) continue;
    if (!occupied[i] && !occupied[j]) {
      const m = x === y ? 0 : Math.min(x, y);
      out[i] = m;
      out[j] = m;
      continue;
    }
    const [full, empty] = occupied[i] ? [i, j] : [j, i];
    // The empty sign gives way: to nothing when the occupied one has as many or more, else down to its value.
    out[empty] = out[full] >= out[empty] ? 0 : out[full];
  }
  return out;
}

export function ashtakavargaReduced(av: Ashtakavarga, chart: BirthChart) {
  const signOf = Object.fromEntries(chart.grahas.map((g) => [g.id, g.rashi])) as Record<GrahaId, number>;
  const occupied = Array.from({ length: 12 }, (_, i) => PLANETS7.some((p) => signOf[p] === i + 1));
  const rows = PLANETS7.map((p) => {
    const trikona = trikonaShodhana(av.bhinna[p]);
    const ekadhipatya = ekadhipatyaShodhana(trikona, occupied);
    const rasiPinda = ekadhipatya.reduce((s, v, i) => s + v * RASI_MULT[i], 0);
    const grahaPinda = PLANETS7.reduce((s, q) => s + ekadhipatya[signOf[q] - 1] * GRAHA_MULT[q], 0);
    return { planet: p, trikona, ekadhipatya, rasiPinda, grahaPinda, shodhyaPinda: rasiPinda + grahaPinda };
  });
  return { rows, key: "book.shodhana" };
}

// ---- Argala ----

const ARGALA_PAIRS: Array<{ from: number; against: number; kind: "primary" | "secondary" }> = [
  { from: 2, against: 12, kind: "primary" },
  { from: 4, against: 10, kind: "primary" },
  { from: 11, against: 3, kind: "primary" },
  { from: 5, against: 9, kind: "secondary" },
];

/** For each house: planets that support it (Argala) and whether the opposite house blocks it (Virodha). */
export function argala(chart: BirthChart) {
  const first = chart.houses[0].rashi;
  const inSign = (s: number) => chart.grahas.filter((g) => g.rashi === s).map((g) => g.id);
  return {
    houses: Array.from({ length: 12 }, (_, i) => {
      const sign = ((first - 1 + i) % 12) + 1;
      const at = (n: number) => ((sign - 1 + n - 1) % 12) + 1;
      const items = ARGALA_PAIRS.map((p) => {
        const by = inSign(at(p.from));
        const against = inSign(at(p.against));
        return { from: p.from, kind: p.kind, by, blockedBy: against, holds: by.length > 0 && by.length > against.length };
      }).filter((x) => x.by.length > 0);
      // Malefics in the 3rd also give Argala (BPHS); shown as its own row.
      const third = inSign(at(3)).filter((g) => ["sun", "mars", "saturn", "rahu", "ketu"].includes(g));
      if (third.length) items.push({ from: 3, kind: "primary", by: third, blockedBy: [], holds: true });
      return { house: i + 1, sign, argala: items };
    }),
    key: "book.argala",
  };
}

// ---- Nabhasa Yogas ----

export interface NabhasaFound { id: string; name: string; group: "sankhya" | "ashraya" | "akriti"; because: string }

const SANKHYA = ["Gola", "Yuga", "Shoola", "Kedara", "Paasha", "Daama", "Vallaki (Veena)"];

export function nabhasaYogas(chart: BirthChart): NabhasaFound[] {
  const first = chart.houses[0].rashi;
  const signs = PLANETS7.map((p) => chart.grahas.find((g) => g.id === p)!.rashi);
  const houses = new Set(signs.map((s) => nth(first, s)));
  const out: NabhasaFound[] = [];
  const distinct = new Set(signs).size;
  out.push({ id: `sankhya_${distinct}`, name: `${SANKHYA[distinct - 1]} Yoga`, group: "sankhya", because: `The seven planets are in ${distinct} sign${distinct > 1 ? "s" : ""}.` });

  const mod = (s: number) => (s - 1) % 3; // 0 movable, 1 fixed, 2 dual
  if (signs.every((s) => mod(s) === 0)) out.push({ id: "rajju", name: "Rajju Yoga", group: "ashraya", because: "All seven planets are in movable signs." });
  if (signs.every((s) => mod(s) === 1)) out.push({ id: "musala", name: "Musala Yoga", group: "ashraya", because: "All seven planets are in fixed signs." });
  if (signs.every((s) => mod(s) === 2)) out.push({ id: "nala", name: "Nala Yoga", group: "ashraya", because: "All seven planets are in dual signs." });

  const exactly = (set: number[]) => [...houses].every((h) => set.includes(h)) && set.every((h) => houses.has(h));
  const within = (set: number[]) => [...houses].every((h) => set.includes(h));
  const run = (start: number, len: number) => Array.from({ length: len }, (_, i) => ((start - 1 + i) % 12) + 1);
  const shape = (id: string, name: string, ok: boolean, because: string) => { if (ok) out.push({ id, name: `${name} Yoga`, group: "akriti", because }); };

  shape("shakata", "Shakata", exactly([1, 7]), "All planets are in the 1st and 7th houses.");
  shape("vihaga", "Vihaga", exactly([4, 10]), "All planets are in the 4th and 10th houses.");
  for (const [a, b] of [[1, 4], [4, 7], [7, 10], [10, 1]]) shape("gada", "Gada", exactly([a, b]), `All planets are in the ${ord(a)} and ${ord(b)} houses (two kendras side by side).`);
  shape("shringataka", "Shringataka", exactly([1, 5, 9]), "All planets are in the 1st, 5th and 9th houses.");
  for (const set of [[2, 6, 10], [3, 7, 11], [4, 8, 12]]) shape("hala", "Hala", exactly(set), `All planets are in houses ${set.join(", ")}.`);
  shape("kamala", "Kamala", exactly([1, 4, 7, 10]), "The planets fill all four kendras and nothing else.");
  shape("vapi", "Vapi", within([2, 5, 8, 11]) || within([3, 6, 9, 12]), "All planets are in the houses after the kendras, or all in the houses before them.");
  const fours: Array<[string, string, number]> = [["yupa", "Yupa", 1], ["ishu", "Ishu", 4], ["shakti", "Shakti", 7], ["danda", "Danda", 10]];
  for (const [id, name, s] of fours) shape(id, name, exactly(run(s, 4)), `The planets fill the four houses from the ${ord(s)}.`);
  const sevens: Array<[string, string, number]> = [["nauka", "Nauka", 1], ["koota", "Koota", 4], ["chhatra", "Chhatra", 7], ["chapa", "Chapa", 10]];
  for (const [id, name, s] of sevens) shape(id, name, exactly(run(s, 7)), `The planets fill the seven houses from the ${ord(s)}.`);
  for (const s of [2, 3, 5, 6, 8, 9, 11, 12]) shape("ardhachandra", "Ardhachandra", exactly(run(s, 7)), `The planets fill seven houses in a row from house ${s}.`);
  shape("chakra", "Chakra", exactly([1, 3, 5, 7, 9, 11]), "The planets fill six alternate houses from the 1st.");
  shape("samudra", "Samudra", exactly([2, 4, 6, 8, 10, 12]), "The planets fill six alternate houses from the 2nd.");
  return out;
}

// ---- Bhava, Hora and Ghati Lagna ----

/** From the Sun's position at sunrise: Bhava moves one sign per 2 hours, Hora one per hour, Ghati one per 24 minutes. */
export function specialLagnas(chart: BirthChart) {
  const utc = new Date(chart.birth.utc);
  const day = sunDay(utc, chart.birth.latitude, chart.birth.longitude);
  if (!day.sunrise) return null;
  const sunAtRise = siderealBodyLongitude("sun", day.sunrise);
  const minutes = (utc.getTime() - day.sunrise.getTime()) / 60_000;
  const at = (minutesPerSign: number) => {
    const lon = norm360(sunAtRise + (minutes / minutesPerSign) * 30);
    return { longitude: r2(lon), rashi: Math.floor(lon / 30) + 1, degreeInRashi: r2(lon % 30) };
  };
  return { minutesFromSunrise: Math.round(minutes), bhava: at(120), hora: at(60), ghati: at(24), key: "book.special_lagnas" };
}

// ---- Ashtottari ----

export const ASHTOTTARI: Array<[GrahaId, number]> = [["sun", 6], ["moon", 15], ["mars", 8], ["mercury", 17], ["saturn", 10], ["jupiter", 19], ["rahu", 12], ["venus", 21]];
/** 28 stars with Abhijit: start of each, degrees. Index 21 is Abhijit. */
const STARS28: number[] = (() => {
  const out: number[] = [];
  for (let i = 0; i < 21; i++) out.push(i * NAK); // Ashwini .. Uttara Ashadha
  out.push(276 + 40 / 60); // Abhijit: last quarter of Uttara Ashadha
  out.push(280 + 53 / 60 + 20 / 3600); // Shravana after its first fifteenth
  for (let i = 22; i < 27; i++) out.push(i * NAK); // Dhanishta .. Revati
  return out;
})();
/** Groups of the 28 stars by lord, in Ashtottari order, starting from Ardra. */
const ASHTOTTARI_GROUPS: number[][] = [[5, 6, 7, 8], [9, 10, 11], [12, 13, 14, 15], [16, 17, 18], [19, 20, 21, 22], [23, 24, 25], [26, 27, 0, 1], [2, 3, 4]];

export function ashtottari(moonLongitude: number, birthUtc: Date) {
  const lon = norm360(moonLongitude);
  let star = 27;
  for (let i = 0; i < 28; i++) if (lon >= STARS28[i]) star = i;
  const start = STARS28[star];
  const end = star === 27 ? 360 : STARS28[star + 1];
  const frac = (lon - start) / (end - start);
  const g = ASHTOTTARI_GROUPS.findIndex((grp) => grp.includes(star));
  const pos = ASHTOTTARI_GROUPS[g].indexOf(star);
  const done = (pos + frac) / ASHTOTTARI_GROUPS[g].length;
  const YEAR_MS = 365.25 * 86_400_000;
  const birth = birthUtc.getTime();
  let t = birth - done * ASHTOTTARI[g][1] * YEAR_MS;
  const iso = (ms: number) => new Date(ms).toISOString();
  const periods = [];
  for (let i = 0; i < 8; i++) {
    const [lord, years] = ASHTOTTARI[(g + i) % 8];
    const mdEnd = t + years * YEAR_MS;
    const subs = [];
    let s = t;
    for (let j = 0; j < 8; j++) {
      const [sl, sy] = ASHTOTTARI[(g + i + j) % 8];
      const e = s + ((years * sy) / 108) * YEAR_MS;
      if (e > birth) subs.push({ lord: sl, start: iso(Math.max(s, birth)), end: iso(e) });
      s = e;
    }
    periods.push({ lord, years, start: iso(Math.max(t, birth)), end: iso(mdEnd), antardashas: subs });
    t = mdEnd;
  }
  return { balance: { lord: ASHTOTTARI[g][0], years: r2(ASHTOTTARI[g][1] * (1 - done)) }, mahadashas: periods, key: "dasha.ashtottari" };
}

// ---- KP extras ----

/** Sub-sub lord: the sub's own span split again in Vimshottari order from the sub-lord. */
export function subSubLord(longitude: number): GrahaId {
  const lon = norm360(longitude);
  const nakIdx = Math.min(26, Math.floor(lon / NAK));
  let within = ((lon - nakIdx * NAK) / NAK) * 120; // in "years" across the star
  let i0 = nakIdx % 9;
  for (let i = 0; i < 9; i++) {
    const idx = (nakIdx % 9 + i) % 9;
    const yrs = VIMSHOTTARI[idx][1];
    if (within < yrs || i === 8) { i0 = idx; break; }
    within -= yrs;
  }
  const subYears = VIMSHOTTARI[i0][1];
  let inner = (within / subYears) * 120; // position across the sub, scaled to 120
  for (let i = 0; i < 9; i++) {
    const idx = (i0 + i) % 9;
    const yrs = VIMSHOTTARI[idx][1];
    if (inner < yrs || i === 8) return VIMSHOTTARI[idx][0];
    inner -= yrs;
  }
  return VIMSHOTTARI[i0][0];
}

const WEEKDAY_LORD: Planet7[] = ["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn"];

function kpShift(at: Date, rules: JyotishRules): number {
  const m = skyMoment(at);
  return rules.kpAyanamsha === "krishnamurti" ? m.ayanamsha - krishnamurtiAyanamshaDeg(m.jdUt) : 0;
}

/** Ruling planets at a moment and place (5 by default, 6 with the Lagna sub-lord). */
export function rulingPlanets(at: Date, latitude: number, longitude: number, withLagnaSub = false, rules: JyotishRules = jyotishRules()) {
  const shift = kpShift(at, rules);
  const day = sunDay(at, latitude, longitude);
  const ref = day.sunrise ?? at;
  const weekday = new Date(ref.getTime() + (longitude / 15) * 3_600_000).getUTCDay();
  const moon = kpLords(norm360(siderealBodyLongitude("moon", at) + shift));
  const lagna = kpLords(norm360(siderealAscendant(at, latitude, longitude) + shift));
  const list: Array<{ role: string; planet: GrahaId }> = [
    { role: "Day lord", planet: WEEKDAY_LORD[weekday] },
    { role: "Moon sign lord", planet: moon.signLord },
    { role: "Moon star lord", planet: moon.starLord },
    { role: "Lagna sign lord", planet: lagna.signLord },
    { role: "Lagna star lord", planet: lagna.starLord },
  ];
  if (withLagnaSub) list.push({ role: "Lagna sub-lord", planet: lagna.subLord });
  return { at: at.toISOString(), list, planets: [...new Set(list.map((x) => x.planet))], key: "kp.ruling_planets" };
}

/** Are the birth Lagna's star and sub lords among the ruling planets of the moment given (KP's time check)? */
export function kpBirthTimeCheck(chart: BirthChart, at: Date, latitude: number, longitude: number, rules: JyotishRules = jyotishRules()) {
  const kp = kpChart(chart, rules);
  if (!kp) return null;
  const rp = rulingPlanets(at, latitude, longitude, rules.kpAyanamsha === "krishnamurti", rules);
  const asc = kp.cusps[0];
  return {
    rulingPlanets: rp,
    lagnaStarLord: asc.starLord,
    lagnaSubLord: asc.subLord,
    starLordFound: rp.planets.includes(asc.starLord),
    subLordFound: rp.planets.includes(asc.subLord),
  };
}

/** Planets whose star lord or sub-lord is retrograde (Rahu and Ketu always move back, so they don't count). */
export function retrogradeFlags(chart: BirthChart, kp: KpChart) {
  const retro = new Set(chart.grahas.filter((g) => g.retrograde && g.id !== "rahu" && g.id !== "ketu").map((g) => g.id));
  return {
    planets: kp.planets
      .map((p) => ({ planet: p.id, starLordRetrograde: retro.has(p.starLord), subLordRetrograde: retro.has(p.subLord) }))
      .filter((p) => p.starLordRetrograde || p.subLordRetrograde),
    cusps: kp.cusps
      .map((c) => ({ house: c.house, subLord: c.subLord, subLordRetrograde: retro.has(c.subLord) }))
      .filter((c) => c.subLordRetrograde),
    key: "kp.retrograde",
  };
}

/** Rahu and Ketu give the results of: their sign lord, their star lord, planets with them, and planets aspecting them. */
export function nodeAgents(chart: BirthChart, kp: KpChart | null) {
  const signOf = (id: GrahaId) => chart.grahas.find((g) => g.id === id)!.rashi;
  return (["rahu", "ketu"] as GrahaId[]).map((n) => {
    const s = signOf(n);
    const g = chart.grahas.find((x) => x.id === n)!;
    return {
      node: n,
      signLord: SIGN_LORD[s],
      starLord: kp ? kp.planets.find((p) => p.id === n)!.starLord : kpLords(g.longitude).starLord,
      with: chart.grahas.filter((x) => x.id !== n && x.rashi === s && x.id !== "rahu" && x.id !== "ketu").map((x) => x.id),
      aspectedBy: PLANETS7.filter((p) => aspectHouses(p).some((h) => nth(signOf(p), s) === h)),
    };
  });
}

/** Houses a planet signifies, from the four significator levels. */
function housesOf(kp: KpChart, planet: GrahaId): number[] {
  return kp.significators.filter((s) => s.levels.some((l) => l.includes(planet))).map((s) => s.house);
}

/** Marriage in KP: the 7th cusp's sub-lord should signify 2, 7 or 11; 1, 6 and 10 work against it. */
export function kpMarriage(kp: KpChart) {
  const sub = kp.cusps[6].subLord;
  const houses = housesOf(kp, sub);
  const forIt = houses.filter((h) => [2, 7, 11].includes(h));
  const against = houses.filter((h) => [1, 6, 10].includes(h));
  return { subLord: sub, signifies: houses, forIt, against, promised: forIt.length > 0, key: "kp.marriage" };
}

/** The start of each of the 249 KP horary divisions (sub boundaries split at sign edges). */
export const HORARY_STARTS: number[] = (() => {
  const b: number[] = [];
  for (let n = 0; n < 27; n++) {
    let t = n * NAK;
    for (let i = 0; i < 9; i++) {
      b.push(t);
      t += (VIMSHOTTARI[(n % 9 + i) % 9][1] / 120) * NAK;
    }
  }
  for (let k = 0; k < 12; k++) b.push(k * 30);
  return [...new Set(b.map((x) => Math.round(x * 1e6) / 1e6))].sort((x, y) => x - y);
})();

/**
 * KP horary: the person gives a number 1 to 249. The Lagna is put at the start
 * of that division (a hair inside it); the cusps are Placidus for the place,
 * and the planets are where they are at the moment of the question.
 */
export function kpHorary(number: number, at: Date, latitude: number, longitude: number, nodeType: "mean" | "true", rules: JyotishRules = jyotishRules()) {
  if (!Number.isInteger(number) || number < 1 || number > HORARY_STARTS.length) return null;
  const m = skyMoment(at);
  const kpAyan = rules.kpAyanamsha === "krishnamurti" ? krishnamurtiAyanamshaDeg(m.jdUt) : m.ayanamsha;
  const shift = m.nutationLon + kpAyan; // tropical (true equinox) → KP sidereal
  const ascSid = norm360(HORARY_STARTS[number - 1] + 1e-4);
  const ascTrop = norm360(ascSid + shift);
  // Find the RAMC whose ascendant is ascTrop at this latitude (scan, then refine).
  const diff = (ramc: number) => norm360(ascendantFromRamc(ramc, latitude, m.trueObliquity) - ascTrop + 180) - 180;
  let best = 0;
  let bestErr = Infinity;
  for (let r = 0; r < 360; r += 0.5) {
    const e = Math.abs(diff(r));
    if (e < bestErr) { bestErr = e; best = r; }
  }
  let lo = best - 0.5, hi = best + 0.5;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (Math.sign(diff(mid)) === Math.sign(diff(lo))) lo = mid; else hi = mid;
  }
  const ramc = norm360((lo + hi) / 2);
  const eps = m.trueObliquity;
  const mcTrop = norm360(Math.atan2(Math.sin(ramc * Math.PI / 180), Math.cos(ramc * Math.PI / 180) * Math.cos(eps * Math.PI / 180)) * 180 / Math.PI);
  const trop = placidusCusps(ramc, latitude, eps, ascTrop, mcTrop);
  const sidCusps = trop ? trop.map((c) => norm360(c - shift)) : Array.from({ length: 12 }, (_, i) => norm360(ascSid + i * 30));
  const lahiriToKp = m.ayanamsha - kpAyan;
  const positions = grahaPositions(at, nodeType).map((p) => ({ ...p, longitude: norm360(p.longitude + lahiriToKp) }));
  const cusps = sidCusps.map((c, i) => ({ house: i + 1, ...kpLords(c) }));
  const houseOf = (lon: number) => {
    for (let i = 0; i < 12; i++) {
      const span = norm360(sidCusps[(i + 1) % 12] - sidCusps[i]);
      if (norm360(lon - sidCusps[i]) < span) return i + 1;
    }
    return 1;
  };
  const planets: Array<KpPoint & { id: GrahaId; house: number; retrograde: boolean }> = positions.map((p) => ({
    id: p.id,
    house: houseOf(p.longitude),
    retrograde: p.speed < 0 && p.id !== "rahu" && p.id !== "ketu",
    ...kpLords(p.longitude),
  }));
  return {
    number,
    at: at.toISOString(),
    houseSystem: trop ? "placidus" : "equal",
    cusps,
    planets,
    significators: kpSignificators(cusps, planets),
    rulingPlanets: rulingPlanets(at, latitude, longitude, false, rules),
    key: "kp.horary",
  };
}

// ---- everything for one chart ----

export function bookExtras(chart: BirthChart, av: Ashtakavarga, rules: JyotishRules = jyotishRules()) {
  const kp = kpChart(chart, rules);
  const benefics = beneficsOf(chart, rules);
  return {
    shodhana: ashtakavargaReduced(av, chart),
    argala: argala(chart),
    nabhasa: nabhasaYogas(chart),
    specialLagnas: chart.lagna ? specialLagnas(chart) : null,
    ashtottari: ashtottari(chart.grahas.find((g) => g.id === "moon")!.longitude, new Date(chart.birth.utc)),
    kp: kp
      ? {
          subSub: [
            ...kp.cusps.map((c) => ({ what: `Cusp ${c.house}`, lord: subSubLord(c.longitude) })),
            ...kp.planets.map((p) => ({ what: p.id, lord: subSubLord(p.longitude) })),
          ],
          retrograde: retrogradeFlags(chart, kp),
          nodeAgents: nodeAgents(chart, kp),
          marriage: kpMarriage(kp),
          rulingAtBirth: rulingPlanets(new Date(chart.birth.utc), chart.birth.latitude, chart.birth.longitude, false, rules),
        }
      : null,
    benefics: [...benefics],
    notes: BOOK_EXTRAS_NOTES,
  };
}
