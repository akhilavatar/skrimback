/**
 * Skrim Rail round 7 — turning riders' places into the train's place (server only).
 *
 * Each place is snapped onto the train's route line and checked:
 *  - too rough (accuracy worse than 500 m for GPS),
 *  - off the tracks (farther from the line than 1.5 km, or 1.5× its accuracy),
 *  - backwards (more than 2 km behind the rider's last good place),
 *  - too fast (over 180 km/h since the rider's last good place).
 * Good places from different riders are combined: each rider's newest place
 * from the last 3 minutes, moved on by its speed for up to 90 seconds, then
 * the middle value (median), dropping riders more than 3 km from it when
 * there are three or more. Delay comes from comparing that place and time
 * with the timetable.
 */
import { projectOnLine, type LonLat } from './geo.js';
import { scheduledAtKm, type EstStop } from './estimate.js';
import { istMidnightMs } from './time.js';

export const MAX_GPS_ACCURACY_M = 500;
export const MAX_OFF_TRACK_M = 1500;
export const MAX_BACKWARDS_KM = 2;
export const MAX_SPEED_KMH = 180;
export const FRESH_MS = 3 * 60_000;
export const EXTRAPOLATE_MS = 90_000;
export const OUTLIER_KM = 3;

export interface FixIn {
  lat: number;
  lon: number;
  accuracy?: number | null;
  speed?: number | null;
  at: number;
  kind?: 'gps' | 'cell';
}

export interface GoodFix {
  km: number;
  at: number;
  /** metres a second along the line, from the phone or worked out from the last fix */
  speed: number | null;
  kind: 'gps' | 'cell';
}

export type RejectReason = 'too_rough' | 'off_track' | 'backwards' | 'too_fast' | 'no_route' | 'duplicate';

export type CheckResult = { ok: true; km: number; offM: number; speed: number | null } | { ok: false; reason: RejectReason; km?: number; offM?: number };

export function checkFix(line: LonLat[] | null, cum: number[] | null, prev: GoodFix | null, f: FixIn, maxOffTrackM = MAX_OFF_TRACK_M): CheckResult {
  if (!line || !cum || line.length < 2) return { ok: false, reason: 'no_route' };
  const kind = f.kind ?? 'gps';
  const acc = f.accuracy ?? null;
  if (kind === 'gps' && acc !== null && acc > MAX_GPS_ACCURACY_M) return { ok: false, reason: 'too_rough' };
  const pr = projectOnLine(line, cum, [f.lon, f.lat], prev ? prev.km : undefined, prev ? 60 : 30);
  const p = pr ?? projectOnLine(line, cum, [f.lon, f.lat]);
  if (!p) return { ok: false, reason: 'no_route' };
  const allowed = Math.max(maxOffTrackM, (acc ?? 0) * 1.5);
  if (p.offM > allowed) return { ok: false, reason: 'off_track', km: p.km, offM: p.offM };
  let speed = f.speed ?? null;
  if (prev) {
    const dt = (f.at - prev.at) / 1000;
    if (dt <= 0) return { ok: false, reason: 'duplicate', km: p.km, offM: p.offM };
    const dkm = p.km - prev.km;
    // a tower place can sit a little behind the train: allow up to its accuracy (round 14)
    const backKm = kind === 'cell' ? Math.max(MAX_BACKWARDS_KM, (acc ?? 0) / 1000) : MAX_BACKWARDS_KM;
    if (dkm < -backKm) return { ok: false, reason: 'backwards', km: p.km, offM: p.offM };
    const kmh = (Math.abs(dkm) / dt) * 3600;
    // phone towers jump about; only GPS is held to the speed limit
    if (kind === 'gps' && kmh > MAX_SPEED_KMH && Math.abs(dkm) > 1) return { ok: false, reason: 'too_fast', km: p.km, offM: p.offM };
    if (speed === null && dt <= 300) speed = Math.max(0, (dkm * 1000) / dt);
  }
  return { ok: true, km: p.km, offM: p.offM, speed };
}

export interface Combined {
  km: number;
  /** newest place time used */
  at: number;
  riders: number;
  speedKmh: number | null;
  /** true when only phone-tower places were available */
  cellOnly: boolean;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Combine each rider's newest good place into one place for the train. */
export function combine(latestByRider: Map<string, GoodFix>, nowMs: number): Combined | null {
  const fresh = [...latestByRider.values()].filter((f) => nowMs - f.at <= FRESH_MS);
  if (fresh.length === 0) return null;
  const gps = fresh.filter((f) => f.kind === 'gps');
  const use = gps.length ? gps : fresh;
  const moved = use.map((f) => {
    const dt = Math.min(EXTRAPOLATE_MS, Math.max(0, nowMs - f.at));
    const v = f.speed !== null && f.speed > 1 ? f.speed : 0;
    return { km: f.km + (v * dt) / 1_000_000, f };
  });
  let mid = median(moved.map((m) => m.km));
  let kept = moved;
  if (moved.length >= 3) {
    kept = moved.filter((m) => Math.abs(m.km - mid) <= OUTLIER_KM);
    if (kept.length) mid = median(kept.map((m) => m.km));
    else kept = moved;
  }
  const speeds = kept.map((m) => m.f.speed).filter((v): v is number => v !== null);
  return {
    km: mid,
    at: Math.max(...kept.map((m) => m.f.at)),
    riders: kept.length,
    speedKmh: speeds.length ? Math.round(median(speeds) * 3.6) : null,
    cellOnly: gps.length === 0,
  };
}

/** Minutes late (negative = early) at km `km` at time `atMs`, for a run date. Null if the timetable can't say. */
export function delayAt(stops: EstStop[], stopKm: Array<number | null>, runDate: string, km: number, atMs: number): number | null {
  const s = scheduledAtKm(stops, stopKm, km);
  if (!s) return null;
  const actual = (atMs - istMidnightMs(runDate)) / 60_000;
  if (actual > s.to) return Math.round(actual - s.to);
  if (actual < s.from) return Math.round(actual - s.from);
  return 0;
}

/** Which stops a km is between (or at, within 400 m). */
export function stopsAroundKm(stopKm: Array<number | null>, km: number, radiusKm = 0.4): { lastIdx: number; nextIdx: number | null; atStation: boolean } {
  let lastIdx = 0;
  for (let i = 0; i < stopKm.length; i++) {
    const k = stopKm[i];
    if (k === null) continue;
    if (Math.abs(k - km) <= radiusKm) return { lastIdx: i, nextIdx: i + 1 < stopKm.length ? i + 1 : null, atStation: true };
    if (k < km) lastIdx = i;
  }
  return { lastIdx, nextIdx: lastIdx + 1 < stopKm.length ? lastIdx + 1 : null, atStation: false };
}
