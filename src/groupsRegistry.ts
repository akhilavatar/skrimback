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
 *   DELETE /groups/:id                      delete the group for everyone (owner)
 *   PUT    /groups/:id/pinned-announcement  {messageId: string|null} (owner/admins; id only, text stays encrypted)
 * Every change is written to the audit log; reads and writes are rate limited.
 */
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { createGroup, listMyGroups, getGroup, updateGroup, addMembers, removeMember, setRole, leaveGroup, listGroupEvents, deleteGroup, setPinnedAnnouncement, MAX_GROUP_MEMBERS, SLOW_MODE_CHOICES, type GroupOutcome } from "./services/groupsService.js";
import { isAppMediaUrl } from "./services/mediaUrl.js";
import { logAudit } from "./logger.js";

const router = Router();
const writeLimiter = new TokenBucketRateLimiter("http-groups-write");
const readLimiter = new TokenBucketRateLimiter("http-groups-read");
const WRITE = { max: 60, windowMs: 60_000 };
const READ = { max: 240, windowMs: 60_000 };
const AVATAR = z.string().url().max(2048).refine(isAppMediaUrl, { message: "Photo must be uploaded through the app" });
const DETAILS = {
  description: z.string().max(500).nullable().optional(),
  rules: z.string().max(2000).nullable().optional(),
  visibility: z.enum(["private", "public"]).optional(),
};
const audited = (action: string, me: string, conversationId: string, out: GroupOutcome<any>, extra: Record<string, unknown> = {}) => {
  if (out.outcome === "ok") logAudit(action, { actorUserId: me, conversationId, ...extra }, true);
};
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
      if (!write && !(await readLimiter.consume(me, READ))) { res.status(429).json({ success: false, error: "Too many requests. Try again later." }); return; }
      await fn(req, res, me);
    })().catch(next);
  };

router.get("/groups", requireJwtAuth, wrap(async (_req, res, me) => { res.status(200).json({ success: true, groups: await listMyGroups(me) }); }, false));

router.post("/groups", requireJwtAuth, wrap(async (req, res, me) => {
  const b = z.object({ name: z.string().trim().min(1).max(80), memberIds: z.array(ID).min(1).max(MAX_GROUP_MEMBERS), avatarUrl: AVATAR.optional(), ...DETAILS }).safeParse(req.body);
  if (!b.success) { sendValidationError(res, b.error.issues[0]?.message ?? "Invalid group"); return; }
  const out = await createGroup(me, b.data);
  if (out.outcome === "ok") audited("group_created", me, out.group.conversationId, out, { memberCount: out.group.memberCount, skipped: out.group.skipped?.length ?? 0 });
  send(res, out, 201);
}));

router.get("/groups/:id", requireJwtAuth, wrap(async (req, res, me) => { send(res, await getGroup(String(req.params.id), me)); }, false));

router.patch("/groups/:id", requireJwtAuth, wrap(async (req, res, me) => {
  const b = z.object({
    name: z.string().trim().min(1).max(80).optional(), avatarUrl: AVATAR.nullable().optional(), ...DETAILS,
    // Round 4 (CON-I34): admin-only sending and slow mode.
    onlyAdminsSend: z.boolean().optional(),
    slowModeSeconds: z.number().int().refine((n) => (SLOW_MODE_CHOICES as readonly number[]).includes(n), { message: "Pick a slow mode time from the list" }).optional(),
  }).safeParse(req.body);
  if (!b.success) { sendValidationError(res, b.error.issues[0]?.message === "Photo must be uploaded through the app" ? b.error.issues[0].message : "Invalid update"); return; }
  const id = String(req.params.id);
  const out = await updateGroup(id, me, b.data);
  audited("group_updated", me, id, out, { fields: Object.keys(b.data) });
  send(res, out);
}));

router.post("/groups/:id/members", requireJwtAuth, wrap(async (req, res, me) => {
  const b = z.object({ userIds: z.array(ID).min(1).max(MAX_GROUP_MEMBERS) }).safeParse(req.body);
  if (!b.success) { sendValidationError(res, "Pick who to add."); return; }
  const id = String(req.params.id);
  const out = await addMembers(id, me, b.data.userIds);
  audited("group_members_added", me, id, out, { requested: b.data.userIds.length, skipped: out.outcome === "ok" ? out.group.skipped?.length ?? 0 : 0 });
  send(res, out);
}));

router.delete("/groups/:id/members/:userId", requireJwtAuth, wrap(async (req, res, me) => {
  const id = String(req.params.id);
  const target = String(req.params.userId);
  const out = await removeMember(id, me, target);
  audited(target === me ? "group_left" : "group_member_removed", me, id, out, { targetUserId: target });
  send(res, out);
}));

router.patch("/groups/:id/members/:userId", requireJwtAuth, wrap(async (req, res, me) => {
  const b = z.object({ role: z.enum(["admin", "member"]) }).safeParse(req.body);
  if (!b.success) { sendValidationError(res, "role must be admin or member"); return; }
  const id = String(req.params.id);
  const out = await setRole(id, me, String(req.params.userId), b.data.role);
  audited("group_role_changed", me, id, out, { targetUserId: String(req.params.userId), role: b.data.role });
  send(res, out);
}));

router.post("/groups/:id/leave", requireJwtAuth, wrap(async (req, res, me) => {
  const id = String(req.params.id);
  const out = await leaveGroup(id, me);
  audited("group_left", me, id, out);
  send(res, out);
}));

router.delete("/groups/:id", requireJwtAuth, wrap(async (req, res, me) => {
  const id = String(req.params.id);
  const out = await deleteGroup(id, me);
  audited("group_deleted", me, id, out, out.outcome === "ok" ? { memberCount: out.group.memberCount } : {});
  send(res, out);
}));

router.get("/groups/:id/events", requireJwtAuth, wrap(async (req, res, me) => {
  const after = typeof req.query.after === "string" ? req.query.after : undefined;
  const out = await listGroupEvents(String(req.params.id), me, after);
  if (out.outcome !== "ok") { send(res, out as GroupOutcome<any>); return; }
  res.status(200).json({ success: true, events: out.group });
}, false));

// Round 1 (CON-I28): pin one announcement for the whole group.
router.put("/groups/:id/pinned-announcement", requireJwtAuth, wrap(async (req, res, me) => {
  const b = z.object({ messageId: z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9_:.-]+$/).nullable() }).strict().safeParse(req.body);
  if (!b.success) { sendValidationError(res, "messageId must be a message id or null"); return; }
  const id = String(req.params.id);
  const out = await setPinnedAnnouncement(id, me, b.data.messageId);
  if (out.outcome === "ok") logAudit(b.data.messageId ? "group_announcement_pinned" : "group_announcement_unpinned", { actorUserId: me, conversationId: id }, true);
  if (out.outcome !== "ok") { send(res, out as GroupOutcome<any>); return; }
  res.status(200).json({ success: true, pinnedAnnouncement: out.group.pinnedAnnouncement });
}));

export { router as groupsRouter };
