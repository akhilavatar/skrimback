// -----------------------------------------------------------------------------
// Jyotish Mitra round 1 — turning a birth's local clock time into UTC.
//
// Normal case: the IANA time-zone database built into Node (Intl), which
// already knows daylight saving abroad and India's wartime clocks
// (Asia/Kolkata was UTC+6:30 from Oct 1941 to May 1942 and Sep 1942 to
// Oct 1945).
//
// What the database does NOT know: before Indian Standard Time was used
// everywhere, Bombay kept "Bombay Time" (UTC+4:51) until 1955 and Calcutta kept
// "Calcutta Time" (UTC+5:53:20) until 1948. A birth in those cities before
// then, read with IST, comes out 39 minutes (Bombay) or 23 minutes (Calcutta)
// wrong, which can change the Lagna. So births near those two cities get the
// old local clock, and every birth in India before 1956 carries a note asking
// the family to check which clock was used. The caller can always override
// with an explicit UTC offset.
//
// Sources: Wikipedia "Bombay Time" and "Calcutta Time"; tzdb Asia/Kolkata.
// The astrologer should confirm these rules (open item for round 1).
// -----------------------------------------------------------------------------

export type TimeNote =
  | "bombay_time"        // Bombay Time (UTC+4:51) applied
  | "calcutta_time"      // Calcutta Time (UTC+5:53:20) applied
  | "check_old_clock"    // India before 1956: ask which clock was used
  | "war_time"           // 1941–1945 wartime clock (UTC+6:30) applied
  | "offset_given"       // caller gave the offset directly
  | "clock_skipped"      // this clock time didn't exist (clocks went forward); shifted
  | "clock_repeated";    // this clock time happened twice (clocks went back); first one used

export interface BirthInstant {
  utc: Date;
  /** Offset used, in seconds east of UTC. */
  offsetSeconds: number;
  notes: TimeNote[];
}

export interface LocalBirth {
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM or HH:MM:SS, 24-hour */
  time: string;
  latitude: number;
  longitude: number;
  /** IANA zone, e.g. "Asia/Kolkata". */
  timeZone?: string;
  /** Explicit offset in minutes east of UTC; wins over timeZone. */
  utcOffsetMinutes?: number;
}

const BOMBAY = { lat: 19.076, lon: 72.8777 };
const CALCUTTA = { lat: 22.5726, lon: 88.3639 };
const OLD_CLOCK_RADIUS_KM = 60;
const BOMBAY_OFFSET_S = 4 * 3600 + 51 * 60;
const CALCUTTA_OFFSET_S = 5 * 3600 + 53 * 60 + 20;

export function isValidTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function kmBetween(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const r = Math.PI / 180;
  const dLat = (bLat - aLat) * r;
  const dLon = (bLon - aLon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const inIndia = (lat: number, lon: number) => lat >= 6 && lat <= 37.6 && lon >= 68 && lon <= 97.5;

/** Parses "YYYY-MM-DD" + "HH:MM[:SS]" as if it were UTC; returns ms or null. */
export function wallClockMs(date: string, time: string): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(time);
  if (!d || !t) return null;
  const [y, mo, da] = [Number(d[1]), Number(d[2]), Number(d[3])];
  const [h, mi, s] = [Number(t[1]), Number(t[2]), Number(t[3] ?? 0)];
  if (mo < 1 || mo > 12 || da < 1 || da > 31 || h > 23 || mi > 59 || s > 59) return null;
  const ms = Date.UTC(y, mo - 1, da, h, mi, s);
  const check = new Date(ms);
  // Date.UTC treats years 0–99 as 1900–1999; we never accept those here.
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== da) return null;
  return ms;
}

/** Offset (seconds east of UTC) of `zone` at the instant `utcMs`. */
export function zoneOffsetSeconds(zone: string, utcMs: number): number {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts: Record<string, string> = {};
  for (const p of fmt.formatToParts(new Date(utcMs))) parts[p.type] = p.value;
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 1000);
}

const DAY_MS = 86_400_000;

/**
 * Local wall time in `zone` → UTC, handling clock changes. Tries every offset
 * the zone used within a day either side; a wall time can match one instant
 * (normal), two (clocks went back: the earlier one is used) or none (clocks
 * went forward: the offset from before the jump is used).
 */
function zoneLocalToUtc(zone: string, wallMs: number): { utcMs: number; offsetSeconds: number; note?: TimeNote } {
  const before = zoneOffsetSeconds(zone, wallMs - DAY_MS);
  const candidates = Array.from(new Set([before, zoneOffsetSeconds(zone, wallMs), zoneOffsetSeconds(zone, wallMs + DAY_MS)]));
  const valid = candidates
    .map((o) => ({ o, u: wallMs - o * 1000 }))
    .filter(({ o, u }) => zoneOffsetSeconds(zone, u) === o)
    .sort((a, b) => a.u - b.u);
  if (valid.length === 0) return { utcMs: wallMs - before * 1000, offsetSeconds: before, note: "clock_skipped" };
  const pick = valid[0];
  return { utcMs: pick.u, offsetSeconds: pick.o, note: valid.length > 1 ? "clock_repeated" : undefined };
}

const WAR_START_MS = Date.UTC(1941, 9, 1);
const WAR_END_MS = Date.UTC(1945, 9, 15);

/**
 * Local birth → UTC instant. Returns null when the date/time or zone is
 * invalid (the route reports a 400 for that).
 */
export function birthToUtc(input: LocalBirth): BirthInstant | null {
  const wallMs = wallClockMs(input.date, input.time);
  if (wallMs === null) return null;

  if (typeof input.utcOffsetMinutes === "number") {
    const offsetSeconds = Math.round(input.utcOffsetMinutes * 60);
    return { utc: new Date(wallMs - offsetSeconds * 1000), offsetSeconds, notes: ["offset_given"] };
  }
  const zone = input.timeZone;
  if (!zone || !isValidTimeZone(zone)) return null;

  const notes: TimeNote[] = [];
  const year = new Date(wallMs).getUTCFullYear();
  const india = inIndia(input.latitude, input.longitude);
  const inWar = wallMs >= WAR_START_MS && wallMs < WAR_END_MS;

  if (india && year < 1956) {
    notes.push("check_old_clock");
    const nearBombay = kmBetween(input.latitude, input.longitude, BOMBAY.lat, BOMBAY.lon) <= OLD_CLOCK_RADIUS_KM;
    const nearCalcutta = kmBetween(input.latitude, input.longitude, CALCUTTA.lat, CALCUTTA.lon) <= OLD_CLOCK_RADIUS_KM;
    // Year boundaries are only known to the year, so the change-over year
    // itself stays on the database clock and keeps the "check" note.
    if (!inWar && nearBombay && year < 1955) {
      return { utc: new Date(wallMs - BOMBAY_OFFSET_S * 1000), offsetSeconds: BOMBAY_OFFSET_S, notes: [...notes, "bombay_time"] };
    }
    if (!inWar && nearCalcutta && year < 1948) {
      return { utc: new Date(wallMs - CALCUTTA_OFFSET_S * 1000), offsetSeconds: CALCUTTA_OFFSET_S, notes: [...notes, "calcutta_time"] };
    }
    if (inWar && zone === "Asia/Kolkata") notes.push("war_time");
  }

  const r = zoneLocalToUtc(zone, wallMs);
  if (r.note) notes.push(r.note);
  return { utc: new Date(r.utcMs), offsetSeconds: r.offsetSeconds, notes };
}
