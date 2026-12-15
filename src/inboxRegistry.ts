// -----------------------------------------------------------------------------
// Offline delivery (Part 3) — HTTP routes for the encrypted inbox.
//   GET  /inbox?deviceId=&roomId=&after=   copies waiting for my device in one chat (oldest first, 100 per page)
//   GET  /inbox/summary?deviceId=          {roomId: count} waiting for my device
//   POST /inbox/ack {deviceId, ids: string[1..500]}  done with these copies (deletes them; only this device's own copies, SYS-B04)
// All only ever touch the caller's own rows (recipient_user_id = JWT sub).
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { listInbox, inboxSummary, ackInbox } from "./services/inboxService.js";

const router = Router();
const limiter = new TokenBucketRateLimiter("http-inbox");
const ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

function me(req: Request): string {
  return req.authUser!.userId;
}

function rateLimit(req: Request, res: Response, next: NextFunction): void {
  limiter
    .consume(me(req), config.inbox.rateLimit)
    .then((ok) => {
      if (ok) next();
      else res.status(429).json({ success: false, error: "Too many requests." });
    })
    .catch(next);
}

const listQuery = z.object({
  deviceId: z.string().regex(ID_RE),
  roomId: z.string().regex(ID_RE),
  after: z.string().regex(/^[0-9]{1,19}$/).optional(),
});

router.get("/inbox", requireJwtAuth, rateLimit, (req: Request, res: Response, next: NextFunction) => {
  const q = listQuery.safeParse(req.query);
  if (!q.success) {
    res.status(400).json({ success: false, error: "deviceId and roomId are required" });
    return;
  }
  listInbox(me(req), q.data.deviceId, q.data.roomId, q.data.after, 100)
    .then(({ entries, more }) => res.json({ success: true, entries, more }))
    .catch(next);
});

router.get("/inbox/summary", requireJwtAuth, rateLimit, (req: Request, res: Response, next: NextFunction) => {
  const deviceId = typeof req.query.deviceId === "string" && ID_RE.test(req.query.deviceId) ? req.query.deviceId : null;
  if (!deviceId) {
    res.status(400).json({ success: false, error: "deviceId is required" });
    return;
  }
  inboxSummary(me(req), deviceId)
    .then((rooms) => res.json({ success: true, rooms }))
    .catch(next);
});

const ackBody = z.object({ deviceId: z.string().regex(ID_RE), ids: z.array(z.string().regex(/^[0-9]{1,19}$/)).min(1).max(500) });

router.post("/inbox/ack", requireJwtAuth, rateLimit, (req: Request, res: Response, next: NextFunction) => {
  const b = ackBody.safeParse(req.body);
  if (!b.success) {
    res.status(400).json({ success: false, error: "deviceId and 1-500 inbox ids are required" });
    return;
  }
  ackInbox(me(req), b.data.deviceId, b.data.ids)
    .then((deleted) => res.json({ success: true, deleted }))
    .catch(next);
});

export { router as inboxRouter };
