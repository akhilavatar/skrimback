// -----------------------------------------------------------------------------
// src/vyaporaRegistry.ts — Orbit → Vyapora (IndiaMART-style marketplace).
// Every route needs a signed-in user. Vyapora never handles money.
//
//   GET    /vyapora/catalog                    categories, units, seller types, safety tips
//   GET    /vyapora/shop/me                    my shop + stats (retries pending photo checks)
//   PUT    /vyapora/shop/me                    create / update my shop
//   GET    /vyapora/shops/:shopId              a shop page (listings + reviews); shopId is the shop's public id
//   GET    /vyapora/catalog?lang=te             shared categories in the user's language (13 languages)
//   GET    /vyapora/me/categories              my buyer/seller category choices + language
//   PUT    /vyapora/me/categories/:role        save (order = display order; unlisted = hidden for me)
//   POST   /vyapora/me/categories/:role/reset|skip
//   PUT    /vyapora/me/language
//   GET/POST /vyapora/folders, PATCH/DELETE /vyapora/folders/:id, POST/DELETE .../items   private folders
//   GET/POST /vyapora/category-suggestions      "please add a category" (team reviews)
//   GET    /vyapora/listings                   search: q, category, kind, state, district, sort, near*, saved, shopId, offset
//   POST   /vyapora/listings                   add a listing (photos checked)
//   GET    /vyapora/listings/:id
//   PUT    /vyapora/listings/:id
//   POST   /vyapora/listings/:id/status        active | paused | sold_out
//   DELETE /vyapora/listings/:id
//   PUT    /vyapora/listings/:id/spin          {frameUrls} 3D round V1 (needs VYAPORA_SPIN_ENABLED)
//   DELETE /vyapora/listings/:id/spin
//   POST   /vyapora/listings/:id/save          {saved}
//   POST   /vyapora/listings/:id/enquire       {quantity?, message} → chat
//   GET    /vyapora/enquiries?role=seller|buyer
//   POST   /vyapora/enquiries/:id/status       new | replied | closed (seller)
//   GET    /vyapora/requirements?mine&category&district&state&q
//   POST   /vyapora/requirements
//   POST   /vyapora/requirements/:id/close
//   GET    /vyapora/requirements/:id/quotes    (buyer only)
//   POST   /vyapora/requirements/:id/quotes    send / update my quote → chat
//   GET    /vyapora/quotes/mine                quotes I sent
//   POST   /vyapora/quotes/:id/respond         {action: accepted|declined} (buyer)
//   POST   /vyapora/quotes/:id/withdraw        (seller)
//   POST   /vyapora/shops/:shopId/review       {rating, text}
//   POST   /vyapora/reviews/:id/reply          {text} (the shop owner; "" clears it)
//   POST   /vyapora/report                     {listingId|requirementId|reviewId|shopId, reason, details?, block?}
//   POST   /vyapora/block                      {shopId} or {enquiryId} (the other person of that lead)
//   GET    /vyapora/group-buys?mine&category&state&district
//   POST   /vyapora/group-buys
//   POST   /vyapora/group-buys/:id/join        {quantity} (0 = leave)
//   POST   /vyapora/group-buys/:id/status      {status: closed|cancelled} (organiser)
// -----------------------------------------------------------------------------
import { config } from "./config.js";
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { moderationMode } from "./services/loveModeration.js";
import {
  VYAPORA_UNITS, SELLER_TYPES, REPORT_REASONS, SAFETY_TIPS, UNIT_IDS, SELLER_TYPE_IDS, AUTO_HIDE_REPORTS,
} from "./services/vyaporaCatalog.js";
import * as vy from "./services/vyaporaService.js";
import * as prefs from "./services/vyaporaPrefsService.js";
import { catalogFor, LISTING_TYPES, LANG_IDS, type ListingType } from "./services/vyaporaTaxonomy.js";

const readLimiter = new TokenBucketRateLimiter("http-vyapora-read");
const writeLimiter = new TokenBucketRateLimiter("http-vyapora-write");
const READ_RULE = { max: 180, windowMs: 60_000 };
const WRITE_RULE = { max: 60, windowMs: 60_000 };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USER_RE = /^[A-Za-z0-9._:@-]{1,128}$/;
const uuid = z.string().regex(UUID_RE);
const unit = z.string().refine((u) => UNIT_IDS.has(u), "Choose a unit.");
const qty = z.number().positive().max(1_000_000_000);
const paise = z.number().int().min(0).max(100_000_000_00); // up to ₹100 crore
const text = (max: number) => z.string().max(max);
const place = { state: text(60).optional(), district: text(60).optional(), village: text(80).optional(), pincode: z.string().regex(/^\d{0,6}$/).optional() };
const mediaUrl = z.string().trim().max(2048).regex(/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)/, "Upload photos from the app.");
const SHOP_RE = /^s[0-9a-f]{16}$/;
/** VYA-B18: a real calendar date ("2026-13-45" is refused, not a server error). */
const realDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date.").refine((v) => {
  const [y, m, d] = v.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}, "Choose a real date.");
/** ...that isn't already over (India time, like the rest of Vyapora). */
const date = realDate.refine((v) => v >= vy.todayIndia(), "Choose today or a later date.");

const shopSchema = z.object({
  name: z.string().trim().min(2).max(80),
  sellerType: z.string().refine((t) => SELLER_TYPE_IDS.has(t), "Choose what kind of seller you are."),
  about: text(1000).optional(),
  phone: z.string().regex(/^\+?[\d\s-]{10,15}$/, "Enter a valid phone number.").nullable().optional(),
  showPhone: z.boolean().optional(),
  languages: z.array(text(20)).max(8).optional(),
  ...place,
});
const listingSchema = z.object({
  category: z.string().max(40),
  listingType: z.enum(LISTING_TYPES).nullable().optional(),
  subcategory: z.string().max(80).nullable().optional(),
  attributes: z.record(z.string().max(40), z.union([z.string().max(60), z.number(), z.null()])).nullable().optional()
    .refine((v) => !v || Object.keys(v).length <= 12, "Too many details."),
  title: z.string().trim().min(3).max(100),
  description: text(2000).optional(),
  photoUrls: z.array(mediaUrl).max(vy.MAX_PHOTOS).optional(),
  unit,
  retailPricePaise: paise.nullable().optional(),
  bulkPricePaise: paise.nullable().optional(),
  bulkMinQty: qty.nullable().optional(),
  minOrderQty: qty.optional(),
  availableQty: qty.nullable().optional(),
  ...place,
});
const requirementSchema = z.object({
  category: z.string().max(40),
  title: z.string().trim().min(3).max(100),
  details: text(1000).optional(),
  quantity: qty,
  unit,
  targetPricePaise: paise.nullable().optional(),
  neededBy: date.nullable().optional(),
  state: text(60).optional(),
  district: text(60).optional(),
});
const quoteSchema = z.object({ pricePaise: paise.refine((v) => v > 0, "Enter a price."), quantity: qty, message: text(1000).optional(), validUntil: date.nullable().optional() });
const groupSchema = z.object({
  category: z.string().max(40),
  title: z.string().trim().min(3).max(100),
  details: text(1000).optional(),
  unit,
  targetQty: qty,
  myQty: qty,
  listingId: uuid.nullable().optional(),
  deadline: date,
  state: text(60).optional(),
  district: text(60).optional(),
});
const reportSchema = z.object({
  listingId: uuid.optional(),
  requirementId: uuid.optional(),
  reviewId: uuid.optional(),
  shopId: z.string().regex(SHOP_RE).optional(),
  reason: z.enum(REPORT_REASONS),
  details: text(1000).nullable().optional(),
  block: z.boolean().optional(),
}).refine((v) => [v.listingId, v.requirementId, v.reviewId, v.shopId].filter(Boolean).length === 1, "Say what you're reporting.");

type Handler = (req: Request, res: Response, userId: string) => Promise<unknown>;
function route(kind: "read" | "write", fn: Handler) {
  return (req: Request, res: Response, next: NextFunction) => {
    const userId = req.authUser!.userId;
    (async () => {
      const ok = kind === "read" ? await readLimiter.consume(userId, READ_RULE) : await writeLimiter.consume(userId, WRITE_RULE);
      if (!ok) return res.status(429).json({ success: false, error: "Too many requests. Try again in a minute." });
      await fn(req, res, userId);
    })().catch((err) => {
      if (err instanceof vy.VyaporaError) return res.status(err.status).json({ success: false, error: err.message, code: err.code });
      if (err instanceof prefs.PrefsError) return res.status(err.status).json({ success: false, error: err.message });
      next(err);
    });
  };
}
function parse<T>(schema: z.ZodType<T>, body: unknown, res: Response): T | null {
  const r = schema.safeParse(body);
  if (!r.success) {
    sendValidationError(res, r.error.issues[0]?.message ?? "Invalid request");
    return null;
  }
  return r.data;
}
const idParam = (req: Request, res: Response): string | null => {
  const id = String(req.params.id);
  if (!UUID_RE.test(id)) { res.status(404).json({ success: false, error: "Not found." }); return null; }
  return id;
};
const q = (req: Request, k: string): string | undefined => {
  const v = req.query[k];
  return typeof v === "string" && v.trim() ? v.trim().slice(0, 100) : undefined;
};

export const vyaporaRouter = Router();
const auth = requireJwtAuth;

vyaporaRouter.get("/vyapora/catalog", auth, route("read", async (req, res, me) => {
  // ?lang=te, else the language this user picked, else English.
  const asked = q(req, "lang");
  const lang = asked && LANG_IDS.has(asked) ? asked : (await prefs.getMySettings(me)).language || "en";
  res.json({ success: true, ...(await catalogFor(lang)), units: VYAPORA_UNITS, sellerTypes: SELLER_TYPES, reportReasons: REPORT_REASONS, safetyTips: SAFETY_TIPS,
    limits: { maxPhotos: vy.MAX_PHOTOS, ...vy.LIMITS, autoHideReports: AUTO_HIDE_REPORTS }, photoChecks: moderationMode(),
    // 3D round V1: whether sellers can add a 360° spin, and how many frames.
    spin: { enabled: config.vyaporaSpin.enabled, minFrames: config.vyaporaSpin.minFrames, maxFrames: config.vyaporaSpin.maxFrames } });
}));

// ---- shops
vyaporaRouter.get("/vyapora/shop/me", auth, route("read", async (_req, res, me) => {
  await vy.retryPendingPhotos(me).catch(() => {});
  const shop = await vy.getMyShop(me);
  res.json({ success: true, shop, stats: shop ? await vy.sellerStats(me) : null });
}));
vyaporaRouter.put("/vyapora/shop/me", auth, route("write", async (req, res, me) => {
  const body = parse(shopSchema, req.body, res);
  if (!body) return;
  res.json({ success: true, shop: await vy.upsertShop(me, body) });
}));
/** VYA-B03: shops are opened by their public id; the owner's account id never leaves the server. */
const shopParam = async (req: Request, res: Response): Promise<string | null> => {
  const id = String(req.params.shopId);
  if (!SHOP_RE.test(id)) { res.status(404).json({ success: false, error: "Shop not found." }); return null; }
  return vy.resolveShop(id);
};
vyaporaRouter.get("/vyapora/shops/:shopId", auth, route("read", async (req, res, me) => {
  const seller = await shopParam(req, res);
  if (!seller) return;
  res.json({ success: true, ...(await vy.getShop(me, seller)), canReview: await vy.canReview(me, seller) });
}));
vyaporaRouter.post("/vyapora/shops/:shopId/review", auth, route("write", async (req, res, me) => {
  const seller = await shopParam(req, res);
  if (!seller) return;
  const body = parse(z.object({ rating: z.number().int().min(1).max(5), text: text(500).optional() }), req.body, res);
  if (!body) return;
  await vy.upsertReview(me, seller, body.rating, body.text || "");
  res.json({ success: true, reviews: await vy.listReviews(seller, me) });
}));
vyaporaRouter.post("/vyapora/reviews/:id/reply", auth, route("write", async (req, res, me) => {
  const id = idParam(req, res);
  const body = id && parse(z.object({ text: text(500) }), req.body, res);
  if (!id || !body) return;
  res.json({ success: true, reviews: await vy.replyToReview(me, id, body.text) });
}));

// ---- listings
vyaporaRouter.get("/vyapora/listings", auth, route("read", async (req, res, me) => {
  const kind = q(req, "kind");
  const sort = q(req, "sort");
  const shopId = q(req, "shopId");
  const sellerId = shopId && SHOP_RE.test(shopId) ? await vy.resolveShop(shopId) : undefined;
  const r = await vy.searchListings(me, {
    q: q(req, "q"), category: q(req, "category"), subcategory: q(req, "subcategory"),
    listingType: LISTING_TYPES.includes(q(req, "listingType") as ListingType) ? (q(req, "listingType") as ListingType) : undefined,
    personal: q(req, "personal") === "1", kind: kind === "product" || kind === "service" ? kind : undefined,
    state: q(req, "state"), district: q(req, "district"), sellerId,
    sort: sort && ["nearby", "newest", "price_low", "price_high"].includes(sort) ? (sort as vy.SearchInput["sort"]) : undefined,
    near: { state: q(req, "nearState"), district: q(req, "nearDistrict"), pincode: q(req, "nearPincode") },
    savedOnly: q(req, "saved") === "1", offset: Number(q(req, "offset")) || 0, limit: Number(q(req, "limit")) || 30,
  });
  res.json({ success: true, ...r });
}));
vyaporaRouter.post("/vyapora/listings", auth, route("write", async (req, res, me) => {
  const body = parse(listingSchema, req.body, res);
  if (!body) return;
  res.status(201).json({ success: true, listing: await vy.createListing(me, body) });
}));
vyaporaRouter.get("/vyapora/listings/:id", auth, route("read", async (req, res, me) => {
  const id = idParam(req, res);
  if (!id) return;
  res.json({ success: true, listing: await vy.getListing(me, id) });
}));
vyaporaRouter.put("/vyapora/listings/:id", auth, route("write", async (req, res, me) => {
  const id = idParam(req, res);
  const body = id && parse(listingSchema, req.body, res);
  if (!id || !body) return;
  res.json({ success: true, listing: await vy.updateListing(me, id, body) });
}));
// 3D round V1: 360° spin. 404 with SPIN_OFF until VYAPORA_SPIN_ENABLED=true.
vyaporaRouter.put("/vyapora/listings/:id/spin", auth, route("write", async (req, res, me) => {
  const id = idParam(req, res);
  const body = id && parse(z.object({ frameUrls: z.array(z.string().url().max(2048)).min(1).max(36) }).strict(), req.body, res);
  if (!id || !body) return;
  res.json({ success: true, listing: await vy.setListingSpin(me, id, body.frameUrls) });
}));
vyaporaRouter.delete("/vyapora/listings/:id/spin", auth, route("write", async (req, res, me) => {
  const id = idParam(req, res);
  if (!id) return;
  res.json({ success: true, listing: await vy.removeListingSpin(me, id) });
}));
vyaporaRouter.post("/vyapora/listings/:id/status", auth, route("write", async (req, res, me) => {
  const id = idParam(req, res);
  const body = id && parse(z.object({ status: z.enum(["active", "paused", "sold_out"]) }), req.body, res);
  if (!id || !body) return;
  res.json({ success: true, listing: await vy.setListingStatus(me, id, body.status) });
}));
vyaporaRouter.delete("/vyapora/listings/:id", auth, route("write", async (req, res, me) => {
  const id = idParam(req, res);
  if (!id) return;
  await vy.deleteListing(me, id);
  res.json({ success: true });
}));
vyaporaRouter.post("/vyapora/listings/:id/save", auth, route("write", async (req, res, me) => {
  const id = idParam(req, res);
  const body = id && parse(z.object({ saved: z.boolean() }), req.body, res);
  if (!id || !body) return;
  await vy.setSaved(me, id, body.saved);
  res.json({ success: true, saved: body.saved });
}));
vyaporaRouter.post("/vyapora/listings/:id/enquire", auth, route("write", async (req, res, me) => {
  const id = idParam(req, res);
  const body = id && parse(z.object({ quantity: qty.nullable().optional(), message: z.string().trim().min(1, "Write a short message.").max(1000) }), req.body, res);
  if (!id || !body) return;
  res.json({ success: true, ...(await vy.createEnquiry(me, id, { quantity: body.quantity ?? null, message: body.message })) });
}));

// ---- enquiries (leads)
vyaporaRouter.get("/vyapora/enquiries", auth, route("read", async (req, res, me) => {
  res.json({ success: true, enquiries: await vy.listEnquiries(me, q(req, "role") === "buyer" ? "buyer" : "seller") });
}));
vyaporaRouter.post("/vyapora/enquiries/:id/status", auth, route("write", async (req, res, me) => {
  const id = idParam(req, res);
  const body = id && parse(z.object({ status: z.enum(["new", "replied", "closed"]) }), req.body, res);
  if (!id || !body) return;
  await vy.setEnquiryStatus(me, id, body.status);
  res.json({ success: true });
}));

// ---- requirements & quotes
vyaporaRouter.get("/vyapora/requirements", auth, route("read", async (req, res, me) => {
  res.json({ success: true, requirements: await vy.listRequirements(me, { mine: q(req, "mine") === "1", category: q(req, "category"), district: q(req, "district"), state: q(req, "state"), q: q(req, "q") }) });
}));
vyaporaRouter.post("/vyapora/requirements", auth, route("write", async (req, res, me) => {
  const body = parse(requirementSchema, req.body, res);
  if (!body) return;
  res.status(201).json({ success: true, requirement: await vy.createRequirement(me, body) });
}));
vyaporaRouter.post("/vyapora/requirements/:id/close", auth, route("write", async (req, res, me) => {
  const id = idParam(req, res);
  if (!id) return;
  await vy.closeRequirement(me, id);
  res.json({ success: true });
}));
vyaporaRouter.get("/vyapora/requirements/:id/quotes", auth, route("read", async (req, res, me) => {
  const id = idParam(req, res);
  if (!id) return;
  res.json({ success: true, quotes: await vy.listQuotes(me, { requirementId: id }) });
}));
vyaporaRouter.post("/vyapora/requirements/:id/quotes", auth, route("write", async (req, res, me) => {
  const id = idParam(req, res);
  const body = id && parse(quoteSchema, req.body, res);
  if (!id || !body) return;
  res.json({ success: true, ...(await vy.createQuote(me, id, body)) });
}));
vyaporaRouter.get("/vyapora/quotes/mine", auth, route("read", async (_req, res, me) => {
  res.json({ success: true, quotes: await vy.listQuotes(me, { mine: true }) });
}));
vyaporaRouter.post("/vyapora/quotes/:id/respond", auth, route("write", async (req, res, me) => {
  const id = idParam(req, res);
  const body = id && parse(z.object({ action: z.enum(["accepted", "declined"]) }), req.body, res);
  if (!id || !body) return;
  await vy.respondQuote(me, id, body.action);
  res.json({ success: true });
}));
vyaporaRouter.post("/vyapora/quotes/:id/withdraw", auth, route("write", async (req, res, me) => {
  const id = idParam(req, res);
  if (!id) return;
  await vy.withdrawQuote(me, id);
  res.json({ success: true });
}));

// ---- safety
vyaporaRouter.post("/vyapora/report", auth, route("write", async (req, res, me) => {
  const body = parse(reportSchema, req.body, res);
  if (!body) return;
  const { shopId, ...rest } = body;
  const r = await vy.report(me, { ...rest, sellerId: shopId ? await vy.resolveShop(shopId) : undefined });
  res.json({ success: true, ...r });
}));
vyaporaRouter.post("/vyapora/block", auth, route("write", async (req, res, me) => {
  // VYA-B03: block a shop by its public id, or the other person of a lead.
  const body = parse(z.object({ shopId: z.string().regex(SHOP_RE).optional(), enquiryId: uuid.optional() })
    .refine((v) => !!v.shopId !== !!v.enquiryId, "Say who to block."), req.body, res);
  if (!body) return;
  await vy.block(me, body.shopId ? await vy.resolveShop(body.shopId) : await vy.otherPartyOfEnquiry(me, body.enquiryId!));
  res.json({ success: true });
}));

// ---- group buying
vyaporaRouter.get("/vyapora/group-buys", auth, route("read", async (req, res, me) => {
  res.json({ success: true, groupBuys: await vy.listGroupBuys(me, { mine: q(req, "mine") === "1", category: q(req, "category"), district: q(req, "district"), state: q(req, "state") }) });
}));
vyaporaRouter.post("/vyapora/group-buys", auth, route("write", async (req, res, me) => {
  const body = parse(groupSchema, req.body, res);
  if (!body) return;
  res.status(201).json({ success: true, groupBuy: await vy.createGroupBuy(me, body) });
}));
vyaporaRouter.post("/vyapora/group-buys/:id/join", auth, route("write", async (req, res, me) => {
  const id = idParam(req, res);
  const body = id && parse(z.object({ quantity: z.number().min(0).max(1_000_000_000) }), req.body, res);
  if (!id || !body) return;
  res.json({ success: true, groupBuy: await vy.joinGroupBuy(me, id, body.quantity || null) });
}));
vyaporaRouter.post("/vyapora/group-buys/:id/status", auth, route("write", async (req, res, me) => {
  const id = idParam(req, res);
  const body = id && parse(z.object({ status: z.enum(["closed", "cancelled"]) }), req.body, res);
  if (!id || !body) return;
  res.json({ success: true, groupBuy: await vy.setGroupBuyStatus(me, id, body.status) });
}));

// ---- my categories, language, private folders, category suggestions (personal only)
const roleParam = (req: Request, res: Response): prefs.Role | null => {
  const r = String(req.params.role);
  if (r !== "buyer" && r !== "seller") { res.status(404).json({ success: false, error: "Not found." }); return null; }
  return r;
};
const prefsSchema = z.object({
  items: z.array(z.object({ categoryId: z.string().max(40), visible: z.boolean(), pinned: z.boolean().optional() })).min(1).max(200),
});
const itemType = z.enum(["category", "listing"]);

vyaporaRouter.get("/vyapora/me/categories", auth, route("read", async (_req, res, me) => {
  res.json({ success: true, ...(await prefs.getMySettings(me)) });
}));
vyaporaRouter.put("/vyapora/me/categories/:role", auth, route("write", async (req, res, me) => {
  const role = roleParam(req, res);
  const body = role && parse(prefsSchema, req.body, res);
  if (!role || !body) return;
  res.json({ success: true, ...(await prefs.saveCategoryPrefs(me, role, body.items)) });
}));
vyaporaRouter.post("/vyapora/me/categories/:role/reset", auth, route("write", async (req, res, me) => {
  const role = roleParam(req, res);
  if (!role) return;
  res.json({ success: true, ...(await prefs.resetCategoryPrefs(me, role)) });
}));
vyaporaRouter.post("/vyapora/me/categories/:role/skip", auth, route("write", async (req, res, me) => {
  const role = roleParam(req, res);
  if (!role) return;
  res.json({ success: true, ...(await prefs.skipSetup(me, role)) });
}));
vyaporaRouter.put("/vyapora/me/language", auth, route("write", async (req, res, me) => {
  const body = parse(z.object({ language: z.string().refine((l) => LANG_IDS.has(l), "Choose a language.") }), req.body, res);
  if (!body) return;
  res.json({ success: true, language: await prefs.setLanguage(me, body.language) });
}));

vyaporaRouter.get("/vyapora/folders", auth, route("read", async (_req, res, me) => {
  res.json({ success: true, folders: await prefs.listFolders(me) });
}));
vyaporaRouter.post("/vyapora/folders", auth, route("write", async (req, res, me) => {
  const body = parse(z.object({ name: z.string().trim().min(1).max(40), parentId: uuid.nullable().optional() }), req.body, res);
  if (!body) return;
  const id = await prefs.createFolder(me, body.name, body.parentId);
  res.status(201).json({ success: true, id, folders: await prefs.listFolders(me) });
}));
vyaporaRouter.patch("/vyapora/folders/:id", auth, route("write", async (req, res, me) => {
  const id = idParam(req, res);
  const body = id && parse(z.object({ name: z.string().trim().min(1).max(40) }), req.body, res);
  if (!id || !body) return;
  await prefs.renameFolder(me, id, body.name);
  res.json({ success: true, folders: await prefs.listFolders(me) });
}));
vyaporaRouter.delete("/vyapora/folders/:id", auth, route("write", async (req, res, me) => {
  const id = idParam(req, res);
  if (!id) return;
  await prefs.deleteFolder(me, id);
  res.json({ success: true, folders: await prefs.listFolders(me) });
}));
vyaporaRouter.post("/vyapora/folders/:id/items", auth, route("write", async (req, res, me) => {
  const id = idParam(req, res);
  const body = id && parse(z.object({ type: itemType, itemId: z.string().max(80) }), req.body, res);
  if (!id || !body) return;
  await prefs.addFolderItem(me, id, body.type, body.itemId);
  res.json({ success: true, folders: await prefs.listFolders(me) });
}));
vyaporaRouter.delete("/vyapora/folders/:id/items/:type/:itemId", auth, route("write", async (req, res, me) => {
  const id = idParam(req, res);
  const type = itemType.safeParse(req.params.type);
  if (!id) return;
  if (!type.success) return res.status(404).json({ success: false, error: "Not found." });
  await prefs.removeFolderItem(me, id, type.data, String(req.params.itemId).slice(0, 80));
  res.json({ success: true, folders: await prefs.listFolders(me) });
}));

vyaporaRouter.post("/vyapora/category-suggestions", auth, route("write", async (req, res, me) => {
  const body = parse(z.object({ name: z.string().trim().min(3).max(60), note: text(300).optional() }), req.body, res);
  if (!body) return;
  await prefs.suggestCategory(me, body.name, body.note);
  res.status(201).json({ success: true, suggestions: await prefs.mySuggestions(me) });
}));
vyaporaRouter.get("/vyapora/category-suggestions", auth, route("read", async (_req, res, me) => {
  res.json({ success: true, suggestions: await prefs.mySuggestions(me) });
}));
vyaporaRouter.delete("/vyapora/category-suggestions/:id", auth, route("write", async (req, res, me) => {
  const id = idParam(req, res);
  if (!id) return;
  await prefs.deleteSuggestion(me, id);
  res.json({ success: true, suggestions: await prefs.mySuggestions(me) });
}));
