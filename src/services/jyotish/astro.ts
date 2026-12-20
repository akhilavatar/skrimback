// -----------------------------------------------------------------------------
// Jyotish Mitra round 1 — astronomy layer.
//
// Uses Astronomy Engine (npm "astronomy-engine", MIT licence, so Skrim's own
// code can stay closed). Astronomy Engine gives apparent geocentric positions
// on the TRUE ecliptic and equinox of date, accurate to about 1 arcminute.
// Here they are turned into sidereal (Lahiri) longitudes:
//
//   sidereal = trueEquinoxLongitude − nutationInLongitude − meanAyanamsha
//
// Rahu (the Moon's ascending node) is not a body in Astronomy Engine, so it
// is worked out from Meeus, "Astronomical Algorithms" (2nd ed.), chapter 47:
// the mean node (47.7) and, for the "true" option, the five largest
// periodic terms Meeus gives for the true node. Ketu is always opposite Rahu.
//
// The Lagna (ascendant) comes from local apparent sidereal time, the
// observer's latitude and the true obliquity of the ecliptic.
// -----------------------------------------------------------------------------
import * as Astronomy from "astronomy-engine";
import { jyotishRules } from "./ruleSettings.js";
import { ssLongitude, ssRahu } from "./suryaSiddhanta.js";
import { lahiriAyanamshaDeg } from "./ayanamsha.js";

export type GrahaId = "sun" | "moon" | "mars" | "mercury" | "jupiter" | "venus" | "saturn" | "rahu" | "ketu";
export type NodeType = "mean" | "true";

export const GRAHA_ORDER: GrahaId[] = ["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn", "rahu", "ketu"];

const BODY: Record<Exclude<GrahaId, "rahu" | "ketu">, Astronomy.Body> = {
  sun: Astronomy.Body.Sun,
  moon: Astronomy.Body.Moon,
  mars: Astronomy.Body.Mars,
  mercury: Astronomy.Body.Mercury,
  jupiter: Astronomy.Body.Jupiter,
  venus: Astronomy.Body.Venus,
  saturn: Astronomy.Body.Saturn,
};

const DEG = Math.PI / 180;
/** Days from J2000 (noon) to Julian day: jd = days + 2451545. */
const J2000_JD = 2451545.0;

export const norm360 = (deg: number): number => ((deg % 360) + 360) % 360;
/** Signed smallest difference a − b, in (−180, 180]. */
export const angleDiff = (a: number, b: number): number => {
  const d = norm360(a - b);
  return d > 180 ? d - 360 : d;
};

export interface SkyMoment {
  time: Astronomy.AstroTime;
  /** Julian day, Universal Time. */
  jdUt: number;
  /** Mean Lahiri ayanamsha, degrees. */
  ayanamsha: number;
  /** Nutation in longitude, degrees. */
  nutationLon: number;
  /** True obliquity of the ecliptic, degrees. */
  trueObliquity: number;
}

export function skyMoment(utc: Date): SkyMoment {
  const time = Astronomy.MakeTime(utc);
  const tilt = Astronomy.e_tilt(time);
  const jdUt = time.ut + J2000_JD;
  return {
    time,
    jdUt,
    ayanamsha: lahiriAyanamshaDeg(jdUt),
    nutationLon: tilt.dpsi / 3600, // dpsi is in arcseconds
    trueObliquity: tilt.tobl,
  };
}

/** Round 29: geocentric ecliptic latitude of a planet (degrees, north positive), for planetary war. */
export function eclipticLatitude(id: Exclude<GrahaId, "rahu" | "ketu">, utc: Date): number {
  const time = Astronomy.MakeTime(utc);
  return Astronomy.Ecliptic(Astronomy.GeoVector(BODY[id], time, true)).elat;
}

/** Tropical apparent longitude on the true ecliptic of date, degrees. */
function tropicalTrueLongitude(body: Astronomy.Body, time: Astronomy.AstroTime): number {
  const vec = Astronomy.GeoVector(body, time, true);
  return norm360(Astronomy.Ecliptic(vec).elon);
}

/** Sidereal (Lahiri) longitude of one of the seven visible grahas. */
export function siderealBodyLongitude(id: Exclude<GrahaId, "rahu" | "ketu">, utc: Date): number {
  // Round 29: the traditional Surya Siddhanta model when the setting asks for it.
  if (jyotishRules().planetModel === "surya_siddhanta") return ssLongitude(id, utc);
  const m = skyMoment(utc);
  return norm360(tropicalTrueLongitude(BODY[id], m.time) - m.nutationLon - m.ayanamsha);
}

/**
 * Moon's ascending node (Rahu), tropical, mean equinox of date (Meeus 47.7),
 * with the five largest true-node terms when `type` is "true".
 */
export function rahuTropicalMeanEquinox(time: Astronomy.AstroTime, type: NodeType): number {
  const T = time.tt / 36525; // Julian centuries of TT from J2000
  const T2 = T * T;
  const T3 = T2 * T;
  const T4 = T3 * T;
  let omega = 125.0445479 - 1934.1362891 * T + 0.0020754 * T2 + T3 / 467441 - T4 / 60616000;
  if (type === "true") {
    // Meeus 47.2–47.5: mean elongation D, Sun's anomaly M, Moon's anomaly M′,
    // argument of latitude F.
    const D = 297.8501921 + 445267.1114034 * T - 0.0018819 * T2 + T3 / 545868 - T4 / 113065000;
    const M = 357.5291092 + 35999.0502909 * T - 0.0001536 * T2 + T3 / 24490000;
    const Mp = 134.9633964 + 477198.8675055 * T + 0.0087414 * T2 + T3 / 69699 - T4 / 14712000;
    const F = 93.272095 + 483202.0175233 * T - 0.0036539 * T2 - T3 / 3526000 + T4 / 863310000;
    omega +=
      -1.4979 * Math.sin(2 * (D - F) * DEG) -
      0.15 * Math.sin(M * DEG) -
      0.1226 * Math.sin(2 * D * DEG) +
      0.1176 * Math.sin(2 * F * DEG) -
      0.0801 * Math.sin(2 * (Mp - F) * DEG);
  }
  return norm360(omega);
}

export interface GrahaPosition {
  id: GrahaId;
  /** Sidereal longitude, degrees [0, 360). */
  longitude: number;
  /** Daily motion in degrees per day (negative = retrograde). */
  speed: number;
}

const SPEED_STEP_DAYS = 0.5;

function addDays(utc: Date, days: number): Date {
  return new Date(utc.getTime() + days * 86_400_000);
}

/** All nine grahas, sidereal (Lahiri), with daily speed. */
export function grahaPositions(utc: Date, nodeType: NodeType): GrahaPosition[] {
  const before = addDays(utc, -SPEED_STEP_DAYS);
  const after = addDays(utc, SPEED_STEP_DAYS);
  const out: GrahaPosition[] = [];
  for (const id of ["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn"] as const) {
    const lon = siderealBodyLongitude(id, utc);
    const speed = angleDiff(siderealBodyLongitude(id, after), siderealBodyLongitude(id, before)) / (2 * SPEED_STEP_DAYS);
    out.push({ id, longitude: lon, speed });
  }
  const ss = jyotishRules().planetModel === "surya_siddhanta";
  const rahuAt = (d: Date): number => {
    if (ss) return ssRahu(d);
    const m = skyMoment(d);
    return norm360(rahuTropicalMeanEquinox(m.time, nodeType) - m.ayanamsha);
  };
  const rahu = rahuAt(utc);
  const rahuSpeed = angleDiff(rahuAt(after), rahuAt(before)) / (2 * SPEED_STEP_DAYS);
  out.push({ id: "rahu", longitude: rahu, speed: rahuSpeed });
  out.push({ id: "ketu", longitude: norm360(rahu + 180), speed: rahuSpeed });
  return out;
}

/**
 * Ascendant (tropical) from the right ascension of the meridian (RAMC),
 * latitude and obliquity, all in degrees. Standard formula:
 *   asc = atan2(cos RAMC, −(sin RAMC · cos ε + tan φ · sin ε))
 * Checks: RAMC 0° at the equator gives 90° (Cancer rising when Aries is on
 * the meridian); RAMC 90° gives 180°.
 */
export function ascendantFromRamc(ramcDeg: number, latitudeDeg: number, obliquityDeg: number): number {
  const ramc = ramcDeg * DEG;
  const eps = obliquityDeg * DEG;
  const phi = latitudeDeg * DEG;
  const asc = Math.atan2(Math.cos(ramc), -(Math.sin(ramc) * Math.cos(eps) + Math.tan(phi) * Math.sin(eps)));
  return norm360(asc / DEG);
}

/** Sidereal (Lahiri) Lagna for a moment and place (east longitude positive). */
export function siderealAscendant(utc: Date, latitude: number, longitude: number): number {
  const m = skyMoment(utc);
  const gastHours = Astronomy.SiderealTime(m.time); // apparent sidereal time at Greenwich
  const ramc = norm360(gastHours * 15 + longitude);
  const tropical = ascendantFromRamc(ramc, latitude, m.trueObliquity);
  // The ascendant is on the true equinox of date (GAST includes nutation).
  return norm360(tropical - m.nutationLon - m.ayanamsha);
}

// ---------------------------------------------------------------- round 4

/** Sidereal (Lahiri) Midheaven (10th-house point) for a moment and place. */
export function siderealMidheaven(utc: Date, longitude: number): number {
  const m = skyMoment(utc);
  const ramc = norm360(Astronomy.SiderealTime(m.time) * 15 + longitude) * DEG;
  const eps = m.trueObliquity * DEG;
  const mc = norm360(Math.atan2(Math.sin(ramc), Math.cos(ramc) * Math.cos(eps)) / DEG);
  return norm360(mc - m.nutationLon - m.ayanamsha);
}

/** Declination (degrees, north positive) of one of the seven visible grahas, of date. */
export function declination(id: Exclude<GrahaId, "rahu" | "ketu">, utc: Date): number {
  const observer = new Astronomy.Observer(0, 0, 0);
  return Astronomy.Equator(BODY[id], utc, observer, true, true).dec;
}

/**
 * Round 28: sunrise or sunset of the Sun by the JYOTISH_RULE_SUNRISE setting.
 * "visible": the upper edge with normal refraction (Astronomy Engine's
 * rise/set); "centre": the Sun's centre at 0° altitude with no refraction.
 */
export function sunRiseSet(
  observer: Astronomy.Observer,
  direction: 1 | -1,
  from: Astronomy.FlexibleDateTime,
  limitDays: number,
  mode: "visible" | "centre" = jyotishRules().sunrise,
): Astronomy.AstroTime | null {
  return mode === "centre"
    ? Astronomy.SearchAltitude(Astronomy.Body.Sun, observer, direction, from, limitDays, 0)
    : Astronomy.SearchRiseSet(Astronomy.Body.Sun, observer, direction, from, limitDays);
}

export interface SunDay {
  /** Sunrise that starts the Vedic day containing `utc` (null near the poles). */
  sunrise: Date | null;
  sunset: Date | null;
  nextSunrise: Date | null;
  /** Is `utc` between sunrise and sunset? */
  isDay: boolean;
}

/**
 * The Vedic day (sunrise to next sunrise) around a moment and place.
 * Sunrise and sunset use the Sun's upper edge with normal refraction, the
 * same as the published Panchangs that use the "visible sunrise".
 */
export function sunDay(utc: Date, latitude: number, longitude: number): SunDay {
  const observer = new Astronomy.Observer(latitude, longitude, 0);
  const mode = jyotishRules().sunrise;
  // The sunrise before `utc`: look from 1.2 days earlier and keep the last one before it.
  let sunrise: Date | null = null;
  let t = Astronomy.MakeTime(new Date(utc.getTime() - 1.2 * 86_400_000));
  for (let i = 0; i < 3; i++) {
    const r = sunRiseSet(observer, +1, t, 1.5, mode);
    if (!r || r.date.getTime() > utc.getTime()) break;
    sunrise = r.date;
    t = r.AddDays(0.01);
  }
  if (!sunrise) {
    const alt = Astronomy.Horizon(utc, observer, ...raDec(utc, observer), "normal").altitude;
    return { sunrise: null, sunset: null, nextSunrise: null, isDay: alt > 0 };
  }
  const set = sunRiseSet(observer, -1, Astronomy.MakeTime(sunrise), 1.5, mode);
  const next = sunRiseSet(observer, +1, Astronomy.MakeTime(new Date(sunrise.getTime() + 60_000)), 1.5, mode);
  const sunset = set ? set.date : null;
  return { sunrise, sunset, nextSunrise: next ? next.date : null, isDay: !!sunset && utc.getTime() < sunset.getTime() };
}

function raDec(utc: Date, observer: Astronomy.Observer): [number, number] {
  const eq = Astronomy.Equator(Astronomy.Body.Sun, utc, observer, true, true);
  return [eq.ra, eq.dec];
}
