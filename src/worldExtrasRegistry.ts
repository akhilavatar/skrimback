// Routes for the Worlds fixes — see services/worldExtrasService.ts.
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { logAudit } from "./logger.js";
import { requireMoneyAge } from "./services/moneyAgeGate.js";
import { worldIdParamSchema, postIdParamSchema } from "./validators/worldPostsSchemas.js";
import {
  getWorldSummary, listWorldMembers, listComments, addComment, deleteComment, setSpark,
  updateRules, reportWorld, updatePricing, getMyAccess, getNotificationSettings, saveNotificationSettings,
  WORLD_NOTIFICATION_KEYS,
} from "./services/worldExtrasService.js";

// Low round 5 (WLD-B23, WLD-B34): reading, changing, and reporting or
// commenting each have their own bucket, so heavy reading can't stop a save
// and reports/comments get the tighter "create" limit.
const limiters = {
  read: new TokenBucketRateLimiter("http-world-extras-read"),
  write: new TokenBucketRateLimiter("http-world-extras-write"),
  create: new TokenBucketRateLimiter("http-world-extras-create"),
} as const;
const LIMITS = {
  read: config.worldPostsRateLimits.interact,
  write: config.worldPostsRateLimits.interact,
  create: config.worldPostsRateLimits.create,
} as const;
type Bucket = keyof typeof limiters;

export const worldExtrasRouter = Router();

type Handler = (req: Request, res: Response, userId: string) => Promise<void>;

function route(handler: Handler, bucket: Bucket = "read") {
  return (req: Request, res: Response, next: NextFunction) => {
    const userId = req.authUser!.userId;
    (async () => {
      if (!(await limiters[bucket].consume(userId, LIMITS[bucket]))) {
        res.status(429).json({ success: false, error: "Too many requests. Try again later." });
        return;
      }
      await handler(req, res, userId);
    })().catch(next);
  };
}

/** Maps the shared error outcomes to HTTP answers. Returns true if it answered. */
function sendError(res: Response, outcome: string): boolean {
  switch (outcome) {
    case "not_found": res.status(404).json({ success: false, error: "World not found." }); return true;
    case "forbidden": res.status(403).json({ success: false, error: "You don't have permission to do that." }); return true;
    case "post_not_found": res.status(404).json({ success: false, error: "Post not found." }); return true;
    case "comment_not_found": res.status(404).json({ success: false, error: "Comment not found." }); return true;
    case "invalid": res.status(400).json({ success: false, error: "Set a price of at least ₹1." }); return true;
    case "already_reported": res.status(409).json({ success: false, error: "You've already reported this World. Thanks, we're looking into it." }); return true;
    case "own_world": res.status(400).json({ success: false, error: "You can't report your own World." }); return true;
    default: return false;
  }
}

const worldParam = (req: Request, res: Response): string | null => {
  const p = worldIdParamSchema.safeParse(req.params);
  if (!p.success) { sendValidationError(res, "Invalid worldId"); return null; }
  return p.data.worldId;
};
const postParams = (req: Request, res: Response): { worldId: string; postId: string } | null => {
  const p = postIdParamSchema.safeParse(req.params);
  if (!p.success) { sendValidationError(res, "Invalid worldId or postId"); return null; }
  return p.data;
};

worldExtrasRouter.get("/worlds/:worldId", requireJwtAuth, route(async (req, res, userId) => {
  const worldId = worldParam(req, res); if (!worldId) return;
  const world = await getWorldSummary(worldId, userId);
  if (!world) { sendError(res, "not_found"); return; }
  res.json({ success: true, world });
}));

worldExtrasRouter.get("/worlds/:worldId/members", requireJwtAuth, route(async (req, res, userId) => {
  const worldId = worldParam(req, res); if (!worldId) return;
  const offset = Number(req.query.offset ?? 0);
  const limit = Number(req.query.limit ?? 500);
  const r = await listWorldMembers(worldId, userId, {
    offset: Number.isFinite(offset) ? offset : 0,
    limit: Number.isFinite(limit) ? limit : 500,
  });
  if (sendError(res, r.outcome)) return;
  const ok = r as { members: unknown[]; total: number; nextOffset: number | null };
  res.json({ success: true, members: ok.members, total: ok.total, nextOffset: ok.nextOffset });
}));

worldExtrasRouter.get("/worlds/:worldId/posts/:postId/comments", requireJwtAuth, route(async (req, res, userId) => {
  const p = postParams(req, res); if (!p) return;
  const r = await listComments(p.worldId, p.postId, userId);
  if (sendError(res, r.outcome)) return;
  res.json({ success: true, comments: (r as any).comments });
}));

const commentSchema = z.object({ text: z.string().trim().min(1).max(2000) });
worldExtrasRouter.post("/worlds/:worldId/posts/:postId/comments", requireJwtAuth, route(async (req, res, userId) => {
  const p = postParams(req, res); if (!p) return;
  const body = commentSchema.safeParse(req.body);
  if (!body.success) { sendValidationError(res, "Comment text is required (max 2000 characters)."); return; }
  const r = await addComment(p.worldId, p.postId, userId, body.data.text);
  if (sendError(res, r.outcome)) return;
  logAudit("world_comment_created", { worldId: p.worldId, postId: p.postId, actorUserId: userId, commentId: (r as any).comment?.id }, true);
  res.status(201).json({ success: true, comment: (r as any).comment });
}, "create"));

worldExtrasRouter.delete("/worlds/:worldId/posts/:postId/comments/:commentId", requireJwtAuth, route(async (req, res, userId) => {
  const p = postParams(req, res); if (!p) return;
  const commentId = String(req.params.commentId ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(commentId)) { sendValidationError(res, "Invalid commentId"); return; }
  const r = await deleteComment(p.worldId, p.postId, commentId, userId);
  if (sendError(res, r.outcome)) return;
  logAudit("world_comment_deleted", { worldId: p.worldId, postId: p.postId, actorUserId: userId, commentId }, true);
  res.json({ success: true });
}, "write"));

for (const [method, on] of [["post", true], ["delete", false]] as const) {
  worldExtrasRouter[method]("/worlds/:worldId/posts/:postId/spark", requireJwtAuth, route(async (req, res, userId) => {
    const p = postParams(req, res); if (!p) return;
    const r = await setSpark(p.worldId, p.postId, userId, on);
    if (sendError(res, r.outcome)) return;
    const ok = r as { sparkCount: number; mySparked: boolean };
    logAudit(on ? "world_post_sparked" : "world_post_unsparked", { worldId: p.worldId, postId: p.postId, actorUserId: userId }, true);
    res.json({ success: true, sparkCount: ok.sparkCount, mySparked: ok.mySparked });
  }, "write"));
}

const rulesSchema = z.object({
  rules: z.array(z.string().trim().min(1).max(300)).max(30).optional(),
  adminRules: z.array(z.string().trim().min(1).max(300)).max(30).optional(),
});
worldExtrasRouter.put("/worlds/:worldId/rules", requireJwtAuth, route(async (req, res, userId) => {
  const worldId = worldParam(req, res); if (!worldId) return;
  const body = rulesSchema.safeParse(req.body);
  if (!body.success) { sendValidationError(res, "Each rule must be 1–300 characters (max 30 rules)."); return; }
  const r = await updateRules(worldId, userId, body.data.rules, body.data.adminRules);
  if (sendError(res, r.outcome)) return;
  const ok = r as { rules: string[]; adminRules: string[] };
  logAudit("world_rules_updated", { worldId, actorUserId: userId, rules: ok.rules.length, adminRules: ok.adminRules.length }, true);
  res.json({ success: true, rules: ok.rules, adminRules: ok.adminRules });
}, "write"));

const reportSchema = z.object({ reason: z.string().trim().min(1).max(64), details: z.string().trim().max(1000).optional() });
worldExtrasRouter.post("/worlds/:worldId/report", requireJwtAuth, route(async (req, res, userId) => {
  const worldId = worldParam(req, res); if (!worldId) return;
  const body = reportSchema.safeParse(req.body);
  if (!body.success) { sendValidationError(res, "Choose a reason."); return; }
  const r = await reportWorld(worldId, userId, body.data.reason, body.data.details || undefined);
  if (sendError(res, r.outcome)) return;
  logAudit("world_reported", { worldId, actorUserId: userId, reason: body.data.reason }, true);
  res.status(201).json({ success: true });
}, "create"));

const pricingSchema = z.object({ isPaid: z.boolean(), pricePaise: z.number().int().min(0).max(10_000_000).nullable().optional() });
worldExtrasRouter.put("/worlds/:worldId/pricing", requireJwtAuth, route(async (req, res, userId) => {
  const worldId = worldParam(req, res); if (!worldId) return;
  const body = pricingSchema.safeParse(req.body);
  if (!body.success) { sendValidationError(res, "Invalid price."); return; }
  // Creator round 3: turning paid access on needs an 18+ date of birth
  // (turning it off never does).
  if (body.data.isPaid && !(await requireMoneyAge(userId, res))) return;
  const r = await updatePricing(worldId, userId, body.data.isPaid, body.data.pricePaise ?? null);
  if (sendError(res, r.outcome)) return;
  const ok = r as { paid: boolean; price: number | null };
  logAudit("world_pricing_updated", { worldId, actorUserId: userId, paid: ok.paid, pricePaise: ok.price }, true);
  res.json({ success: true, paid: ok.paid, price: ok.price });
}, "write"));

worldExtrasRouter.get("/worlds/:worldId/my-access", requireJwtAuth, route(async (req, res, userId) => {
  const worldId = worldParam(req, res); if (!worldId) return;
  const r = await getMyAccess(worldId, userId);
  if (sendError(res, r.outcome)) return;
  res.json({ success: true, access: (r as any).access });
}));

const settingsSchema = z.object(Object.fromEntries(WORLD_NOTIFICATION_KEYS.map((k) => [k, z.boolean().optional()])) as Record<(typeof WORLD_NOTIFICATION_KEYS)[number], z.ZodOptional<z.ZodBoolean>>).strict();
worldExtrasRouter.get("/worlds/:worldId/notification-settings", requireJwtAuth, route(async (req, res, userId) => {
  const worldId = worldParam(req, res); if (!worldId) return;
  const r = await getNotificationSettings(worldId, userId);
  if (sendError(res, r.outcome)) return;
  res.json({ success: true, settings: (r as any).settings });
}));
worldExtrasRouter.put("/worlds/:worldId/notification-settings", requireJwtAuth, route(async (req, res, userId) => {
  const worldId = worldParam(req, res); if (!worldId) return;
  const body = settingsSchema.safeParse(req.body);
  if (!body.success) { sendValidationError(res, "Invalid settings."); return; }
  const r = await saveNotificationSettings(worldId, userId, body.data);
  if (sendError(res, r.outcome)) return;
  res.json({ success: true, settings: (r as any).settings });
}, "write"));
