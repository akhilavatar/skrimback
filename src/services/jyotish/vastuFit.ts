// -----------------------------------------------------------------------------
// Jyotish Mitra — home Vastu check, round 3: does this home suit this person?
//
// Traditional links between a birth chart and a home, each shown with its
// reason and always worded as tradition, never as certainty:
//
//   element     the element of the Moon sign and of the Lagna gives a
//               supportive facing (fire east, earth south, air west, water north)
//   dasha       the planets of the running Mahadasha and Antardasha each rule
//               a direction; that zone is the one to keep clean and strong now
//   name        the first sound of the name gives a Nakshatra (Nama Nakshatra);
//               its ruling planet's direction is one more supportive direction
//   tips        the person's best desk and study direction, and sleeping head
//   aayadi      (off by default, JYOTISH_VASTU_AAYADI) the classical measures
//               of the house from length x width (Aaya, Vyaya, Yoni and the
//               house's Nakshatra against the owner's). Texts and units differ
//               by region; one common version is used until an expert checks it.
//
// The result is "traditionally a good fit", "a mixed fit" or "traditionally
// less supportive, with simple ways to balance it". No yes/no verdict, no
// fear, nothing about health or lifespan. Nothing is stored or logged.
// -----------------------------------------------------------------------------
import type { GrahaId } from "./astro.js";
import { NAKSHATRAS } from "./chartService.js";
import { currentVimshottari } from "./dasha.js";
import { nameNakshatra } from "./names.js";
import { registerCatalogEntries } from "./textCatalog.js";
import { DIRECTIONS, type Direction } from "./vastu.js";
import type { HomeLayout } from "./vastuHome.js";

/** Element of a sign (1 Mesha … 12 Meena): fire, earth, air, water in turn. */
export const ELEMENT_OF_SIGN = ["fire", "earth", "air", "water"] as const;
export type Element = (typeof ELEMENT_OF_SIGN)[number];
export const ELEMENT_DIRECTION: Record<Element, Direction> = { fire: "E", earth: "S", air: "W", water: "N" };
export const elementOf = (rashi: number): Element => ELEMENT_OF_SIGN[(rashi - 1) % 4];

/** The direction each planet rules in Vastu (Ketu has none in this list). */
export const PLANET_DIRECTION: Record<GrahaId, Direction | null> = {
  sun: "E", venus: "SE", mars: "S", rahu: "SW", saturn: "W", moon: "NW", mercury: "N", jupiter: "NE", ketu: null,
};

/** Parts of a home that keep a zone "busy" (heavy or wet) rather than clean and light. */
const BUSY = new Set(["toilet", "staircase", "store", "utility", "water_overhead"]);

export type FitBand = "good" | "mixed" | "less";
export type FitSource = "moon" | "lagna" | "name" | "mahadasha" | "antardasha";

export interface AayadiReading {
  areaSqFt: number;
  aaya: number;
  vyaya: number;
  yoni: number;
  houseNakshatra: number;
  ownerNakshatra: number;
  /** Which Nakshatra stood for the owner: the name's (traditional) or the birth one. */
  ownerFrom: "name" | "birth";
  tara: number;
  aayaOk: boolean;
  yoniOk: boolean;
  taraOk: boolean;
}

export interface HomeFit {
  band: FitBand;
  /** Supportive directions for this person, with where each comes from. */
  supportive: Array<{ direction: Direction; from: FitSource[] }>;
  moon: { rashi: number; element: Element; direction: Direction };
  lagna: { rashi: number; element: Element; direction: Direction } | null;
  name: { nakshatra: number; lord: GrahaId; direction: Direction | null; approximate: boolean } | null;
  dasha: { mahadasha: GrahaId; antardasha: GrahaId; direction: Direction | null; antarDirection: Direction | null } | null;
  /** The main door against the person's directions (null when no door was given). */
  door: { facing: Direction; match: "strong" | "partial" | "none" } | null;
  /** The zone of the running Mahadasha's planet in this home: clean and light, busy, or empty. */
  dashaZone: { zone: Direction; state: "light" | "busy" | "empty" | "missing" } | null;
  tips: { deskFacing: Direction; sleepHead: Direction };
  aayadi: AayadiReading | null;
  keys: string[];
}

export interface FitInput {
  lagnaRashi: number | null;
  moonRashi: number;
  moonLongitude: number;
  birthUtc: Date;
  birthNakshatra: number;
  name: string;
  home: HomeLayout;
  atMs: number;
  aayadiOn: boolean;
}

const PLANETS: GrahaId[] = ["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn", "rahu", "ketu"];

registerCatalogEntries({ id: "vastu_fit", label: "Vastu: does my home suit me?" }, [
  { key: "vastu.fit.intro", label: "Home fit: how it works", hasTone: false },
  { key: "vastu.fit.disclaimer", label: "Home fit: tradition, not certainty", hasTone: false },
  ...(["good", "mixed", "less"] as const).map((b) => ({ key: `vastu.fit.band.${b}`, label: `Home fit: ${b}`, hasTone: false })),
  ...(["E", "S", "W", "N"] as const).map((d) => ({ key: `vastu.fit.element.${d}`, label: `Home fit: an element that favours the ${d}`, hasTone: false })),
  ...(["strong", "partial", "none"] as const).map((m) => ({ key: `vastu.fit.door.${m}`, label: `Home fit: main door match (${m})`, hasTone: false })),
  ...PLANETS.map((p) => ({ key: `vastu.fit.dasha.${p}`, label: `Home fit: running ${p} period`, hasTone: false })),
  ...(["light", "busy", "empty", "missing"] as const).map((s) => ({ key: `vastu.fit.zone.${s}`, label: `Home fit: the period's zone is ${s}`, hasTone: false })),
  { key: "vastu.fit.name", label: "Home fit: the name's Nakshatra direction", hasTone: false },
  { key: "vastu.fit.tip.desk", label: "Home fit: your desk direction", hasTone: false },
  { key: "vastu.fit.tip.sleep", label: "Home fit: your sleeping direction", hasTone: false },
  { key: "vastu.fit.aayadi.intro", label: "Aayadi: the classical house measures", hasTone: false },
  { key: "vastu.fit.aayadi.aaya.ok", label: "Aayadi: income (Aaya) above outgo (Vyaya)", hasTone: false },
  { key: "vastu.fit.aayadi.aaya.low", label: "Aayadi: income (Aaya) not above outgo (Vyaya)", hasTone: false },
  { key: "vastu.fit.aayadi.yoni.ok", label: "Aayadi: a favoured Yoni", hasTone: false },
  { key: "vastu.fit.aayadi.yoni.low", label: "Aayadi: a less favoured Yoni", hasTone: false },
  { key: "vastu.fit.aayadi.tara.ok", label: "Aayadi: house star in harmony with yours", hasTone: false },
  { key: "vastu.fit.aayadi.tara.low", label: "Aayadi: house star less in harmony with yours", hasTone: false },
]);

/** Good Yonis: Dhwaja, Simha, Vrishabha, Gaja (the odd ones). */
const GOOD_YONI = new Set([1, 3, 5, 7]);
/** Good Taras counted from the owner's star: Sampat, Kshema, Sadhana, Mitra, Param Mitra. */
const GOOD_TARA = new Set([2, 4, 6, 8, 9]);
const rem = (n: number, d: number) => n % d || d;

/** One common version of the Aayadi measures, area in square feet (regional texts differ). */
export function aayadi(lengthFt: number, widthFt: number, ownerNakshatra: number, ownerFrom: "name" | "birth"): AayadiReading {
  const areaSqFt = Math.max(1, Math.round(lengthFt * widthFt));
  const aaya = rem(areaSqFt * 8, 12);
  const vyaya = rem(areaSqFt * 9, 10);
  const yoni = rem(areaSqFt * 3, 8);
  const houseNakshatra = rem(areaSqFt * 8, 27);
  const count = ((houseNakshatra - ownerNakshatra + 27) % 27) + 1;
  const tara = ((count - 1) % 9) + 1;
  return { areaSqFt, aaya, vyaya, yoni, houseNakshatra, ownerNakshatra, ownerFrom, tara, aayaOk: aaya > vyaya, yoniOk: GOOD_YONI.has(yoni), taraOk: GOOD_TARA.has(tara) };
}

/** True when two of the eight directions share a side (N and NE do, N and S don't). */
const near = (a: Direction, b: Direction) => a === b || a.includes(b) || b.includes(a);

export function homeFit(input: FitInput): HomeFit {
  const keys = new Set<string>(["vastu.fit.intro", "vastu.fit.disclaimer"]);
  const from = new Map<Direction, FitSource[]>();
  const add = (d: Direction | null, s: FitSource) => {
    if (!d) return;
    from.set(d, [...(from.get(d) ?? []), s]);
  };

  const moonEl = elementOf(input.moonRashi);
  const moon = { rashi: input.moonRashi, element: moonEl, direction: ELEMENT_DIRECTION[moonEl] };
  add(moon.direction, "moon");
  keys.add(`vastu.fit.element.${moon.direction}`);

  let lagna: HomeFit["lagna"] = null;
  if (input.lagnaRashi) {
    const el = elementOf(input.lagnaRashi);
    lagna = { rashi: input.lagnaRashi, element: el, direction: ELEMENT_DIRECTION[el] };
    add(lagna.direction, "lagna");
    keys.add(`vastu.fit.element.${lagna.direction}`);
  }

  let name: HomeFit["name"] = null;
  const nn = input.name.trim() ? nameNakshatra(input.name)[0] : undefined;
  if (nn) {
    const lord = NAKSHATRAS[nn.nakshatra - 1].lord as GrahaId;
    name = { nakshatra: nn.nakshatra, lord, direction: PLANET_DIRECTION[lord], approximate: nn.approximate };
    add(name.direction, "name");
    keys.add("vastu.fit.name");
  }

  let dasha: HomeFit["dasha"] = null;
  const cur = currentVimshottari(input.moonLongitude, input.birthUtc, input.atMs);
  if (cur) {
    const md = cur.mahadasha.lord;
    const ad = cur.antardasha.lord;
    dasha = { mahadasha: md, antardasha: ad, direction: PLANET_DIRECTION[md], antarDirection: PLANET_DIRECTION[ad] };
    add(dasha.direction, "mahadasha");
    if (ad !== md) add(dasha.antarDirection, "antardasha");
    keys.add(`vastu.fit.dasha.${md}`);
  }

  // The door: a strong match is the Moon's or Lagna's direction (or a corner next to it).
  let door: HomeFit["door"] = null;
  const facing = input.home.doorFacing;
  if (facing) {
    const strong = [moon.direction, lagna?.direction].some((d) => d && near(facing, d));
    const partial = [name?.direction, dasha?.direction].some((d) => d && near(facing, d));
    door = { facing, match: strong ? "strong" : partial ? "partial" : "none" };
    keys.add(`vastu.fit.door.${door.match}`);
  }

  // The zone of the running period's planet in this home.
  let dashaZone: HomeFit["dashaZone"] = null;
  if (dasha?.direction) {
    const z = dasha.direction;
    const missing = (input.home.missing ?? []).includes(z);
    const rooms = missing ? [] : input.home.cells[z] ?? [];
    const state = missing ? "missing" : rooms.some((r) => BUSY.has(r)) ? "busy" : rooms.length === 0 ? "empty" : "light";
    dashaZone = { zone: z, state };
    keys.add(`vastu.fit.zone.${state}`);
  }

  // Tips: face a supportive one of north, east and north-east at the desk (east if none).
  const deskOrder: Direction[] = ["NE", "E", "N"];
  const deskFacing = deskOrder.find((d) => from.has(d)) ?? "E";
  const tips = { deskFacing, sleepHead: "S" as Direction };
  keys.add("vastu.fit.tip.desk");
  keys.add("vastu.fit.tip.sleep");

  let aay: AayadiReading | null = null;
  const { lengthFt, widthFt } = input.home;
  if (input.aayadiOn && lengthFt && widthFt) {
    aay = aayadi(lengthFt, widthFt, name?.nakshatra ?? input.birthNakshatra, name ? "name" : "birth");
    keys.add("vastu.fit.aayadi.intro");
    keys.add(`vastu.fit.aayadi.aaya.${aay.aayaOk ? "ok" : "low"}`);
    keys.add(`vastu.fit.aayadi.yoni.${aay.yoniOk ? "ok" : "low"}`);
    keys.add(`vastu.fit.aayadi.tara.${aay.taraOk ? "ok" : "low"}`);
  }

  // Points: the door counts most, then the period's zone, then Aayadi when it's on.
  let points = 0;
  if (door) points += door.match === "strong" ? 2 : door.match === "partial" ? 1 : -1;
  if (dashaZone) points += dashaZone.state === "busy" || dashaZone.state === "missing" ? -1 : 1;
  if (aay) points += (aay.aayaOk ? 1 : -1) + (aay.yoniOk ? 1 : -1) + (aay.taraOk ? 1 : -1);
  const band: FitBand = points >= 2 ? "good" : points >= 0 ? "mixed" : "less";
  keys.add(`vastu.fit.band.${band}`);

  const supportive = DIRECTIONS.filter((d) => from.has(d)).map((d) => ({ direction: d, from: from.get(d)! }));
  return { band, supportive, moon, lagna, name, dasha, door, dashaZone, tips, aayadi: aay, keys: Array.from(keys) };
}
