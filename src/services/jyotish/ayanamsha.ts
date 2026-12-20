// -----------------------------------------------------------------------------
// Jyotish Mitra round 1 — Lahiri (Chitra Paksha) ayanamsha.
//
// The ayanamsha is the gap between the tropical zodiac (measured from the
// moving March equinox) and the sidereal zodiac Vedic astrology uses. It grows
// by the general precession in longitude, about 50.3 arcseconds a year.
//
// We use the MEAN ayanamsha (no nutation), and subtract it from MEAN-equinox
// longitudes. That is the same convention the Swiss Ephemeris uses for its
// sidereal positions, so results line up with the usual Indian software.
//
// Calibration: the value at 2000-01-01 0h UT is the Swiss Ephemeris 2.10
// Lahiri mean ayanamsha (23.857073231355°). From there the IAU 1976 general
// precession in longitude is added. Checked against Swiss Ephemeris mean
// values for 1800, 1900, 1950, 2025, 2100 and 2200: every one within 1
// arcsecond (see test/part101-jyotish-r1-engine.test.ts).
// -----------------------------------------------------------------------------

/** Julian day (UT) of 2000-01-01 00:00 UT, the calibration epoch. */
const EPOCH_JD_UT = 2451544.5;
/** Lahiri mean ayanamsha at EPOCH_JD_UT, in degrees. */
const LAHIRI_AT_EPOCH_DEG = 23.857073231355002;

/**
 * Mean Lahiri ayanamsha in degrees for a Julian day in Universal Time.
 * The UT/TT difference (about a minute) changes the result by well under an
 * arcsecond, so UT is fine here.
 */
export function lahiriAyanamshaDeg(jdUt: number): number {
  const t = (jdUt - EPOCH_JD_UT) / 36525; // Julian centuries
  // IAU 1976 general precession in longitude, arcseconds.
  const precessionArcsec = 5029.0966 * t + 1.11113 * t * t - 0.000006 * t * t * t;
  return LAHIRI_AT_EPOCH_DEG + precessionArcsec / 3600;
}

// Round 26: Krishnamurti (KP) ayanamsha, for the KP chart only. KP's own value
// is 22°21′50″ at the start of 1900 (J1900.0), moved on by the same general
// precession as above. That gives about 23°40′ for 1994, as in the KP
// Readers, and runs about 6 minutes below Lahiri.
const J1900_JD = 2415020.0;
const KP_AT_J1900_DEG = 22 + 21 / 60 + 50 / 3600;

function precessionArcsecFromJ2000(jdUt: number): number {
  const t = (jdUt - EPOCH_JD_UT) / 36525;
  return 5029.0966 * t + 1.11113 * t * t - 0.000006 * t * t * t;
}

/** Krishnamurti (KP) ayanamsha in degrees for a Julian day in Universal Time. */
export function krishnamurtiAyanamshaDeg(jdUt: number): number {
  return KP_AT_J1900_DEG + (precessionArcsecFromJ2000(jdUt) - precessionArcsecFromJ2000(J1900_JD)) / 3600;
}
