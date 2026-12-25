// -----------------------------------------------------------------------------
// 3D round J4 — "the sky when you were born": where each planet stood in the
// sky over the birth place at the birth moment (height above the horizon and
// compass direction), for the app's 3D sky dome.
//
// The seven visible planets come straight from Astronomy Engine (of date,
// with refraction). Rahu, Ketu and the Lagna are points on the ecliptic: their
// sidereal longitude is turned back into a tropical one of date (adding the
// ayanamsha and nutation, the reverse of how charts are made), then into sky
// coordinates. The Lagna therefore sits on the eastern horizon (height ≈ 0).
// -----------------------------------------------------------------------------
import * as Astronomy from "astronomy-engine";
import { norm360, skyMoment, type GrahaId } from "./astro.js";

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

export interface SkyPlace { altitude: number; azimuth: number }
export interface BirthSky {
  grahas: Array<{ id: GrahaId } & SkyPlace>;
  lagna: SkyPlace | null;
}

/** Sky place of a point on the ecliptic (latitude 0) given its sidereal longitude. */
export function eclipticPointSky(utc: Date, observer: Astronomy.Observer, siderealLon: number): SkyPlace {
  const m = skyMoment(utc);
  const lam = norm360(siderealLon + m.ayanamsha + m.nutationLon) * DEG;
  const eps = m.trueObliquity * DEG;
  const ra = norm360(Math.atan2(Math.sin(lam) * Math.cos(eps), Math.cos(lam)) / DEG) / 15;
  const dec = Math.asin(Math.sin(lam) * Math.sin(eps)) / DEG;
  const h = Astronomy.Horizon(utc, observer, ra, dec, "normal");
  return { altitude: h.altitude, azimuth: h.azimuth };
}

export function birthSky(
  utc: Date,
  latitude: number,
  longitude: number,
  sidereal: { rahu: number; ketu: number; lagna: number | null },
): BirthSky {
  const observer = new Astronomy.Observer(latitude, longitude, 0);
  const round = (p: SkyPlace): SkyPlace => ({ altitude: Math.round(p.altitude * 100) / 100, azimuth: Math.round(p.azimuth * 100) / 100 });
  const grahas: BirthSky["grahas"] = [];
  for (const id of ["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn"] as const) {
    const eq = Astronomy.Equator(BODY[id], utc, observer, true, true);
    const h = Astronomy.Horizon(utc, observer, eq.ra, eq.dec, "normal");
    grahas.push({ id, ...round({ altitude: h.altitude, azimuth: h.azimuth }) });
  }
  grahas.push({ id: "rahu", ...round(eclipticPointSky(utc, observer, sidereal.rahu)) });
  grahas.push({ id: "ketu", ...round(eclipticPointSky(utc, observer, sidereal.ketu)) });
  return { grahas, lagna: sidereal.lagna === null ? null : round(eclipticPointSky(utc, observer, sidereal.lagna)) };
}
