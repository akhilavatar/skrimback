/**
 * Group chat routes (see services/groupsService.ts for the rules).
 *   GET    /groups                          your groups
 *   POST   /groups                          {name, memberIds, avatarUrl?}
 *   GET    /groups/:id                      group + members (members only)
 *   PATCH  /groups/:id                      {name?, avatarUrl?}   (admins)
 *   POST   /groups/:id/members              {userIds}             (admins)
 *   DELETE /groups/:id/members/:userId      remove                (admins; yourself = leave)
 *   PATCH  /groups/:id/members/:userId      {role: admin|member}  (owner)
 *   POST   /groups/:id/leave
 *   GET    /groups/:id/events?after=<id>   membership notices since you joined (members only)
 */
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { createGroup, listMyGroups, getGroup, updateGroup, addMembers, removeMember, setRole, leaveGroup, listGroupEvents, MAX_GROUP_MEMBERS, type GroupOutcome } from "./services/groupsService.js";

const router = Router();
const writeLimiter = new TokenBucketRateLimiter("http-groups-write");
const WRITE = { max: 60, windowMs: 60_000 };
const ID = z.string().min(1).max(200);

function send(res: Response, out: GroupOutcome<any>, status = 200) {
  if (out.outcome === "not_found") { res.status(404).json({ success: false, error: "Group not found." }); return; }
  if (out.outcome === "forbidden") { res.status(403).json({ success: false, error: out.reason }); return; }
  if (out.outcome === "invalid") { sendValidationError(res, out.reason); return; }
  res.status(status).json({ success: true, group: out.group });
}
const wrap = (fn: (req: Request, res: Response, me: string) => Promise<void>, write = true) =>
  (req: Request, res: Response, next: NextFunction) => {
    const me = req.authUser!.userId;
    (async () => {
      if (write && !(await writeLimiter.consume(me, WRITE))) { res.status(429).json({ success: false, error: "Too many changes — slow down a little." }); return; }
      await fn(req, res, me);
    })().catch(next);
  };

router.get("/groups", requireJwtAuth, wrap(async (_req, res, me) => { res.status(200).json({ success: true, groups: await listMyGroups(me) }); }, false));

router.post("/groups", requireJwtAuth, wrap(async (req, res, me) => {
  const b = z.object({ name: z.string().trim().min(1).max(80), memberIds: z.array(ID).min(1).max(MAX_GROUP_MEMBERS), avatarUrl: z.string().url().max(2048).optional() }).safeParse(req.body);
  if (!b.success) { sendValidationError(res, b.error.issues[0]?.message ?? "Invalid group"); return; }
  send(res, await createGroup(me, b.data), 201);
}));

router.get("/groups/:id", requireJwtAuth, wrap(async (req, res, me) => { send(res, await getGroup(String(req.params.id), me)); }, false));

router.patch("/groups/:id", requireJwtAuth, wrap(async (req, res, me) => {
  const b = z.object({ name: z.string().trim().min(1).max(80).optional(), avatarUrl: z.string().url().max(2048).nullable().optional() }).safeParse(req.body);
  if (!b.success) { sendValidationError(res, "Invalid update"); return; }
  send(res, await updateGroup(String(req.params.id), me, b.data));
}));

router.post("/groups/:id/members", requireJwtAuth, wrap(async (req, res, me) => {
  const b = z.object({ userIds: z.array(ID).min(1).max(MAX_GROUP_MEMBERS) }).safeParse(req.body);
  if (!b.success) { sendValidationError(res, "Pick who to add."); return; }
  send(res, await addMembers(String(req.params.id), me, b.data.userIds));
}));

router.delete("/groups/:id/members/:userId", requireJwtAuth, wrap(async (req, res, me) => {
  send(res, await removeMember(String(req.params.id), me, String(req.params.userId)));
}));

router.patch("/groups/:id/members/:userId", requireJwtAuth, wrap(async (req, res, me) => {
  const b = z.object({ role: z.enum(["admin", "member"]) }).safeParse(req.body);
  if (!b.success) { sendValidationError(res, "role must be admin or member"); return; }
  send(res, await setRole(String(req.params.id), me, String(req.params.userId), b.data.role));
}));

router.post("/groups/:id/leave", requireJwtAuth, wrap(async (req, res, me) => {
  send(res, await leaveGroup(String(req.params.id), me));
}));

router.get("/groups/:id/events", requireJwtAuth, wrap(async (req, res, me) => {
  const after = typeof req.query.after === "string" ? req.query.after : undefined;
  const out = await listGroupEvents(String(req.params.id), me, after);
  if (out.outcome !== "ok") { send(res, out as GroupOutcome<any>); return; }
  res.status(200).json({ success: true, events: out.group });
}, false));

export { router as groupsRouter };
