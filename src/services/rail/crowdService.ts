// -----------------------------------------------------------------------------
// src/services/rail/crowdService.ts — Skrim Rail round 7: the crowd engine.
//
// Every uploaded place is checked against the train's route
// (src/data/rail/crowd.ts) and marked accepted or rejected in rail_points.
// Each rider's newest good place for a run is kept in Redis
// (rail:fix:<train>:<runDate>, one hash field per journey, 6 hours), and the
// combined result is kept too (rail:last:<train>:<runDate>, 12 hours) so the
// app can show "last known place" after riders stop.
// A rider whose places keep failing the checks (RAIL_REJECT_LIMIT in an hour)
// is left out for that hour: a guard against fake locations.
// PRIVACY: Redis holds km along the line and times only, never coordinates.
// -----------------------------------------------------------------------------
import { pool } from "../../db/pool.js";
import { redis } from "../../redis/client.js";
import { config } from "../../config.js";
import { checkFix, combine, type Combined, type GoodFix } from "../../data/rail/crowd.js";
import type { StoredPoint } from "./journeyService.js";
import type { TrainBundle } from "./liveService.js";

const FIX_TTL_S = 6 * 3600;
const LAST_TTL_S = 12 * 3600;
const REJECT_WINDOW_S = 3600;

const fixKey = (train: string, runDate: string) => `rail:fix:${train}:${runDate}`;
const lastKey = (train: string, runDate: string) => `rail:last:${train}:${runDate}`;
const rejectKey = (userId: string) => `rail:rej:${userId}`;

export interface ProcessResult {
  accepted: number;
  rejected: number;
  ignoredRider: boolean;
}

async function latestByRider(train: string, runDate: string): Promise<Map<string, GoodFix>> {
  const raw = await redis.hgetall(fixKey(train, runDate));
  const out = new Map<string, GoodFix>();
  for (const [journeyId, v] of Object.entries(raw ?? {})) {
    try {
      const f = JSON.parse(v) as GoodFix;
      if (Number.isFinite(f.km) && Number.isFinite(f.at)) out.set(journeyId, f);
    } catch {
      /* ignore a bad entry */
    }
  }
  return out;
}

/** Checks a batch of one rider's places, records the verdicts and updates the train's crowd place. */
export async function processFixes(b: TrainBundle, points: StoredPoint[], nowMs = Date.now()): Promise<ProcessResult> {
  if (points.length === 0) return { accepted: 0, rejected: 0, ignoredRider: false };
  const { journeyId, userId, trainNumber, runDate } = points[0];
  const rejectedSoFar = Number((await redis.get(rejectKey(userId))) ?? 0);
  const ignoredRider = rejectedSoFar >= config.rail.rejectLimit;

  const latest = await latestByRider(trainNumber, runDate);
  let prev: GoodFix | null = latest.get(journeyId) ?? null;
  const verdicts: Array<{ id: string; accepted: boolean; km: number | null; offM: number | null; reason: string | null }> = [];
  let accepted = 0;
  for (const p of [...points].sort((a, c) => a.at - c.at)) {
    if (ignoredRider) {
      verdicts.push({ id: p.id, accepted: false, km: null, offM: null, reason: "rider_paused" });
      continue;
    }
    const r = checkFix(b.line, b.cum, prev, p, config.rail.maxOffTrackM);
    if (r.ok) {
      prev = { km: r.km, at: p.at, speed: r.speed, kind: p.kind ?? "gps" };
      accepted++;
      verdicts.push({ id: p.id, accepted: true, km: r.km, offM: r.offM, reason: null });
    } else {
      verdicts.push({ id: p.id, accepted: false, km: r.km ?? null, offM: r.offM ?? null, reason: r.reason });
    }
  }
  const rejected = verdicts.filter((v) => !v.accepted && v.reason !== "rider_paused" && v.reason !== "duplicate").length;

  await pool.query(
    `UPDATE rail_points p SET accepted = v.accepted, km = v.km, off_m = v.off_m, reject_reason = v.reason
       FROM unnest($1::bigint[], $2::boolean[], $3::double precision[], $4::real[], $5::text[]) AS v(id, accepted, km, off_m, reason)
      WHERE p.id = v.id`,
    [verdicts.map((v) => v.id), verdicts.map((v) => v.accepted), verdicts.map((v) => v.km), verdicts.map((v) => v.offM), verdicts.map((v) => v.reason)],
  );

  if (rejected > 0) {
    const n = await redis.incrby(rejectKey(userId), rejected);
    if (n === rejected) await redis.expire(rejectKey(userId), REJECT_WINDOW_S);
  }
  if (prev && accepted > 0) {
    await redis.hset(fixKey(trainNumber, runDate), journeyId, JSON.stringify(prev));
    await redis.expire(fixKey(trainNumber, runDate), FIX_TTL_S);
    latest.set(journeyId, prev);
    const c = combine(latest, nowMs);
    if (c) await redis.set(lastKey(trainNumber, runDate), JSON.stringify(c), "EX", LAST_TTL_S);
  }
  return { accepted, rejected, ignoredRider };
}

/** Forget a journey's place (the rider stopped sharing or deleted their data). */
export async function dropRider(trainNumber: string, runDate: string, journeyId: string): Promise<void> {
  await redis.hdel(fixKey(trainNumber, runDate), journeyId);
}

/** The crowd place now: fresh riders combined, else the last combined place (for "last known"). */
export async function crowdPlace(trainNumber: string, runDate: string, nowMs = Date.now()): Promise<{ fresh: Combined | null; last: Combined | null }> {
  const fresh = combine(await latestByRider(trainNumber, runDate), nowMs);
  if (fresh) return { fresh, last: fresh };
  const raw = await redis.get(lastKey(trainNumber, runDate));
  let last: Combined | null = null;
  if (raw) {
    try {
      last = JSON.parse(raw) as Combined;
    } catch {
      last = null;
    }
  }
  return { fresh: null, last };
}
