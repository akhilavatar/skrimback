// -----------------------------------------------------------------------------
// Round 11 (ADM-I05): GET /admin/system — a read-only "System health" card
// for the in-app admin page.
//
// Only user ids listed in ADMIN_USER_IDS can read it; for everyone else (and
// when the list is empty, the default) it answers 404 as if it didn't exist.
// It reports only health facts: whether Postgres and Redis answer and how
// fast, how long this server has been up, its memory use and open sockets.
// No user data, keys, settings or secrets. It changes nothing.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { isDatabaseReachable } from "./db/pool.js";
import { isRedisReachable } from "./redis/client.js";

export interface SystemHealth {
  status: "ok" | "degraded";
  postgres: { ok: boolean; ms: number };
  redis: { ok: boolean; ms: number };
  uptimeSeconds: number;
  memoryMb: number;
  openSockets: number | null;
  checkedAt: string;
}

export function isAdminUser(userId: string | undefined, allow: readonly string[] = config.adminUserIds): boolean {
  return !!userId && allow.length > 0 && allow.includes(userId);
}

async function timed(check: () => Promise<boolean>): Promise<{ ok: boolean; ms: number }> {
  const start = Date.now();
  let ok = false;
  try { ok = await check(); } catch { ok = false; }
  return { ok, ms: Date.now() - start };
}

export async function readSystemHealth(openSockets: () => number | null = () => null): Promise<SystemHealth> {
  const [postgres, redis] = await Promise.all([timed(isDatabaseReachable), timed(isRedisReachable)]);
  return {
    status: postgres.ok && redis.ok ? "ok" : "degraded",
    postgres,
    redis,
    uptimeSeconds: Math.floor(process.uptime()),
    memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    openSockets: openSockets(),
    checkedAt: new Date().toISOString(),
  };
}

export function createAdminSystemRouter(openSockets: () => number | null = () => null): Router {
  const router = Router();
  router.get("/admin/system", requireJwtAuth, async (req: Request, res: Response) => {
    if (!isAdminUser(req.authUser?.userId)) return res.status(404).json({ success: false, error: "Not found." });
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, system: await readSystemHealth(openSockets) });
  });
  return router;
}
