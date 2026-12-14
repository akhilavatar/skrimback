// -----------------------------------------------------------------------------
// src/jobs/staleDevicesJob.ts
//
// Identity fix — Devices & Sessions used to pile up: every fresh browser
// (cleared site data, new phone, private window) registers a new device and
// nothing ever retired the old ones. A device now counts as "seen" each time
// the app opens (POST /devices/me/seen, keyRegistry.ts — and handleJoin when
// a join carries a deviceId), and this daily job retires (status
// 'deactivated') devices nobody has used for STALE_DEVICE_DAYS (default 60).
// A retired device that's used again is made active again by that same
// /devices/me/seen call; a device YOU revoked stays revoked.
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";
import { logError, logInfo } from "../logger.js";
import { deleteExpiredRevokedSessions } from "../auth/revocation.js";

export const STALE_DEVICE_DAYS = Math.max(Number(process.env.STALE_DEVICE_DAYS) || 60, 7);

export async function runStaleDevicesCheck(): Promise<number> {
  const r = await pool.query(
    `UPDATE devices SET status = 'deactivated'
     WHERE status = 'active' AND last_seen_at < now() - make_interval(days => $1)`,
    [STALE_DEVICE_DAYS],
  );
  const n = r.rowCount ?? 0;
  if (n) logInfo("Stale devices retired", { count: n, days: STALE_DEVICE_DAYS });
  const cleared = await deleteExpiredRevokedSessions();
  if (cleared) logInfo("Expired sign-out records deleted", { count: cleared });
  return n;
}

/** Bump a device's "last seen" when it connects — at most once every 5 minutes per device. */
export async function touchDevice(userId: string, deviceId: string): Promise<void> {
  await pool.query(
    `UPDATE devices SET last_seen_at = now()
     WHERE device_id = $1 AND user_id = $2 AND status = 'active' AND last_seen_at < now() - interval '5 minutes'`,
    [deviceId, userId],
  );
}

export function startStaleDevicesScheduler(): { stop: () => void } {
  const run = () => { runStaleDevicesCheck().catch((err: unknown) => logError("Stale devices job failed", { message: err instanceof Error ? err.message : String(err) })); };
  const first = setTimeout(run, 5 * 60_000);
  first.unref();
  const interval = setInterval(run, 24 * 3_600_000);
  interval.unref();
  return { stop: () => { clearTimeout(first); clearInterval(interval); } };
}
