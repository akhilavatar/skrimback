/**
 * Online status over HTTP (the live-call WebSocket already sets presence on
 * connect; most of the app isn't on that socket, so the app checks in here).
 *
 *   POST /presence/heartbeat   {active: boolean}
 *        active=true  → "online" for about a minute (the app checks in
 *                       every ~30s while you're using it)
 *        active=false → offline now (app hidden / closed)
 *   GET  /presence?userIds=a,b,c  (up to 50)
 *        → {statuses: {id: {status, lastActiveAt}}}
 *        status is "online" | "away" | "busy" | "in_call" | "offline"
 *   PUT  /presence/settings    {showActivityStatus: boolean}
 *
 * Privacy: someone who turned off "show activity status" reads as "offline";
 * if YOU turned yours off, everyone reads as "offline" to you; people who
 * block each other always read as "offline" (round 8, SET-I09). "Last active" is remembered
 * for 30 days.
 */
import { logAudit } from "./logger.js";
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { pool } from "./db/pool.js";
import { redis } from "./redis/client.js";
import { setPresence, clearPresence, getPresence } from "./redis/presence.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";

const router = Router();
const limiter = new TokenBucketRateLimiter("http-presence");
// ~2 check-ins a minute is normal; allow bursts (tab switches) without abuse.
const LIMIT = { max: 30, windowMs: 60_000 };
const LAST_ACTIVE_TTL_S = 30 * 24 * 3600;
const lastActiveKey = (id: string) => `presence:last-active:${id}`;

async function visibilityOf(ids: string[]): Promise<Map<string, boolean>> {
  if (ids.length === 0) return new Map();
  // SET-B13: one online-status setting. Hidden if either old column is off.
  const r = await pool.query<{ user_id: string; show_activity_status: boolean }>(
    `SELECT user_id, (show_activity_status AND show_online_status) AS show_activity_status FROM users WHERE user_id = ANY($1)`,
    [ids],
  );
  // No profile row yet = default (visible).
  const m = new Map<string, boolean>(ids.map((id) => [id, true]));
  for (const row of r.rows) m.set(row.user_id, row.show_activity_status);
  return m;
}

router.post("/presence/heartbeat", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const body = z.object({ active: z.boolean() }).safeParse(req.body ?? {});
  if (!body.success) { sendValidationError(res, "active must be true or false"); return; }
  const me = req.authUser!.userId;
  (async () => {
    if (!(await limiter.consume(me, LIMIT))) { res.status(429).json({ success: false, error: "Too many check-ins." }); return; }
    if (body.data.active) {
      const current = await getPresence(me);
      // Don't overwrite a live call / an explicit busy-away with plain "online".
      if (!["in_call", "busy", "away"].includes(current.status)) await setPresence(me, "online");
    } else {
      await clearPresence(me);
    }
    await redis.set(lastActiveKey(me), new Date().toISOString(), "EX", LAST_ACTIVE_TTL_S);
    res.status(200).json({ success: true });
  })().catch(next);
});

router.get("/presence", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const raw = typeof req.query.userIds === "string" ? req.query.userIds : "";
  const ids = Array.from(new Set(raw.split(",").map((s) => s.trim()).filter(Boolean))).slice(0, 50);
  const me = req.authUser!.userId;
  (async () => {
    if (!(await limiter.consume(`${me}:read`, { max: 120, windowMs: 60_000 }))) { res.status(429).json({ success: false, error: "Too many requests." }); return; }
    const visible = await visibilityOf([me, ...ids]);
    const iCanSee = visible.get(me) !== false;
    const blocked = ids.length
      ? new Set((await pool.query<{ other: string }>(
          `SELECT CASE WHEN blocker_id = $1 THEN blocked_id ELSE blocker_id END AS other
             FROM blocked_users WHERE (blocker_id = $1 AND blocked_id = ANY($2)) OR (blocked_id = $1 AND blocker_id = ANY($2))`,
          [me, ids],
        )).rows.map((r) => r.other))
      : new Set<string>();
    const statuses: Record<string, { status: string; lastActiveAt: string | null }> = {};
    await Promise.all(ids.map(async (id) => {
      if (id !== me && (!iCanSee || visible.get(id) === false || blocked.has(id))) {
        // Improvements round 8 (SET-I09): someone who hides their status (or
        // a blocked person) reads as plain "offline", the same as anyone who
        // isn't here, so hiding it isn't itself a visible signal.
        statuses[id] = { status: "offline", lastActiveAt: null };
        return;
      }
      const [p, last] = await Promise.all([getPresence(id), redis.get(lastActiveKey(id))]);
      statuses[id] = { status: p.status, lastActiveAt: last };
    }));
    res.status(200).json({ success: true, statuses });
  })().catch(next);
});

router.put("/presence/settings", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const body = z.object({ showActivityStatus: z.boolean() }).safeParse(req.body ?? {});
  if (!body.success) { sendValidationError(res, "showActivityStatus must be true or false"); return; }
  const me = req.authUser!.userId;
  (async () => {
    // SET-B13: both old columns move together so every screen agrees.
    const r = await pool.query(
      `UPDATE users SET show_activity_status = $2, show_online_status = $2, updated_at = now() WHERE user_id = $1 RETURNING show_activity_status`,
      [me, body.data.showActivityStatus],
    );
    if (!r.rows[0]) { res.status(409).json({ success: false, error: "Set up your profile first." }); return; }
    if (!body.data.showActivityStatus) await clearPresence(me);
    logAudit("presence_settings_changed", { actorUserId: me, showActivityStatus: body.data.showActivityStatus }, true);
    res.status(200).json({ success: true, showActivityStatus: r.rows[0].show_activity_status });
  })().catch(next);
});

router.get("/presence/settings", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const me = req.authUser!.userId;
  (async () => {
    const visible = await visibilityOf([me]);
    res.status(200).json({ success: true, showActivityStatus: visible.get(me) !== false });
  })().catch(next);
});

export { router as presenceRouter };
