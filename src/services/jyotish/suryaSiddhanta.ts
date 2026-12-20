// -----------------------------------------------------------------------------
// Jyotish Mitra round 29 — Surya Siddhanta planets (optional).
//
// The traditional model as set out in the Surya Siddhanta (Burgess's 1860
// English translation, out of copyright), written here in our own code:
//
//   - days are counted from the start of Kali Yuga (midnight at Ujjain,
//     17/18 February 3102 BCE), when every mean planet stood at 0° Mesha,
//     the Moon's apogee at 90° and its node at 180°
//   - each mean planet moves by its number of turns in a Mahayuga
//     (4,320,000 years = 1,577,917,828 days)
//   - the Sun and Moon get one correction (manda) from their apsis
//   - Mars, Mercury, Jupiter, Venus and Saturn get the four-step correction:
//     half shighra, half manda, full manda (on the mean), full shighra
//   - the epicycles shrink between the ends of the even and odd quadrants
//
// No later "bija" corrections are applied, so Saturn and Mercury can be a few
// degrees from modern positions; that is the nature of the old model. Only
// the planets change: the Lagna and house cusps stay modern (Lahiri).
// JYOTISH_RULE_PLANET_MODEL=surya_siddhanta switches it on.
// -----------------------------------------------------------------------------
import type { GrahaId } from "./astro.js";

type SsBody = Exclude<GrahaId, "rahu" | "ketu">;

const MAHAYUGA_DAYS = 1_577_917_828;
/** Ujjain midnight at the start of Kali Yuga, as a Julian day (UT). Ujjain is 75.77° E. */
const KALI_EPOCH_JD = 588465.5 - 75.77 / 360;

const TURNS: Record<SsBody | "apogee" | "node", number> = {
  sun: 4_320_000,
  moon: 57_753_336,
  mars: 2_296_832,
  mercury: 17_937_060, // its shighra (fast point)
  jupiter: 364_220,
  venus: 7_022_376, // its shighra
  saturn: 146_568,
  apogee: 488_203,
  node: 232_238,
};

/** Apsis (mandocca) longitudes; they move less than a minute of arc in a thousand years. */
const APSIS: Record<Exclude<SsBody, "moon">, number> = {
  sun: 77 + 14 / 60,
  mars: 130 + 2 / 60,
  mercury: 220 + 26 / 60,
  jupiter: 171 + 16 / 60,
  venus: 79 + 49 / 60,
  saturn: 236 + 37 / 60,
};

/** Epicycles in degrees of a 360° circle: [at the end of an even quadrant, of an odd quadrant]. */
const MANDA: Record<SsBody, [number, number]> = {
  sun: [14, 13 + 40 / 60],
  moon: [32, 31 + 40 / 60],
  mars: [75, 72],
  mercury: [30, 28],
  jupiter: [33, 32],
  venus: [12, 11],
  saturn: [49, 48],
};
const SHIGHRA: Record<"mars" | "mercury" | "jupiter" | "venus" | "saturn", [number, number]> = {
  mars: [235, 232],
  mercury: [133, 132],
  jupiter: [72, 70],
  venus: [262, 260],
  saturn: [40, 39],
};

const DEG = Math.PI / 180;
const norm = (x: number) => ((x % 360) + 360) % 360;
const frac = (x: number) => x - Math.floor(x);

function meanAt(turns: number, days: number): number {
  // Split to keep precision: turns × days can pass 2^53 over long spans.
  const whole = Math.floor(days);
  const part = days - whole;
  const a = frac(((turns % MAHAYUGA_DAYS) * (whole % MAHAYUGA_DAYS)) / MAHAYUGA_DAYS);
  const b = (turns * part) / MAHAYUGA_DAYS;
  return norm(360 * frac(a + b));
}

const size = ([even, odd]: [number, number], kendra: number) => even + (odd - even) * Math.abs(Math.sin(kendra * DEG));

/** Manda equation: subtract from the planet. */
function mandaPhala(planet: number, apsis: number, epi: [number, number]): number {
  const k = norm(planet - apsis);
  return Math.asin((size(epi, k) / 360) * Math.sin(k * DEG)) / DEG;
}

/** Shighra equation: add to the planet. */
function shighraPhala(planet: number, fast: number, epi: [number, number]): number {
  const k = norm(fast - planet);
  const r = size(epi, k) / 360;
  return Math.atan2(r * Math.sin(k * DEG), 1 + r * Math.cos(k * DEG)) / DEG;
}

export function ssDaysFromKali(utc: Date): number {
  return utc.getTime() / 86_400_000 + 2440587.5 - KALI_EPOCH_JD;
}

/** Sidereal longitude of a planet by the Surya Siddhanta. */
export function ssLongitude(id: SsBody, utc: Date): number {
  const days = ssDaysFromKali(utc);
  const mean = (b: keyof typeof TURNS) => meanAt(TURNS[b], days);
  if (id === "sun") return norm(mean("sun") - mandaPhala(mean("sun"), APSIS.sun, MANDA.sun));
  if (id === "moon") {
    const apogee = norm(mean("apogee") + 90);
    return norm(mean("moon") - mandaPhala(mean("moon"), apogee, MANDA.moon));
  }
  const inner = id === "mercury" || id === "venus";
  const meanPlanet = inner ? mean("sun") : mean(id);
  const fast = inner ? mean(id) : mean("sun");
  const apsis = APSIS[id];
  const s = SHIGHRA[id];
  const m = MANDA[id];
  const p1 = meanPlanet + shighraPhala(meanPlanet, fast, s) / 2;
  const p2 = p1 - mandaPhala(p1, apsis, m) / 2;
  const p3 = meanPlanet - mandaPhala(p2, apsis, m);
  return norm(p3 + shighraPhala(p3, fast, s));
}

/** Mean Rahu by the Surya Siddhanta (the node moves backward from 180°). */
export function ssRahu(utc: Date): number {
  return norm(180 - meanAt(TURNS.node, ssDaysFromKali(utc)));
}
