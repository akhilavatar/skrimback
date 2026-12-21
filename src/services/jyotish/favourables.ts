// -----------------------------------------------------------------------------
// Jyotish Mitra round 33 — favourable and unfavourable things.
//
// Favourable planets are the lords of the Lagna, 5th and 9th houses (the same
// as luckyThings). Unfavourable planets are the lords of the 6th, 8th and 12th
// houses (the dusthanas), leaving out any that is also a favourable lord.
// From each group come its days, colours, numbers, directions, metals,
// gemstones and the god traditionally prayed to. Anything that turns up on
// both sides is shown only as favourable.
//
// Without an exact birth time the houses are counted from the Moon sign.
// Gemstones always carry the caution; metals and gods are traditional
// suggestions, never cures.
// -----------------------------------------------------------------------------
import type { GrahaId } from "./astro.js";
import type { BirthChart } from "./chartService.js";
import { SIGN_LORD } from "./dignity.js";
import { GEMSTONE } from "./extras.js";
import { LUCKY } from "./horoscope.js";
import { registerCatalogEntries } from "./textCatalog.js";

export const WEEKDAY: Record<GrahaId, string | null> = {
  sun: "Sunday", moon: "Monday", mars: "Tuesday", mercury: "Wednesday", jupiter: "Thursday", venus: "Friday", saturn: "Saturday", rahu: null, ketu: null,
};
/** The metal traditionally linked to each planet. */
export const METAL: Record<GrahaId, string> = {
  sun: "Copper", moon: "Silver", mars: "Copper", mercury: "Bronze", jupiter: "Gold", venus: "Silver", saturn: "Iron", rahu: "Lead", ketu: "Mixed metal (panchaloha)",
};
/** The god most commonly prayed to for each planet. */
export const GOD: Record<GrahaId, string> = {
  sun: "Surya (the Sun god) or Shiva", moon: "Shiva and Parvati", mars: "Hanuman or Subramanya", mercury: "Vishnu", jupiter: "Dakshinamurthy or Vishnu",
  venus: "Lakshmi", saturn: "Hanuman or Shani", rahu: "Durga", ketu: "Ganesha",
};

registerCatalogEntries({ id: "extras", label: "Lucky things, Rudraksha and more" }, [
  { key: "favour.intro", label: "Favourable things: how they are chosen", hasTone: false },
  { key: "favour.unfavourable", label: "Unfavourable things: how to use them", hasTone: false },
  { key: "favour.metal", label: "Wearing a metal: what tradition says", hasTone: false },
  { key: "favour.god", label: "Praying to a planet's god", hasTone: false },
]);

export interface FavourPlanet {
  planet: GrahaId;
  /** Which house it rules that puts it here, e.g. [1, 6] for a Lagna lord that also rules the 6th. */
  houses: number[];
  day: string | null;
  colour: string;
  number: number;
  direction: string;
  metal: string;
  gemstone: string;
  god: string;
}

export interface Favourables {
  fromMoon: boolean;
  favourable: { planets: FavourPlanet[]; days: string[]; colours: string[]; numbers: number[]; directions: string[]; metals: string[]; gods: string[]; gemstones: string[] };
  unfavourable: { planets: FavourPlanet[]; days: string[]; colours: string[]; numbers: number[]; directions: string[]; metals: string[] };
  keys: string[];
}

const uniq = <T,>(xs: T[]) => [...new Set(xs)];

export function favourables(chart: BirthChart): Favourables {
  const base = chart.lagna?.rashi ?? chart.summary.moonRashi;
  const lordOf = (house: number): GrahaId => SIGN_LORD[((base - 1 + house - 1) % 12) + 1];
  const housesOf = (p: GrahaId) => [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].filter((h) => lordOf(h) === p);
  const card = (p: GrahaId): FavourPlanet => ({ planet: p, houses: housesOf(p), day: WEEKDAY[p], ...LUCKY[p], metal: METAL[p], gemstone: GEMSTONE[p], god: GOD[p] });

  const good = uniq([lordOf(1), lordOf(9), lordOf(5)]);
  const bad = uniq([lordOf(6), lordOf(8), lordOf(12)]).filter((p) => !good.includes(p));
  const fav = good.map(card);
  const unf = bad.map(card);
  const notGood = <T,>(xs: T[], goodXs: T[]) => uniq(xs).filter((x) => !goodXs.includes(x));

  const favourable = {
    planets: fav,
    days: uniq(fav.map((p) => p.day).filter((d): d is string => !!d)),
    colours: uniq(fav.map((p) => p.colour)),
    numbers: uniq(fav.map((p) => p.number)),
    directions: uniq(fav.map((p) => p.direction)),
    metals: uniq(fav.map((p) => p.metal)),
    gods: uniq(fav.map((p) => p.god)),
    gemstones: uniq(fav.map((p) => p.gemstone)),
  };
  return {
    fromMoon: !chart.lagna,
    favourable,
    unfavourable: {
      planets: unf,
      days: notGood(unf.map((p) => p.day).filter((d): d is string => !!d), favourable.days),
      colours: notGood(unf.map((p) => p.colour), favourable.colours),
      numbers: notGood(unf.map((p) => p.number), favourable.numbers),
      directions: notGood(unf.map((p) => p.direction), favourable.directions),
      metals: notGood(unf.map((p) => p.metal), favourable.metals),
    },
    keys: ["favour.intro", "favour.unfavourable", "favour.metal", "favour.god", "lucky.gem_caution"],
  };
}
