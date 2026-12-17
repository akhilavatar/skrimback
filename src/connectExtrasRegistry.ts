// Routes for the Connect fixes — see services/connectExtrasService.ts.
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { conversationIdParamSchema } from "./validators/conversationSchemas.js";
import { isAppMediaUrl } from "./services/mediaUrl.js";
import { logAudit } from "./logger.js";
import {
  getOnlineStatus, getShowOnlineStatus, setShowOnlineStatus, setChatPrefs, getChatPrefs,
  getInviteLink, readInviteLink, updateInviteLink, previewInvite, joinByInvite, listJoinRequests, decideJoinRequest, createVibeStory, deleteMyVibeStory, listVibeStories,
  listCallBookmarks, saveCallBookmark, deleteCallBookmark,
} from "./services/connectExtrasService.js";

const readLimiter = new TokenBucketRateLimiter("http-connect-extras-read");
const writeLimiter = new TokenBucketRateLimiter("http-connect-extras-write");
const READ = config.conversationsRateLimits.read;
const WRITE = config.conversationsRateLimits.write;
const presenceLimiter = new TokenBucketRateLimiter("http-presence-read");

export const connectExtrasRouter = Router();

function route(write: boolean | "presence", handler: (req: Request, res: Response, userId: string) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    const userId = req.authUser!.userId;
    const [lim, rule] = write === "presence" ? [presenceLimiter, config.presenceReadRateLimit] : write ? [writeLimiter, WRITE] : [readLimiter, READ];
    (async () => {
      if (!(await lim.consume(userId, rule))) {
        res.status(429).json({ success: false, error: "Too many requests. Try again later." });
        return;
      }
      await handler(req, res, userId);
    })().catch(next);
  };
}

const USER_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{8,64}$/;

// ---- Online status ----
connectExtrasRouter.get("/presence/users/:userId", requireJwtAuth, route("presence", async (req, res, userId) => {
  const target = String(req.params.userId ?? "");
  if (!USER_ID_RE.test(target)) { sendValidationError(res, "Invalid userId"); return; }
  res.json({ success: true, ...(await getOnlineStatus(userId, target)) });
}));
connectExtrasRouter.get("/users/me/online-status", requireJwtAuth, route(false, async (_req, res, userId) => {
  res.json({ success: true, visible: await getShowOnlineStatus(userId) });
}));
connectExtrasRouter.put("/users/me/online-status", requireJwtAuth, route(true, async (req, res, userId) => {
  const b = z.object({ visible: z.boolean() }).safeParse(req.body);
  if (!b.success) { sendValidationError(res, "visible must be true or false"); return; }
  await setShowOnlineStatus(userId, b.data.visible);
  res.json({ success: true, visible: b.data.visible });
}));

// ---- Mute / pin / delete a chat (only for you) ----
// muteForHours: 8 hours, 1 week, etc. (only with muted: true; leave out for "always").
const prefsSchema = z.object({ muted: z.boolean().optional(), muteForHours: z.number().int().min(1).max(24 * 365).optional(), pinned: z.boolean().optional(), hidden: z.boolean().optional() }).strict()
  .refine((b) => b.muteForHours === undefined || b.muted === true, { message: "muteForHours needs muted: true" });
connectExtrasRouter.patch("/conversations/:conversationId/me", requireJwtAuth, route(true, async (req, res, userId) => {
  const p = conversationIdParamSchema.safeParse(req.params);
  if (!p.success) { sendValidationError(res, "Invalid conversationId"); return; }
  const b = prefsSchema.safeParse(req.body);
  if (!b.success) { sendValidationError(res, "Invalid settings"); return; }
  const r = await setChatPrefs(p.data.conversationId, userId, b.data);
  if (r.outcome === "not_found") { res.status(404).json({ success: false, error: "Chat not found." }); return; }
  res.json({ success: true, ...r.prefs });
}));
connectExtrasRouter.get("/conversations/:conversationId/me", requireJwtAuth, route(false, async (req, res, userId) => {
  const p = conversationIdParamSchema.safeParse(req.params);
  if (!p.success) { sendValidationError(res, "Invalid conversationId"); return; }
  const prefs = await getChatPrefs(p.data.conversationId, userId);
  if (!prefs) { res.status(404).json({ success: false, error: "Chat not found." }); return; }
  res.json({ success: true, ...prefs });
}));

// ---- Group invite links ----
// GET reads the link without making one; POST makes (or resets) it; PATCH changes on/off, expiry and max uses.
connectExtrasRouter.get("/groups/:conversationId/invite-link", requireJwtAuth, route(false, async (req, res, userId) => {
  const p = conversationIdParamSchema.safeParse(req.params);
  if (!p.success) { sendValidationError(res, "Invalid conversationId"); return; }
  const r = await readInviteLink(p.data.conversationId, userId);
  if (r.outcome === "not_found") { res.status(404).json({ success: false, error: "Group not found." }); return; }
  if (r.outcome === "forbidden") { res.status(403).json({ success: false, error: "Only admins can share an invite link." }); return; }
  res.json({ success: true, link: r.link });
}));
connectExtrasRouter.post("/groups/:conversationId/invite-link", requireJwtAuth, route(true, async (req, res, userId) => {
  const p = conversationIdParamSchema.safeParse(req.params);
  if (!p.success) { sendValidationError(res, "Invalid conversationId"); return; }
  const r = await getInviteLink(p.data.conversationId, userId, req.body?.reset === true);
  if (r.outcome === "not_found") { res.status(404).json({ success: false, error: "Group not found." }); return; }
  if (r.outcome === "forbidden") { res.status(403).json({ success: false, error: "Only admins can share an invite link." }); return; }
  logAudit(req.body?.reset === true ? "group_invite_link_reset" : "group_invite_link_created", { actorUserId: userId, conversationId: p.data.conversationId }, true);
  res.json({ success: true, token: r.token, link: r.link });
}));
const inviteSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  reset: z.boolean().optional(),
  expiresInHours: z.number().int().min(1).max(24 * 30).nullable().optional(),
  maxUses: z.number().int().min(1).max(1000).nullable().optional(),
  // Round 4 (CON-I32): an admin approves each person who uses the link.
  requireApproval: z.boolean().optional(),
});
connectExtrasRouter.patch("/groups/:conversationId/invite-link", requireJwtAuth, route(true, async (req, res, userId) => {
  const p = conversationIdParamSchema.safeParse(req.params);
  if (!p.success) { sendValidationError(res, "Invalid conversationId"); return; }
  const b = inviteSettingsSchema.safeParse(req.body ?? {});
  if (!b.success) { sendValidationError(res, "Invalid invite link settings"); return; }
  const r = await updateInviteLink(p.data.conversationId, userId, b.data);
  if (r.outcome === "not_found") { res.status(404).json({ success: false, error: "Group not found." }); return; }
  if (r.outcome === "forbidden") { res.status(403).json({ success: false, error: "Only admins can change the invite link." }); return; }
  logAudit("group_invite_link_updated", { actorUserId: userId, conversationId: p.data.conversationId, ...b.data }, true);
  res.json({ success: true, link: r.link });
}));
connectExtrasRouter.get("/group-invites/:token", requireJwtAuth, route(false, async (req, res, userId) => {
  const token = String(req.params.token ?? "");
  if (!TOKEN_RE.test(token)) { res.status(404).json({ success: false, error: "This invite link doesn't work any more." }); return; }
  const preview = await previewInvite(token, userId);
  if (!preview) { res.status(404).json({ success: false, error: "This invite link doesn't work any more." }); return; }
  res.json({ success: true, group: preview });
}));
connectExtrasRouter.post("/group-invites/:token/join", requireJwtAuth, route(true, async (req, res, userId) => {
  const token = String(req.params.token ?? "");
  if (!TOKEN_RE.test(token)) { res.status(404).json({ success: false, error: "This invite link doesn't work any more." }); return; }
  const r = await joinByInvite(token, userId);
  if (r.outcome === "not_found") { res.status(404).json({ success: false, error: "This invite link doesn't work any more." }); return; }
  if (r.outcome === "full") { res.status(409).json({ success: false, error: "This group is full." }); return; }
  if (r.outcome === "blocked") { res.status(403).json({ success: false, error: "You can't join this group from this link. If you think that's a mistake, ask the person who shared it." }); return; }
  if (r.outcome === "removed") { res.status(403).json({ success: false, code: "REMOVED_FROM_GROUP", error: "An admin removed you from this group, so this link won't add you back." }); return; }
  if (r.outcome === "joined") logAudit("group_joined_by_link", { actorUserId: userId, conversationId: r.conversationId }, true);
  if (r.outcome === "requested") {
    logAudit("group_join_requested", { actorUserId: userId, conversationId: r.conversationId }, true);
    res.status(202).json({ success: true, conversationId: r.conversationId, requested: true });
    return;
  }
  res.json({ success: true, conversationId: r.conversationId, alreadyMember: r.outcome === "already" });
}));

// Round 4 (CON-I32): admins see and answer join requests.
connectExtrasRouter.get("/groups/:conversationId/join-requests", requireJwtAuth, route(false, async (req, res, userId) => {
  const p = conversationIdParamSchema.safeParse(req.params);
  if (!p.success) { sendValidationError(res, "Invalid conversationId"); return; }
  const r = await listJoinRequests(p.data.conversationId, userId);
  if (r.outcome === "not_found") { res.status(404).json({ success: false, error: "Group not found." }); return; }
  if (r.outcome === "forbidden") { res.status(403).json({ success: false, error: "Only admins can see join requests." }); return; }
  res.json({ success: true, requests: r.requests });
}));
const joinDecisionSchema = z.object({ approve: z.boolean() }).strict();
connectExtrasRouter.post("/groups/:conversationId/join-requests/:userId", requireJwtAuth, route(true, async (req, res, userId) => {
  const p = conversationIdParamSchema.safeParse(req.params);
  if (!p.success) { sendValidationError(res, "Invalid conversationId"); return; }
  const target = String(req.params.userId ?? "");
  if (!USER_ID_RE.test(target)) { sendValidationError(res, "Invalid userId"); return; }
  const b = joinDecisionSchema.safeParse(req.body ?? {});
  if (!b.success) { sendValidationError(res, "approve must be true or false"); return; }
  const r = await decideJoinRequest(p.data.conversationId, userId, target, b.data.approve);
  if (r.outcome === "not_found") { res.status(404).json({ success: false, error: "Group not found." }); return; }
  if (r.outcome === "forbidden") { res.status(403).json({ success: false, error: "Only admins can answer join requests." }); return; }
  if (r.outcome === "no_request") { res.status(404).json({ success: false, error: "That request isn't waiting any more." }); return; }
  if (r.outcome === "full") { res.status(409).json({ success: false, error: "This group is full." }); return; }
  if (r.outcome === "removed") { res.status(409).json({ success: false, error: "An admin removed this person before. Add them from the members list instead." }); return; }
  logAudit(r.outcome === "approved" ? "group_join_approved" : "group_join_declined", { actorUserId: userId, conversationId: p.data.conversationId, targetUserId: target }, true);
  res.json({ success: true, outcome: r.outcome });
}));

// ---- Vibe stories ----
const storySchema = z.object({
  text: z.string().trim().max(300).optional(),
  caption: z.string().trim().max(300).optional(),
  audioPreset: z.string().max(40).optional(),
  mood: z.string().max(40).optional(),
  emoji: z.string().max(16).optional(),
  color: z.string().max(40).optional(),
  imageUrl: z.string().max(2048).refine(isAppMediaUrl, { message: "Photo must be uploaded through the app" }).optional(),
}).strict();
connectExtrasRouter.get("/vibe-stories", requireJwtAuth, route(false, async (_req, res, userId) => {
  res.json({ success: true, stories: await listVibeStories(userId) });
}));
connectExtrasRouter.post("/vibe-stories", requireJwtAuth, route(true, async (req, res, userId) => {
  const b = storySchema.safeParse(req.body);
  if (!b.success || (!b.data.text && !b.data.imageUrl && !b.data.emoji)) { sendValidationError(res, "Add some text, an emoji or a photo."); return; }
  const story = await createVibeStory(userId, b.data);
  logAudit("vibe_story_created", { actorUserId: userId, hasImage: Boolean(b.data.imageUrl) }, true);
  res.status(201).json({ success: true, story });
}));
connectExtrasRouter.delete("/vibe-stories/me", requireJwtAuth, route(true, async (_req, res, userId) => {
  await deleteMyVibeStory(userId);
  logAudit("vibe_story_deleted", { actorUserId: userId }, true);
  res.json({ success: true });
}));

// ---- Call bookmarks ----
const bookmarkSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  contactId: z.string().max(200),
  contactName: z.string().max(200),
  contactAvatar: z.string().max(2048).nullable().optional(),
  type: z.enum(["audio", "video"]),
  isGroupCall: z.boolean(),
  bookmarkedAt: z.number(),
  durationAtBookmark: z.number().min(0),
  note: z.string().max(500).optional(),
}).strict();
connectExtrasRouter.get("/call-bookmarks", requireJwtAuth, route(false, async (_req, res, userId) => {
  res.json({ success: true, bookmarks: await listCallBookmarks(userId) });
}));
connectExtrasRouter.post("/call-bookmarks", requireJwtAuth, route(true, async (req, res, userId) => {
  const b = bookmarkSchema.safeParse(req.body);
  if (!b.success) { sendValidationError(res, "Invalid bookmark"); return; }
  await saveCallBookmark(userId, b.data.id, b.data);
  res.status(201).json({ success: true });
}));
connectExtrasRouter.delete("/call-bookmarks/:id", requireJwtAuth, route(true, async (req, res, userId) => {
  const id = String(req.params.id ?? "");
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) { sendValidationError(res, "Invalid id"); return; }
  await deleteCallBookmark(userId, id);
  res.json({ success: true });
}));
