// -----------------------------------------------------------------------------
// src/services/vyaporaService.ts — Orbit → Vyapora marketplace (IndiaMART style).
//
// Trust & safety rules (all here, on the server):
//   * Selling needs a shop page. Shops show a "Verified" badge only when the
//     owner's email/phone is verified with Cognito (checked when the shop is
//     saved; fails closed to unverified).
//   * Every listing photo is checked (same Rekognition check as Love mode).
//     Only approved photos are ever shown. Photos must be the seller's own
//     uploads (vyapora-media/{userId}/…).
//   * Banned items (drugs, weapons, wildlife, liquor…) are refused.
//   * App-wide blocks apply both ways everywhere in Vyapora.
//   * A listing reported by 3 different people is hidden for review.
//   * Rate limits on listings, enquiries, requirements and quotes (anti-spam).
//   * Reviews only from people who really contacted the seller.
//   * Vyapora never handles money. Buyers pay sellers directly.
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";
import { config } from "../config.js";
import { redis } from "../redis/client.js";
import { createNotification } from "./notificationsService.js";
import { areBlockedEitherDirection } from "./privacyService.js";
import { createMatchConversation } from "./conversationsService.js";
import { deleteS3ObjectForMediaUrl, extractS3KeyFromUrl } from "./s3Client.js";
import { moderateImage } from "./loveModeration.js";
import { getCognitoVerificationStatus } from "./cognitoAdminService.js";
import { logError, logAudit } from "../logger.js";
import { findBannedWord, AUTO_HIDE_REPORTS } from "./vyaporaCatalog.js";
import { validateListingTaxonomy, requireCategory, categoriesMatching, searchTerms, TaxonomyError, type ListingType } from "./vyaporaTaxonomy.js";
import { canonicalState, canonicalDistrict, key as placeKey } from "./geoService.js";

/** One spelling for every place: "andhrapradesh" → "Andhra Pradesh", "spsr nellore" → "Nellore". */
const st = (s: string | null | undefined) => canonicalState(clean(s, 60)).slice(0, 60);
const dt = (d: string | null | undefined, state: string | null | undefined) => canonicalDistrict(clean(d, 60), canonicalState(state || "")).slice(0, 60);
/** SQL expression that compares place names ignoring spaces, dots and case. */
const pk = (col: string) => `regexp_replace(lower(${col}), '[^a-z]', '', 'g')`;
const placeParam = (v: string, kind: "state" | "district", state?: string) => placeKey(kind === "state" ? canonicalState(v) : canonicalDistrict(v, state));

export const MAX_PHOTOS = 8;
export const LIMITS = { listingsPerDay: 30, enquiriesPerDay: 40, requirementsPerDay: 10, quotesPerDay: 60, groupBuysPerDay: 5 };

export interface VyPhoto { id: string; url: string; status: "pending" | "approved" | "rejected"; reason?: string }
/** 3D round V1: a 360° spin — frames of the item turning, each checked like a photo. */
export interface VySpin { status: "pending" | "approved" | "rejected"; frames: VyPhoto[] }

export class VyaporaError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}
const fail = (status: number, message: string, code?: string): never => {
  throw new VyaporaError(status, message, code);
};

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const clean = (s: unknown, max: number) => String(s ?? "").trim().slice(0, max);

/** Today's date in India (YYYY-MM-DD). Vyapora dates (deadlines, "needed by") follow India time. */
export function todayIndia(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
/** A DATE column as plain "YYYY-MM-DD", so phones in any time zone show the same day. */
const ymd = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
  return String(v).slice(0, 10);
};
const audit = (action: string, actorUserId: string, meta: Record<string, unknown> = {}) => logAudit(`vyapora_${action}`, { actorUserId, ...meta }, true);

function assertAllowed(...texts: string[]) {
  const w = findBannedWord(...texts);
  if (w) fail(400, `"${w}" can't be sold or requested on Vyapora.`, "BANNED_ITEM");
}

async function countSince(table: string, col: string, userId: string): Promise<number> {
  const r = await pool.query<{ n: string }>(`SELECT count(*) n FROM ${table} WHERE ${col} = $1 AND created_at > now() - interval '24 hours'`, [userId]);
  return Number(r.rows[0].n);
}

async function assertNotBlocked(a: string, b: string) {
  if (await areBlockedEitherDirection(a, b)) fail(404, "Not found.");
}

// ---------------------------------------------------------------- shops

export interface ShopInput {
  name: string;
  sellerType: string;
  about?: string;
  phone?: string | null;
  showPhone?: boolean;
  state?: string;
  district?: string;
  village?: string;
  pincode?: string;
  languages?: string[];
}

interface ShopRow {
  user_id: string; name: string; seller_type: string; about: string; phone: string | null; show_phone: boolean;
  state: string; district: string; village: string; pincode: string; languages: string[]; verified: boolean; status: string; created_at: string;
  public_id: string;
}

async function checkVerified(userId: string): Promise<boolean> {
  try {
    const s = await getCognitoVerificationStatus(userId);
    return !!s && (s.emailVerified || s.phoneVerified);
  } catch (err) {
    logError("Vyapora verification check failed", { message: err instanceof Error ? err.message : String(err) });
    return false;
  }
}

export async function upsertShop(userId: string, input: ShopInput) {
  assertAllowed(input.name, input.about || "");
  const verified = await checkVerified(userId);
  const phone = input.phone ? input.phone.replace(/[^\d+]/g, "").slice(0, 15) : null;
  await pool.query(
    `INSERT INTO vyapora_shops (user_id, name, seller_type, about, phone, show_phone, state, district, village, pincode, languages, verified)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     ON CONFLICT (user_id) DO UPDATE SET name=$2, seller_type=$3, about=$4, phone=$5, show_phone=$6, state=$7, district=$8, village=$9, pincode=$10, languages=$11, verified=$12, updated_at=now()`,
    [userId, clean(input.name, 80), input.sellerType, clean(input.about, 1000), phone, !!input.showPhone && !!phone,
      st(input.state), dt(input.district, input.state), clean(input.village, 80), clean(input.pincode, 6), (input.languages || []).slice(0, 8), verified],
  );
  audit("shop_saved", userId);
  return getMyShop(userId);
}

async function loadShop(userId: string): Promise<ShopRow | undefined> {
  return (await pool.query<ShopRow>(`SELECT * FROM vyapora_shops WHERE user_id = $1`, [userId])).rows[0];
}

async function ratingsFor(sellerIds: string[]): Promise<Map<string, { avg: number; count: number }>> {
  const out = new Map<string, { avg: number; count: number }>();
  if (!sellerIds.length) return out;
  const r = await pool.query<{ seller_id: string; avg: string; n: string }>(
    `SELECT seller_id, avg(rating) avg, count(*) n FROM vyapora_reviews WHERE seller_id = ANY($1) AND NOT hidden GROUP BY seller_id`, [sellerIds]);
  for (const row of r.rows) out.set(row.seller_id, { avg: Math.round(Number(row.avg) * 10) / 10, count: Number(row.n) });
  return out;
}

function shopCard(s: ShopRow, user: { username: string | null; avatar_url: string | null } | undefined, rating: { avg: number; count: number } | undefined, viewerIsOwner: boolean) {
  return {
    // VYA-B03: the shop's own public id, never the owner's account id.
    shopId: s.public_id,
    isMine: viewerIsOwner,
    name: s.name,
    sellerType: s.seller_type,
    about: s.about,
    phone: s.show_phone || viewerIsOwner ? s.phone : null,
    showPhone: s.show_phone,
    state: s.state,
    district: s.district,
    village: s.village,
    pincode: viewerIsOwner ? s.pincode : undefined,
    languages: s.languages,
    verified: s.verified,
    memberSince: s.created_at,
    username: user?.username ?? null,
    avatarUrl: user?.avatar_url ?? null,
    rating: rating ? rating.avg : null,
    ratingCount: rating ? rating.count : 0,
  };
}
export type ShopCard = ReturnType<typeof shopCard>;

async function usersById(ids: string[]) {
  if (!ids.length) return new Map<string, { username: string | null; avatar_url: string | null; display_name: string | null }>();
  const r = await pool.query<{ user_id: string; username: string | null; avatar_url: string | null; display_name: string | null }>(
    `SELECT user_id, username, avatar_url, display_name FROM users WHERE user_id = ANY($1)`, [ids]);
  return new Map(r.rows.map((u) => [u.user_id, u]));
}

export async function getMyShop(userId: string) {
  const s = await loadShop(userId);
  if (!s) return null;
  const [u, r] = await Promise.all([usersById([userId]), ratingsFor([userId])]);
  return shopCard(s, u.get(userId), r.get(userId), true);
}

/** Turns a shop's public id into its owner (404 when there is no such shop). */
export async function resolveShop(shopId: string): Promise<string> {
  const r = await pool.query<{ user_id: string }>(`SELECT user_id FROM vyapora_shops WHERE public_id = $1`, [shopId]);
  if (!r.rows[0]) fail(404, "Shop not found.");
  return r.rows[0].user_id;
}

export async function getShop(viewerId: string, sellerId: string) {
  const s = await loadShop(sellerId);
  if (!s || s.status !== "active") fail(404, "Shop not found.");
  await assertNotBlocked(viewerId, sellerId);
  const [u, r] = await Promise.all([usersById([sellerId]), ratingsFor([sellerId])]);
  const listings = await searchListings(viewerId, { sellerId, limit: 60 });
  const reviews = await listReviews(sellerId, viewerId);
  return { shop: shopCard(s!, u.get(sellerId), r.get(sellerId), viewerId === sellerId), listings: listings.items, reviews };
}

// ---------------------------------------------------------------- listings

export interface ListingInput {
  kind?: "product" | "service";
  category: string;
  /** b2b (wholesale) / b2c (retail) / rental / service — must be allowed by the category */
  listingType?: ListingType | null;
  subcategory?: string | null;
  /** category-specific details, e.g. { brand: "Mahindra", horsepower: 45 } */
  attributes?: Record<string, string | number | null> | null;
  title: string;
  description?: string;
  photoUrls?: string[];
  unit: string;
  retailPricePaise?: number | null;
  bulkPricePaise?: number | null;
  bulkMinQty?: number | null;
  minOrderQty?: number;
  availableQty?: number | null;
  state?: string;
  district?: string;
  village?: string;
  pincode?: string;
}

interface ListingRow {
  id: string; seller_id: string; kind: string; category: string; listing_type: ListingType; subcategory: string | null; attributes: Record<string, string | number>; title: string; description: string; photos: VyPhoto[]; unit: string;
  retail_price_paise: string | null; bulk_price_paise: string | null; bulk_min_qty: string | null; min_order_qty: string; available_qty: string | null;
  state: string; district: string; village: string; pincode: string; status: string; views: number; created_at: string; updated_at: string;
  /** 3D round V1. */
  spin?: VySpin | null;
}

function isOwnMedia(url: string, userId: string): boolean {
  // VYA-B24: without S3 settings, only a dev or test server accepts any link.
  if (!config.s3) return process.env.NODE_ENV !== "production";
  const key = extractS3KeyFromUrl(url);
  return !!key && key.startsWith(`vyapora-media/${userId}/`);
}

async function moderatePhotos(userId: string, urls: string[], existing: VyPhoto[]): Promise<VyPhoto[]> {
  const out: VyPhoto[] = [];
  for (const url of urls.slice(0, MAX_PHOTOS)) {
    const prev = existing.find((p) => p.url === url);
    if (prev && prev.status !== "pending") { out.push(prev); continue; }
    if (!isOwnMedia(url, userId)) fail(400, "Upload photos from the app.");
    const res = await moderateImage(url);
    const p: VyPhoto = { id: prev?.id || globalThis.crypto.randomUUID(), url, status: res.status };
    if (res.status !== "approved") p.reason = (res as { reason: string }).reason;
    if (res.status === "rejected") await deleteS3ObjectForMediaUrl(url).catch(() => {});
    out.push(p);
  }
  return out;
}

/** Turns a catalogue problem ("this category doesn't allow rentals") into a normal 400. */
async function tax<T>(p: Promise<T>): Promise<T> {
  try { return await p; } catch (e) {
    if (e instanceof TaxonomyError) fail(400, e.message, "BAD_CATEGORY");
    throw e;
  }
  return undefined as never;
}

async function validateListing(input: ListingInput) {
  const cat = await tax(validateListingTaxonomy(input));
  assertAllowed(input.title, input.description || "");
  if (input.retailPricePaise == null && input.bulkPricePaise == null) {
    // Price on request is allowed, but say so honestly in the app.
  }
  if (input.bulkPricePaise != null && input.retailPricePaise != null && input.bulkPricePaise > input.retailPricePaise) {
    fail(400, "Bulk price should not be more than the single price.");
  }
  return cat;
}

export async function createListing(userId: string, input: ListingInput) {
  const shop = await loadShop(userId);
  if (!shop) fail(400, "Set up your shop first.", "NO_SHOP");
  if (shop!.status !== "active") fail(403, "Your shop is suspended. Contact support.");
  const cat = await validateListing(input);
  if ((await countSince("vyapora_listings", "seller_id", userId)) >= LIMITS.listingsPerDay) fail(429, `You can add up to ${LIMITS.listingsPerDay} listings a day.`);
  const photos = await moderatePhotos(userId, input.photoUrls || [], []);
  const r = await pool.query<{ id: string }>(
    `INSERT INTO vyapora_listings (seller_id, kind, category, title, description, photos, unit, retail_price_paise, bulk_price_paise, bulk_min_qty, min_order_qty, available_qty, state, district, village, pincode, listing_type, subcategory, attributes)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb) RETURNING id`,
    [userId, cat.kind, cat.cat.id, clean(input.title, 100), clean(input.description, 2000), JSON.stringify(photos), input.unit,
      input.retailPricePaise ?? null, input.bulkPricePaise ?? null, input.bulkMinQty ?? null, input.minOrderQty ?? 1, input.availableQty ?? null,
      st(input.state || shop!.state), dt(input.district || shop!.district, input.state || shop!.state), clean(input.village || shop!.village, 80), clean(input.pincode || shop!.pincode, 6),
      cat.listingType, cat.subcategory, JSON.stringify(cat.attributes)],
  );
  audit("listing_created", userId, { listingId: r.rows[0].id });
  return getListing(userId, r.rows[0].id);
}

async function ownListing(userId: string, id: string): Promise<ListingRow> {
  const r = await pool.query<ListingRow>(`SELECT * FROM vyapora_listings WHERE id = $1 AND seller_id = $2 AND status <> 'removed'`, [id, userId]);
  if (!r.rows[0]) fail(404, "Listing not found.");
  return r.rows[0];
}

export async function updateListing(userId: string, id: string, input: ListingInput) {
  const row = await ownListing(userId, id);
  const cat = await validateListing(input);
  const photos = await moderatePhotos(userId, input.photoUrls || [], row.photos);
  for (const old of row.photos) if (!photos.some((p) => p.url === old.url)) await deleteS3ObjectForMediaUrl(old.url).catch(() => {});
  await pool.query(
    `UPDATE vyapora_listings SET kind=$3, category=$4, title=$5, description=$6, photos=$7::jsonb, unit=$8, retail_price_paise=$9, bulk_price_paise=$10,
       bulk_min_qty=$11, min_order_qty=$12, available_qty=$13, state=COALESCE(NULLIF($14,''), state), district=COALESCE(NULLIF($15,''), district),
       village=COALESCE(NULLIF($16,''), village), pincode=COALESCE(NULLIF($17,''), pincode),
       listing_type=$18, subcategory=$19, attributes=$20::jsonb, updated_at=now()
     WHERE id=$1 AND seller_id=$2`,
    [id, userId, cat.kind, cat.cat.id, clean(input.title, 100), clean(input.description, 2000), JSON.stringify(photos), input.unit,
      input.retailPricePaise ?? null, input.bulkPricePaise ?? null, input.bulkMinQty ?? null, input.minOrderQty ?? 1, input.availableQty ?? null,
      st(input.state), dt(input.district, input.state), clean(input.village, 80), clean(input.pincode, 6),
      cat.listingType, cat.subcategory, JSON.stringify(cat.attributes)],
  );
  audit("listing_updated", userId, { listingId: id });
  return getListing(userId, id);
}

export async function setListingStatus(userId: string, id: string, status: "active" | "paused" | "sold_out") {
  const row = await ownListing(userId, id);
  if (row.status === "hidden") fail(403, "This listing is hidden while our team reviews reports about it.");
  await pool.query(`UPDATE vyapora_listings SET status=$3, updated_at=now() WHERE id=$1 AND seller_id=$2`, [id, userId, status]);
  audit("listing_status", userId, { listingId: id, status });
  return getListing(userId, id);
}

export async function deleteListing(userId: string, id: string) {
  const row = await ownListing(userId, id);
  await pool.query(`UPDATE vyapora_listings SET status='removed', photos='[]'::jsonb, spin=NULL, updated_at=now() WHERE id=$1`, [id]);
  for (const p of row.photos) await deleteS3ObjectForMediaUrl(p.url).catch(() => {});
  for (const f of row.spin?.frames ?? []) await deleteS3ObjectForMediaUrl(f.url).catch(() => {});
  audit("listing_deleted", userId, { listingId: id });
}

function listingView(l: ListingRow, viewerId: string, shop?: ShopCard, saved?: boolean, extra?: { enquiries?: number }) {
  const own = l.seller_id === viewerId;
  return {
    id: l.id,
    shopId: shop?.shopId ?? null,
    kind: l.kind,
    category: l.category,
    listingType: l.listing_type,
    subcategory: l.subcategory,
    attributes: l.attributes || {},
    title: l.title,
    description: l.description,
    photos: own ? l.photos : l.photos.filter((p) => p.status === "approved").map((p) => ({ id: p.id, url: p.url, status: p.status })),
    // 3D round V1: the seller sees their spin's check status; buyers only see a fully approved spin.
    spin: spinView(l.spin ?? null, own),
    unit: l.unit,
    retailPricePaise: num(l.retail_price_paise),
    bulkPricePaise: num(l.bulk_price_paise),
    bulkMinQty: num(l.bulk_min_qty),
    minOrderQty: Number(l.min_order_qty),
    availableQty: num(l.available_qty),
    state: l.state,
    district: l.district,
    village: l.village,
    status: l.status,
    views: own ? l.views : undefined,
    enquiries: own ? extra?.enquiries ?? 0 : undefined,
    createdAt: l.created_at,
    updatedAt: l.updated_at,
    shop,
    saved: !!saved,
    isMine: own,
  };
}
export type ListingView = ReturnType<typeof listingView>;

async function decorate(viewerId: string, rows: ListingRow[]): Promise<ListingView[]> {
  const sellerIds = [...new Set(rows.map((r) => r.seller_id))];
  const [shops, users, ratings, saved, enq] = await Promise.all([
    sellerIds.length ? pool.query<ShopRow>(`SELECT * FROM vyapora_shops WHERE user_id = ANY($1)`, [sellerIds]) : Promise.resolve({ rows: [] as ShopRow[] }),
    usersById(sellerIds),
    ratingsFor(sellerIds),
    rows.length ? pool.query<{ listing_id: string }>(`SELECT listing_id FROM vyapora_saved WHERE user_id=$1 AND listing_id = ANY($2)`, [viewerId, rows.map((r) => r.id)]) : Promise.resolve({ rows: [] as { listing_id: string }[] }),
    rows.some((r) => r.seller_id === viewerId)
      ? pool.query<{ listing_id: string; n: string }>(`SELECT listing_id, count(*) n FROM vyapora_enquiries WHERE seller_id=$1 GROUP BY listing_id`, [viewerId])
      : Promise.resolve({ rows: [] as { listing_id: string; n: string }[] }),
  ]);
  const shopBy = new Map(shops.rows.map((s) => [s.user_id, shopCard(s, users.get(s.user_id), ratings.get(s.user_id), s.user_id === viewerId)]));
  const savedSet = new Set(saved.rows.map((s) => s.listing_id));
  const enqBy = new Map(enq.rows.map((e) => [e.listing_id, Number(e.n)]));
  return rows.map((r) => listingView(r, viewerId, shopBy.get(r.seller_id), savedSet.has(r.id), { enquiries: enqBy.get(r.id) }));
}

export async function getListing(viewerId: string, id: string) {
  const r = await pool.query<ListingRow>(`SELECT * FROM vyapora_listings WHERE id = $1 AND status <> 'removed'`, [id]);
  const l = r.rows[0];
  if (!l) fail(404, "Listing not found.");
  const own = l!.seller_id === viewerId;
  if (!own) {
    if (!["active", "sold_out"].includes(l!.status)) fail(404, "Listing not found.");
    await assertNotBlocked(viewerId, l!.seller_id);
    const shop = await loadShop(l!.seller_id);
    if (!shop || shop.status !== "active") fail(404, "Listing not found.");
    // VYA-B15: one view per person per listing per day, so reopening it
    // (or calling the API in a loop) doesn't inflate the count.
    const fresh = await redis.set(`vy:view:${id}:${viewerId}`, "1", "EX", 86400, "NX").catch(() => "OK");
    if (fresh) await pool.query(`UPDATE vyapora_listings SET views = views + 1 WHERE id = $1`, [id]);
  }
  return (await decorate(viewerId, [l!]))[0];
}

export interface SearchInput {
  q?: string;
  category?: string;
  subcategory?: string;
  listingType?: ListingType;
  /** Plain browsing (no search / category): leave out categories this buyer hid. */
  personal?: boolean;
  kind?: "product" | "service";
  state?: string;
  district?: string;
  sellerId?: string;
  sort?: "nearby" | "newest" | "price_low" | "price_high";
  near?: { state?: string; district?: string; pincode?: string };
  savedOnly?: boolean;
  limit?: number;
  offset?: number;
}

export async function searchListings(viewerId: string, s: SearchInput) {
  const where: string[] = [
    `s.status = 'active'`,
    `NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = $1 AND b.blocked_id = l.seller_id) OR (b.blocker_id = l.seller_id AND b.blocked_id = $1))`,
  ];
  const params: unknown[] = [viewerId];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  if (s.sellerId) {
    where.push(`l.seller_id = ${p(s.sellerId)}`);
    where.push(s.sellerId === viewerId ? `l.status <> 'removed'` : `l.status IN ('active', 'sold_out')`);
  } else {
    where.push(`l.status = 'active'`);
  }
  if (s.q) {
    // Improvements round 10 (VYA-I08): Roman spellings ("tamatar") also
    // search their English word, and the Hindi nukta is ignored in titles.
    const terms = searchTerms(s.q);
    const likes = terms.map((t) => p(`%${t.replace(/[%_\\]/g, (c) => `\\${c}`)}%`));
    const titleNoNukta = `translate(l.title, U&'\\093C\\09BC\\0A3C\\0ABC\\0B3C', '')`;
    const extra = likes.map((lk) => `${titleNoNukta} ILIKE ${lk} OR l.description ILIKE ${lk}`).join(" OR ");
    const like = p(`%${s.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
    // "టమాటా", "टमाटर" and "tomato" all find tomato listings: category / sub-category
    // names match in every language, not just the seller's own title.
    const m = await categoriesMatching(s.q);
    const byCat = m.categories.length ? ` OR l.category = ANY(${p(m.categories)})` : "";
    const bySub = m.subs.length ? ` OR l.subcategory = ANY(${p(m.subs)})` : "";
    where.push(`(l.title ILIKE ${like} OR l.description ILIKE ${like} OR s.name ILIKE ${like} OR l.village ILIKE ${like} OR l.district ILIKE ${like} OR ${extra}${byCat}${bySub})`);
  }
  if (s.category) where.push(`l.category = ${p(s.category)}`);
  if (s.subcategory) where.push(`l.subcategory = ${p(s.subcategory)}`);
  if (s.listingType) where.push(`l.listing_type = ${p(s.listingType)}`);
  if (s.personal && !s.q && !s.category && !s.sellerId && !s.savedOnly) {
    where.push(`NOT EXISTS (SELECT 1 FROM vyapora_category_prefs cp WHERE cp.user_id = $1 AND cp.role = 'buyer' AND cp.category_id = l.category AND NOT cp.visible)`);
  }
  if (s.kind) where.push(`l.kind = ${p(s.kind)}`);
  if (s.state) where.push(`${pk("l.state")} = ${p(placeParam(s.state, "state"))}`);
  if (s.district) where.push(`${pk("l.district")} = ${p(placeParam(s.district, "district", s.state))}`);
  if (s.savedOnly) where.push(`EXISTS (SELECT 1 FROM vyapora_saved sv WHERE sv.user_id = $1 AND sv.listing_id = l.id)`);
  let order = "l.created_at DESC";
  if (s.sort === "price_low") order = "COALESCE(l.bulk_price_paise, l.retail_price_paise) ASC NULLS LAST, l.created_at DESC";
  if (s.sort === "price_high") order = "COALESCE(l.retail_price_paise, l.bulk_price_paise) DESC NULLS LAST, l.created_at DESC";
  if (s.sort === "nearby" || (!s.sort && s.near)) {
    const pin = p((s.near?.pincode || "").slice(0, 3));
    const dist = p(s.near?.district ? placeParam(s.near.district, "district", s.near.state) : "");
    const nst = p(s.near?.state ? placeParam(s.near.state, "state") : "");
    order = `(CASE WHEN ${dist} <> '' AND ${pk("l.district")} = ${dist} THEN 0 WHEN ${pin} <> '' AND left(l.pincode, 3) = ${pin} THEN 1 WHEN ${nst} <> '' AND ${pk("l.state")} = ${nst} THEN 2 ELSE 3 END), l.created_at DESC`;
  }
  const limit = Math.min(60, Math.max(1, s.limit || 30));
  const offset = Math.max(0, s.offset || 0);
  const r = await pool.query<ListingRow>(
    `SELECT l.* FROM vyapora_listings l JOIN vyapora_shops s ON s.user_id = l.seller_id
     WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ${limit + 1} OFFSET ${offset}`,
    params,
  );
  const more = r.rows.length > limit;
  return { items: await decorate(viewerId, r.rows.slice(0, limit)), more };
}

/** Retry photos still "pending" (the check was down). Called when the seller opens My shop. */
export async function retryPendingPhotos(userId: string) {
  const r = await pool.query<ListingRow>(`SELECT * FROM vyapora_listings WHERE seller_id = $1 AND photos @> '[{"status":"pending"}]'::jsonb`, [userId]);
  for (const l of r.rows) {
    const photos = await moderatePhotos(userId, l.photos.filter((p) => p.status !== "rejected").map((p) => p.url), l.photos);
    await pool.query(`UPDATE vyapora_listings SET photos = $2::jsonb WHERE id = $1`, [l.id, JSON.stringify(photos)]);
  }
  // 3D round V1: spins still waiting on the check.
  if (config.vyaporaSpin.enabled) {
    const s = await pool.query<ListingRow>(`SELECT * FROM vyapora_listings WHERE seller_id = $1 AND status <> 'removed' AND spin->>'status' = 'pending'`, [userId]);
    for (const l of s.rows) {
      const spin = await checkSpinFrames(userId, (l.spin?.frames ?? []).map((f) => f.url), l.spin?.frames ?? []);
      await pool.query(`UPDATE vyapora_listings SET spin = $2::jsonb WHERE id = $1`, [l.id, JSON.stringify(spin)]);
    }
  }
}

// ---------------------------------------------------------------- 360° spin (3D round V1)

/** The spin's overall state: approved only when every frame passed; rejected if any frame failed. */
export function spinStatus(frames: VyPhoto[]): VySpin["status"] {
  if (frames.some((f) => f.status === "rejected")) return "rejected";
  if (frames.length > 0 && frames.every((f) => f.status === "approved")) return "approved";
  return "pending";
}

function spinView(spin: VySpin | null, own: boolean) {
  if (!spin) return null;
  if (own) return { status: spin.status, frames: spin.frames.map((f) => ({ id: f.id, url: f.url, status: f.status, ...(f.reason ? { reason: f.reason } : {}) })) };
  if (spin.status !== "approved") return null;
  return { status: "approved" as const, frames: spin.frames.map((f) => ({ id: f.id, url: f.url, status: f.status })) };
}

/** Checks each frame like a listing photo. If any frame is refused, the whole spin is dropped (frames deleted). */
async function checkSpinFrames(userId: string, urls: string[], existing: VyPhoto[]): Promise<VySpin> {
  const frames: VyPhoto[] = [];
  for (const url of urls.slice(0, config.vyaporaSpin.maxFrames)) {
    const prev = existing.find((p) => p.url === url);
    if (prev && prev.status !== "pending") { frames.push(prev); continue; }
    if (!isOwnMedia(url, userId)) fail(400, "Upload the spin from the app.");
    const res = await moderateImage(url);
    const f: VyPhoto = { id: prev?.id || globalThis.crypto.randomUUID(), url, status: res.status };
    if (res.status !== "approved") f.reason = (res as { reason: string }).reason;
    frames.push(f);
    if (res.status === "rejected") break;
  }
  const status = spinStatus(frames);
  if (status === "rejected") {
    for (const u of urls) await deleteS3ObjectForMediaUrl(u).catch(() => {});
    return { status, frames: frames.filter((f) => f.status === "rejected").map((f) => ({ ...f, url: "" })) };
  }
  return { status, frames };
}

/** PUT /vyapora/listings/:id/spin — adds or replaces the listing's spin. */
export async function setListingSpin(userId: string, id: string, frameUrls: string[]) {
  if (!config.vyaporaSpin.enabled) fail(404, "360° spin isn't available yet.", "SPIN_OFF");
  const row = await ownListing(userId, id);
  const urls = Array.from(new Set(frameUrls));
  const { minFrames, maxFrames } = config.vyaporaSpin;
  if (urls.length < minFrames || urls.length > maxFrames) fail(400, `A spin needs ${minFrames} to ${maxFrames} frames.`);
  const spin = await checkSpinFrames(userId, urls, row.spin?.frames ?? []);
  for (const old of row.spin?.frames ?? []) if (old.url && !urls.includes(old.url)) await deleteS3ObjectForMediaUrl(old.url).catch(() => {});
  await pool.query(`UPDATE vyapora_listings SET spin = $3::jsonb, updated_at = now() WHERE id = $1 AND seller_id = $2`, [id, userId, JSON.stringify(spin)]);
  audit("listing_spin_set", userId, { listingId: id, frames: urls.length, status: spin.status });
  return getListing(userId, id);
}

/** DELETE /vyapora/listings/:id/spin */
export async function removeListingSpin(userId: string, id: string) {
  const row = await ownListing(userId, id);
  await pool.query(`UPDATE vyapora_listings SET spin = NULL, updated_at = now() WHERE id = $1 AND seller_id = $2`, [id, userId]);
  for (const f of row.spin?.frames ?? []) if (f.url) await deleteS3ObjectForMediaUrl(f.url).catch(() => {});
  audit("listing_spin_removed", userId, { listingId: id });
  return getListing(userId, id);
}

// ---------------------------------------------------------------- enquiries (leads)

export async function createEnquiry(buyerId: string, listingId: string, input: { quantity?: number | null; message: string }) {
  const l = (await pool.query<ListingRow>(`SELECT * FROM vyapora_listings WHERE id = $1 AND status = 'active'`, [listingId])).rows[0];
  if (!l) fail(404, "This listing isn't available any more.");
  if (l!.seller_id === buyerId) fail(400, "This is your own listing.");
  await assertNotBlocked(buyerId, l!.seller_id);
  // VYA-B16: a second enquiry on the same listing within a day reuses the first
  // one (no second notice to the seller). The app says so and opens the chat,
  // where the buyer's new words are sent as an ordinary message.
  const recent = await pool.query<{ id: string; conversation_id: string }>(
    `SELECT id, conversation_id FROM vyapora_enquiries WHERE listing_id=$1 AND buyer_id=$2 AND created_at > now() - interval '24 hours'`, [listingId, buyerId]);
  if (recent.rows[0]) return { id: recent.rows[0].id, conversationId: recent.rows[0].conversation_id, already: true };
  assertAllowed(input.message);
  if ((await countSince("vyapora_enquiries", "buyer_id", buyerId)) >= LIMITS.enquiriesPerDay) fail(429, "You've sent a lot of enquiries today. Try again tomorrow.");
  const conversationId = await createMatchConversation(buyerId, l!.seller_id);
  const r = await pool.query<{ id: string }>(
    `INSERT INTO vyapora_enquiries (listing_id, buyer_id, seller_id, quantity, message, conversation_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [listingId, buyerId, l!.seller_id, input.quantity ?? null, clean(input.message, 1000), conversationId]);
  await createNotification({
    recipientUserId: l!.seller_id, actorUserId: buyerId, type: "vyapora_enquiry", contentType: "vyapora_listing", contentId: listingId,
    metadata: { listingId, title: l!.title, quantity: input.quantity ?? null, unit: l!.unit, conversationId },
  }).catch(() => {});
  audit("enquiry_sent", buyerId, { listingId, enquiryId: r.rows[0].id });
  return { id: r.rows[0].id, conversationId, already: false };
}

export async function listEnquiries(userId: string, role: "seller" | "buyer") {
  const col = role === "seller" ? "seller_id" : "buyer_id";
  const r = await pool.query<{ id: string; listing_id: string; buyer_id: string; seller_id: string; quantity: string | null; message: string; status: string; conversation_id: string; created_at: string; title: string; unit: string; photos: VyPhoto[] }>(
    `SELECT e.*, l.title, l.unit, l.photos FROM vyapora_enquiries e JOIN vyapora_listings l ON l.id = e.listing_id
     WHERE e.${col} = $1
       AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = e.buyer_id AND b.blocked_id = e.seller_id) OR (b.blocker_id = e.seller_id AND b.blocked_id = e.buyer_id))
     ORDER BY e.created_at DESC LIMIT 200`, [userId]);
  const other = r.rows.map((x) => (role === "seller" ? x.buyer_id : x.seller_id));
  const users = await usersById([...new Set(other)]);
  const shops = other.length ? (await pool.query<ShopRow>(`SELECT * FROM vyapora_shops WHERE user_id = ANY($1)`, [[...new Set(other)]])).rows : [];
  return r.rows.map((x, i) => {
    const u = users.get(other[i]);
    const shop = shops.find((s) => s.user_id === other[i]);
    return {
      id: x.id, listingId: x.listing_id, listingTitle: x.title, unit: x.unit,
      photo: x.photos.find((p) => p.status === "approved")?.url ?? null,
      quantity: num(x.quantity), message: x.message, status: x.status, conversationId: x.conversation_id, createdAt: x.created_at,
      person: { shopId: shop?.status === "active" ? shop.public_id : null, name: (role === "buyer" ? shop?.name : null) || u?.display_name || u?.username || "SkrimChat user", username: u?.username ?? null, avatarUrl: u?.avatar_url ?? null },
    };
  });
}

/**
 * VYA-B28: a lead moves forward (new → replied → closed); a closed lead can
 * be reopened as replied. Going back to "new" isn't allowed.
 */
const LEAD_MOVES: Record<string, string[]> = { new: ["replied", "closed"], replied: ["closed"], closed: ["replied"] };
export async function setEnquiryStatus(sellerId: string, id: string, status: "new" | "replied" | "closed") {
  const cur = (await pool.query<{ status: string }>(`SELECT status FROM vyapora_enquiries WHERE id=$1 AND seller_id=$2`, [id, sellerId])).rows[0];
  if (!cur) fail(404, "Enquiry not found.");
  if (cur!.status === status) return;
  if (!(LEAD_MOVES[cur!.status] || []).includes(status)) fail(400, "This lead can't go back to that step.");
  const r = await pool.query(`UPDATE vyapora_enquiries SET status=$3 WHERE id=$1 AND seller_id=$2 AND status=$4`, [id, sellerId, status, cur!.status]);
  if (!r.rowCount) fail(409, "This lead just changed. Refresh and try again.");
  audit("enquiry_status", sellerId, { enquiryId: id, status });
}

// ---------------------------------------------------------------- requirements (buyer RFQ) & quotes

export interface RequirementInput {
  category: string;
  title: string;
  details?: string;
  quantity: number;
  unit: string;
  targetPricePaise?: number | null;
  state?: string;
  district?: string;
  neededBy?: string | null;
}

interface ReqRow { id: string; buyer_id: string; category: string; title: string; details: string; quantity: string; unit: string; target_price_paise: string | null; state: string; district: string; needed_by: string | null; status: string; created_at: string }

function reqView(r: ReqRow, viewerId: string, buyer?: { name: string; avatarUrl: string | null; username: string | null }, extra?: { quotes?: number; myQuote?: unknown }) {
  return {
    id: r.id, category: r.category, title: r.title, details: r.details, quantity: Number(r.quantity), unit: r.unit,
    targetPricePaise: num(r.target_price_paise), state: r.state, district: r.district, neededBy: ymd(r.needed_by), status: r.status, createdAt: r.created_at,
    isMine: r.buyer_id === viewerId, buyer, quoteCount: extra?.quotes ?? 0, myQuote: extra?.myQuote ?? null,
  };
}

export async function createRequirement(userId: string, input: RequirementInput) {
  await tax(requireCategory(input.category));
  assertAllowed(input.title, input.details || "");
  if ((await countSince("vyapora_requirements", "buyer_id", userId)) >= LIMITS.requirementsPerDay) fail(429, `You can post up to ${LIMITS.requirementsPerDay} requirements a day.`);
  const shop = await loadShop(userId);
  const r = await pool.query<ReqRow>(
    `INSERT INTO vyapora_requirements (buyer_id, category, title, details, quantity, unit, target_price_paise, state, district, needed_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [userId, input.category, clean(input.title, 100), clean(input.details, 1000), input.quantity, input.unit, input.targetPricePaise ?? null,
      st(input.state || shop?.state), dt(input.district || shop?.district, input.state || shop?.state), input.neededBy || null]);
  const req = r.rows[0];
  audit("requirement_created", userId, { requirementId: req.id });
  // Tell up to 50 sellers in the same district who sell this category.
  const sellers = await pool.query<{ seller_id: string }>(
    `SELECT DISTINCT l.seller_id FROM vyapora_listings l JOIN vyapora_shops s ON s.user_id = l.seller_id
     WHERE l.status = 'active' AND s.status = 'active' AND l.category = $1 AND l.seller_id <> $2
       AND ($3 = '' OR ${pk("l.district")} = $4)
       AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = $2 AND b.blocked_id = l.seller_id) OR (b.blocker_id = l.seller_id AND b.blocked_id = $2))
     LIMIT 50`, [req.category, userId, req.district, placeKey(req.district)]);
  for (const s of sellers.rows) {
    await createNotification({
      recipientUserId: s.seller_id, actorUserId: userId, type: "vyapora_requirement", contentType: "vyapora_requirement", contentId: req.id,
      metadata: { requirementId: req.id, title: req.title, quantity: Number(req.quantity), unit: req.unit, district: req.district },
    }).catch(() => {});
  }
  return reqView(req, userId, undefined, { quotes: 0 });
}

export async function listRequirements(viewerId: string, f: { mine?: boolean; category?: string; district?: string; state?: string; q?: string; limit?: number }) {
  const where = [
    `NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = $1 AND b.blocked_id = r.buyer_id) OR (b.blocker_id = r.buyer_id AND b.blocked_id = $1))`,
  ];
  const params: unknown[] = [viewerId];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  if (f.mine) where.push(`r.buyer_id = $1 AND r.status <> 'hidden'`);
  else where.push(`r.status = 'open'`, `(r.needed_by IS NULL OR r.needed_by >= current_date)`);
  if (f.category) where.push(`r.category = ${p(f.category)}`);
  if (f.district) where.push(`${pk("r.district")} = ${p(placeParam(f.district, "district", f.state))}`);
  if (f.state) where.push(`${pk("r.state")} = ${p(placeParam(f.state, "state"))}`);
  if (f.q) {
    // Improvements round 10 (VYA-I08): Roman spellings search their English word too.
    const ors = [f.q, ...searchTerms(f.q)].map((t) => `translate(r.title, U&'\\093C\\09BC\\0A3C\\0ABC\\0B3C', '') ILIKE ${p(`%${t.replace(/[%_\\]/g, (c) => `\\${c}`)}%`)}`);
    where.push(`(${ors.join(" OR ")})`);
  }
  const r = await pool.query<ReqRow>(`SELECT r.* FROM vyapora_requirements r WHERE ${where.join(" AND ")} ORDER BY r.created_at DESC LIMIT ${Math.min(100, f.limit || 50)}`, params);
  const ids = r.rows.map((x) => x.id);
  const [counts, mine, users, shops] = await Promise.all([
    ids.length ? pool.query<{ requirement_id: string; n: string }>(`SELECT requirement_id, count(*) n FROM vyapora_quotes WHERE requirement_id = ANY($1) AND status <> 'withdrawn' GROUP BY requirement_id`, [ids]) : Promise.resolve({ rows: [] as { requirement_id: string; n: string }[] }),
    ids.length ? pool.query<{ requirement_id: string; id: string; price_paise: string; status: string }>(`SELECT requirement_id, id, price_paise, status FROM vyapora_quotes WHERE requirement_id = ANY($1) AND seller_id = $2`, [ids, viewerId]) : Promise.resolve({ rows: [] as { requirement_id: string; id: string; price_paise: string; status: string }[] }),
    usersById([...new Set(r.rows.map((x) => x.buyer_id))]),
    r.rows.length ? pool.query<ShopRow>(`SELECT * FROM vyapora_shops WHERE user_id = ANY($1)`, [[...new Set(r.rows.map((x) => x.buyer_id))]]) : Promise.resolve({ rows: [] as ShopRow[] }),
  ]);
  const cBy = new Map(counts.rows.map((c) => [c.requirement_id, Number(c.n)]));
  const mBy = new Map(mine.rows.map((m) => [m.requirement_id, { id: m.id, pricePaise: Number(m.price_paise), status: m.status }]));
  return r.rows.map((x) => {
    const u = users.get(x.buyer_id);
    const s = shops.rows.find((sh) => sh.user_id === x.buyer_id);
    return reqView(x, viewerId, { name: s?.name || u?.display_name || u?.username || "Buyer", avatarUrl: u?.avatar_url ?? null, username: u?.username ?? null }, { quotes: cBy.get(x.id), myQuote: mBy.get(x.id) });
  });
}

export async function closeRequirement(userId: string, id: string) {
  const r = await pool.query(`UPDATE vyapora_requirements SET status='closed' WHERE id=$1 AND buyer_id=$2 AND status='open'`, [id, userId]);
  if (!r.rowCount) fail(404, "Requirement not found.");
  audit("requirement_closed", userId, { requirementId: id });
}

export async function createQuote(sellerId: string, requirementId: string, input: { pricePaise: number; quantity: number; message?: string; validUntil?: string | null }) {
  const req = (await pool.query<ReqRow>(`SELECT * FROM vyapora_requirements WHERE id=$1`, [requirementId])).rows[0];
  if (!req || req.status !== "open") fail(404, "This requirement is closed.");
  if (req!.buyer_id === sellerId) fail(400, "This is your own requirement.");
  const shop = await loadShop(sellerId);
  if (!shop) fail(400, "Set up your shop first to send quotes.", "NO_SHOP");
  if (shop!.status !== "active") fail(403, "Your shop is suspended. Contact support.");
  await assertNotBlocked(sellerId, req!.buyer_id);
  assertAllowed(input.message || "");
  if ((await countSince("vyapora_quotes", "seller_id", sellerId)) >= LIMITS.quotesPerDay) fail(429, "You've sent a lot of quotes today. Try again tomorrow.");
  // VYA-B14 / VYA-B17: a quote the buyer already accepted or declined can't be
  // re-sent (that used to reset it to "sent" and notify the buyer again).
  const prev = (await pool.query<{ status: string }>(`SELECT status FROM vyapora_quotes WHERE requirement_id=$1 AND seller_id=$2`, [requirementId, sellerId])).rows[0];
  if (prev?.status === "accepted") fail(409, "The buyer already accepted your quote.", "QUOTE_ACCEPTED");
  if (prev?.status === "declined") fail(409, "The buyer declined your quote, so it can't be sent again.", "QUOTE_DECLINED");
  const conversationId = await createMatchConversation(sellerId, req!.buyer_id);
  const r = await pool.query<{ id: string }>(
    `INSERT INTO vyapora_quotes (requirement_id, seller_id, price_paise, quantity, message, valid_until, conversation_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (requirement_id, seller_id) DO UPDATE SET price_paise=$3, quantity=$4, message=$5, valid_until=$6, status='sent'
       WHERE vyapora_quotes.status IN ('sent','withdrawn')
     RETURNING id`,
    [requirementId, sellerId, input.pricePaise, input.quantity, clean(input.message, 1000), input.validUntil || null, conversationId]);
  if (!r.rows[0]) fail(409, "This quote can't be changed any more.");
  audit(prev ? "quote_updated" : "quote_sent", sellerId, { requirementId, quoteId: r.rows[0].id });
  // An edit to a quote still waiting for an answer doesn't notify the buyer again.
  if (prev?.status !== "sent") await createNotification({
    recipientUserId: req!.buyer_id, actorUserId: sellerId, type: "vyapora_quote", contentType: "vyapora_requirement", contentId: requirementId,
    metadata: { requirementId, title: req!.title, pricePaise: input.pricePaise, unit: req!.unit, shopName: shop!.name, conversationId },
  }).catch(() => {});
  return { id: r.rows[0].id, conversationId };
}

export async function listQuotes(userId: string, f: { requirementId?: string; mine?: boolean }) {
  let rows;
  if (f.requirementId) {
    const req = (await pool.query<ReqRow>(`SELECT * FROM vyapora_requirements WHERE id=$1 AND buyer_id=$2`, [f.requirementId, userId])).rows[0];
    if (!req) fail(404, "Requirement not found.");
    rows = (await pool.query(`SELECT q.*, r.title, r.unit, r.status requirement_status FROM vyapora_quotes q JOIN vyapora_requirements r ON r.id = q.requirement_id
      WHERE q.requirement_id=$1 AND q.status <> 'withdrawn'
        AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = $2 AND b.blocked_id = q.seller_id) OR (b.blocker_id = q.seller_id AND b.blocked_id = $2))
      ORDER BY q.price_paise ASC`, [f.requirementId, userId])).rows;
  } else {
    rows = (await pool.query(`SELECT q.*, r.title, r.unit, r.status requirement_status FROM vyapora_quotes q JOIN vyapora_requirements r ON r.id = q.requirement_id WHERE q.seller_id=$1 ORDER BY q.created_at DESC LIMIT 200`, [userId])).rows;
  }
  const sellerIds = [...new Set(rows.map((q: any) => q.seller_id as string))];
  const [shops, users, ratings] = await Promise.all([
    sellerIds.length ? pool.query<ShopRow>(`SELECT * FROM vyapora_shops WHERE user_id = ANY($1)`, [sellerIds]) : Promise.resolve({ rows: [] as ShopRow[] }),
    usersById(sellerIds),
    ratingsFor(sellerIds),
  ]);
  const shopBy = new Map(shops.rows.map((s) => [s.user_id, shopCard(s, users.get(s.user_id), ratings.get(s.user_id), s.user_id === userId)]));
  return rows.map((q: any) => ({
    id: q.id, requirementId: q.requirement_id, requirementTitle: q.title, unit: q.unit, pricePaise: Number(q.price_paise), quantity: Number(q.quantity),
    message: q.message, validUntil: ymd(q.valid_until), status: q.status, requirementStatus: q.requirement_status, conversationId: q.conversation_id, createdAt: q.created_at, shop: shopBy.get(q.seller_id),
  }));
}

export async function respondQuote(buyerId: string, quoteId: string, action: "accepted" | "declined") {
  // VYA-B20: accepting one quote closes the requirement and politely declines
  // the other open quotes, all in one step.
  const client = await pool.connect();
  let row: { seller_id: string; requirement_id: string; title: string } | undefined;
  let others: { id: string; seller_id: string }[] = [];
  try {
    await client.query("BEGIN");
    const r = await client.query<{ seller_id: string; requirement_id: string; title: string }>(
      `UPDATE vyapora_quotes q SET status=$3 FROM vyapora_requirements r
       WHERE q.id=$1 AND r.id = q.requirement_id AND r.buyer_id=$2 AND q.status='sent' AND r.status='open'
       RETURNING q.seller_id, q.requirement_id, r.title`, [quoteId, buyerId, action]);
    row = r.rows[0];
    if (!row) { await client.query("ROLLBACK"); fail(404, "Quote not found."); }
    if (action === "accepted") {
      await client.query(`UPDATE vyapora_requirements SET status='closed' WHERE id=$1`, [row!.requirement_id]);
      others = (await client.query<{ id: string; seller_id: string }>(
        `UPDATE vyapora_quotes SET status='declined' WHERE requirement_id=$1 AND id <> $2 AND status='sent' RETURNING id, seller_id`,
        [row!.requirement_id, quoteId])).rows;
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  audit(action === "accepted" ? "quote_accepted" : "quote_declined", buyerId, { quoteId, requirementId: row!.requirement_id, othersDeclined: others.length });
  await createNotification({
    recipientUserId: row!.seller_id, actorUserId: buyerId, type: "vyapora_quote_response", contentType: "vyapora_requirement", contentId: row!.requirement_id,
    metadata: { requirementId: row!.requirement_id, title: row!.title, action },
  }).catch(() => {});
  for (const o of others) {
    await createNotification({
      recipientUserId: o.seller_id, actorUserId: buyerId, type: "vyapora_quote_response", contentType: "vyapora_requirement", contentId: row!.requirement_id,
      metadata: { requirementId: row!.requirement_id, title: row!.title, action: "declined", reason: "another_accepted" },
    }).catch(() => {});
  }
}

export async function withdrawQuote(sellerId: string, quoteId: string) {
  const r = await pool.query(`UPDATE vyapora_quotes SET status='withdrawn' WHERE id=$1 AND seller_id=$2 AND status='sent'`, [quoteId, sellerId]);
  if (!r.rowCount) fail(404, "Quote not found.");
  audit("quote_withdrawn", sellerId, { quoteId });
}

// ---------------------------------------------------------------- reviews

export async function listReviews(sellerId: string, viewerId?: string) {
  const r = await pool.query<{ id: string; reviewer_id: string; rating: number; text: string; created_at: string; seller_reply: string | null; seller_reply_at: string | null; username: string | null; display_name: string | null; avatar_url: string | null }>(
    `SELECT v.*, u.username, u.display_name, u.avatar_url FROM vyapora_reviews v LEFT JOIN users u ON u.user_id = v.reviewer_id
     WHERE v.seller_id=$1 AND NOT v.hidden
       AND ($2::text IS NULL OR NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = $2 AND b.blocked_id = v.reviewer_id) OR (b.blocker_id = v.reviewer_id AND b.blocked_id = $2)))
     ORDER BY v.updated_at DESC LIMIT 50`, [sellerId, viewerId ?? null]);
  // VYA-B03: no reviewer account ids, only the review's own id.
  return r.rows.map((x) => ({
    id: x.id, name: x.display_name || x.username || "Buyer", avatarUrl: x.avatar_url, rating: x.rating, text: x.text, createdAt: x.created_at,
    sellerReply: x.seller_reply, sellerReplyAt: x.seller_reply_at, isMine: !!viewerId && x.reviewer_id === viewerId,
  }));
}

/**
 * VYA-B19: only someone who really dealt with this seller can review: the
 * seller answered their enquiry (or marked it done), they accepted the
 * seller's quote, or their enquiry is at least 2 days old (time to have
 * bought). A one-line enquiry sent a minute ago is no longer enough.
 */
export async function canReview(reviewerId: string, sellerId: string): Promise<boolean> {
  if (reviewerId === sellerId) return false;
  const r = await pool.query(
    `SELECT 1 FROM vyapora_enquiries WHERE buyer_id=$1 AND seller_id=$2 AND (status IN ('replied','closed') OR created_at < now() - interval '2 days')
     UNION ALL SELECT 1 FROM vyapora_quotes q JOIN vyapora_requirements r ON r.id = q.requirement_id WHERE r.buyer_id=$1 AND q.seller_id=$2 AND q.status='accepted'
     LIMIT 1`, [reviewerId, sellerId]);
  return !!r.rowCount;
}

export async function upsertReview(reviewerId: string, sellerId: string, rating: number, text: string) {
  await assertNotBlocked(reviewerId, sellerId);
  if (!(await canReview(reviewerId, sellerId))) fail(403, "You can review a seller once they've answered your enquiry, you've accepted their quote, or 2 days after your enquiry.");
  const w = findBannedWord(text);
  if (w) fail(400, `Please leave "${w}" out of your review.`, "BANNED_WORD");
  const fresh = await pool.query(
    `INSERT INTO vyapora_reviews (reviewer_id, seller_id, rating, text) VALUES ($1,$2,$3,$4)
     ON CONFLICT (reviewer_id, seller_id) DO UPDATE SET rating=$3, text=$4, updated_at=now() RETURNING (xmax = 0) AS inserted`,
    [reviewerId, sellerId, rating, clean(text, 500)]);
  audit("review_saved", reviewerId, { rating });
  if ((fresh.rows[0] as { inserted: boolean }).inserted) {
    await createNotification({ recipientUserId: sellerId, actorUserId: reviewerId, type: "vyapora_review", metadata: { rating } }).catch(() => {});
  }
}

/** VYA-B19: the seller can answer a review once (and edit or clear the answer). */
export async function replyToReview(sellerId: string, reviewId: string, text: string) {
  const t = clean(text, 500);
  const w = findBannedWord(t);
  if (w) fail(400, `Please leave "${w}" out of your reply.`, "BANNED_WORD");
  const r = await pool.query(
    `UPDATE vyapora_reviews SET seller_reply = NULLIF($3, ''), seller_reply_at = CASE WHEN $3 = '' THEN NULL ELSE now() END
     WHERE id=$1 AND seller_id=$2 AND NOT hidden`, [reviewId, sellerId, t]);
  if (!r.rowCount) fail(404, "Review not found.");
  audit("review_reply", sellerId, { reviewId });
  return listReviews(sellerId, sellerId);
}

// ---------------------------------------------------------------- reports, block, saved

export async function report(reporterId: string, input: { listingId?: string; requirementId?: string; reviewId?: string; sellerId?: string; reason: string; details?: string | null; block?: boolean }) {
  // VYA-B27: one thing per report. The person reported comes from that thing,
  // never from what the app sends next to it.
  const given = [input.listingId, input.requirementId, input.reviewId, input.sellerId].filter(Boolean).length;
  if (given !== 1) fail(400, "Say what you're reporting.");
  let sellerId: string | null = null;
  if (input.listingId) sellerId = (await pool.query<{ seller_id: string }>(`SELECT seller_id FROM vyapora_listings WHERE id=$1 AND status <> 'removed'`, [input.listingId])).rows[0]?.seller_id ?? null;
  else if (input.requirementId) sellerId = (await pool.query<{ buyer_id: string }>(`SELECT buyer_id FROM vyapora_requirements WHERE id=$1`, [input.requirementId])).rows[0]?.buyer_id ?? null;
  else if (input.reviewId) sellerId = (await pool.query<{ reviewer_id: string }>(`SELECT reviewer_id FROM vyapora_reviews WHERE id=$1 AND NOT hidden`, [input.reviewId])).rows[0]?.reviewer_id ?? null;
  else if (input.sellerId) sellerId = (await pool.query<{ user_id: string }>(`SELECT user_id FROM vyapora_shops WHERE user_id=$1`, [input.sellerId])).rows[0]?.user_id ?? null;
  if (!sellerId || sellerId === reporterId) fail(404, "Not found.");
  const ins = await pool.query(
    `INSERT INTO vyapora_reports (reporter_id, seller_id, listing_id, requirement_id, review_id, reason, details) VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT DO NOTHING`,
    [reporterId, sellerId, input.listingId || null, input.requirementId || null, input.reviewId || null, input.reason, input.details ? clean(input.details, 1000) : null]);
  const already = !ins.rowCount;
  if (!already) {
    audit("report", reporterId, { listingId: input.listingId, requirementId: input.requirementId, reviewId: input.reviewId, reason: input.reason });
    if (input.listingId) {
      const n = await pool.query<{ n: string }>(`SELECT count(DISTINCT reporter_id) n FROM vyapora_reports WHERE listing_id=$1 AND status='open'`, [input.listingId]);
      if (Number(n.rows[0].n) >= AUTO_HIDE_REPORTS) await pool.query(`UPDATE vyapora_listings SET status='hidden' WHERE id=$1 AND status IN ('active','paused','sold_out')`, [input.listingId]);
    }
    if (input.requirementId) {
      const n = await pool.query<{ n: string }>(`SELECT count(DISTINCT reporter_id) n FROM vyapora_reports WHERE requirement_id=$1 AND status='open'`, [input.requirementId]);
      if (Number(n.rows[0].n) >= AUTO_HIDE_REPORTS) await pool.query(`UPDATE vyapora_requirements SET status='hidden' WHERE id=$1`, [input.requirementId]);
    }
    if (input.reviewId) {
      const n = await pool.query<{ n: string }>(`SELECT count(DISTINCT reporter_id) n FROM vyapora_reports WHERE review_id=$1 AND status='open'`, [input.reviewId]);
      if (Number(n.rows[0].n) >= AUTO_HIDE_REPORTS) await pool.query(`UPDATE vyapora_reviews SET hidden=true WHERE id=$1`, [input.reviewId]);
    }
  }
  if (input.block) await block(reporterId, sellerId!);
  return { already };
}

export async function otherPartyOfEnquiry(userId: string, enquiryId: string): Promise<string> {
  const r = await pool.query<{ buyer_id: string; seller_id: string }>(`SELECT buyer_id, seller_id FROM vyapora_enquiries WHERE id=$1 AND (buyer_id=$2 OR seller_id=$2)`, [enquiryId, userId]);
  if (!r.rows[0]) fail(404, "Not found.");
  return r.rows[0].buyer_id === userId ? r.rows[0].seller_id : r.rows[0].buyer_id;
}

export async function block(userId: string, otherId: string) {
  if (userId === otherId) fail(400, "You can't block yourself.");
  await pool.query(`INSERT INTO blocked_users (blocker_id, blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [userId, otherId]);
  audit("block", userId);
}

export async function setSaved(userId: string, listingId: string, saved: boolean) {
  if (saved) {
    const ok = await pool.query(`SELECT 1 FROM vyapora_listings WHERE id=$1 AND status IN ('active','sold_out')`, [listingId]);
    if (!ok.rowCount) fail(404, "Listing not found.");
    await pool.query(`INSERT INTO vyapora_saved (user_id, listing_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [userId, listingId]);
  } else {
    await pool.query(`DELETE FROM vyapora_saved WHERE user_id=$1 AND listing_id=$2`, [userId, listingId]);
  }
}

// ---------------------------------------------------------------- group buying

export interface GroupBuyInput {
  category: string;
  title: string;
  details?: string;
  unit: string;
  targetQty: number;
  myQty: number;
  listingId?: string | null;
  state?: string;
  district?: string;
  deadline: string;
}

interface GroupRow { id: string; organizer_id: string; category: string; title: string; details: string; unit: string; target_qty: string; listing_id: string | null; state: string; district: string; deadline: string; status: string; created_at: string }

async function groupViews(viewerId: string, rows: GroupRow[]) {
  const ids = rows.map((g) => g.id);
  const members = ids.length
    ? (await pool.query<{ group_id: string; user_id: string; quantity: string }>(`SELECT group_id, user_id, quantity FROM vyapora_group_buy_members WHERE group_id = ANY($1)`, [ids])).rows
    : [];
  const users = await usersById([...new Set([...rows.map((g) => g.organizer_id), ...members.map((m) => m.user_id)])]);
  const today = todayIndia();
  return rows.map((g) => {
    const ms = members.filter((m) => m.group_id === g.id);
    const total = ms.reduce((a, m) => a + Number(m.quantity), 0);
    const mine = ms.find((m) => m.user_id === viewerId);
    const org = users.get(g.organizer_id);
    const isOrganizer = g.organizer_id === viewerId;
    const deadline = ymd(g.deadline)!;
    // VYA-B26: an open group buy past its deadline shows as expired.
    const status = g.status === "open" && deadline < today ? "expired" : g.status;
    return {
      id: g.id, category: g.category, title: g.title, details: g.details, unit: g.unit, targetQty: Number(g.target_qty), totalQty: total,
      memberCount: ms.length, myQty: mine ? Number(mine.quantity) : null, listingId: g.listing_id, state: g.state, district: g.district,
      deadline, status, reached: total >= Number(g.target_qty), createdAt: g.created_at, isOrganizer,
      // VYA-B03: names only, never account ids.
      organizer: { name: org?.display_name || org?.username || "Organiser", avatarUrl: org?.avatar_url ?? null },
      // Only the organiser sees who joined and how much (to arrange the order).
      members: isOrganizer ? ms.map((m) => ({ name: users.get(m.user_id)?.display_name || users.get(m.user_id)?.username || "Member", quantity: Number(m.quantity), isMe: m.user_id === viewerId })) : undefined,
    };
  });
}

async function checkGroupListing(userId: string, listingId: string | null | undefined) {
  if (!listingId) return;
  const l = (await pool.query<{ seller_id: string }>(`SELECT seller_id FROM vyapora_listings WHERE id=$1 AND status IN ('active','sold_out')`, [listingId])).rows[0];
  if (!l) fail(400, "That listing isn't available.");
  await assertNotBlocked(userId, l!.seller_id);
}

export async function createGroupBuy(userId: string, input: GroupBuyInput) {
  await tax(requireCategory(input.category));
  assertAllowed(input.title, input.details || "");
  if (input.myQty > input.targetQty) fail(400, "Your quantity is more than the group target.");
  if (input.deadline < todayIndia()) fail(400, "The deadline can't be in the past.");
  await checkGroupListing(userId, input.listingId);
  if ((await countSince("vyapora_group_buys", "organizer_id", userId)) >= LIMITS.groupBuysPerDay) fail(429, `You can start up to ${LIMITS.groupBuysPerDay} group buys a day.`);
  const shop = await loadShop(userId);
  const client = await pool.connect();
  let row: GroupRow;
  try {
    await client.query("BEGIN");
    const r = await client.query<GroupRow>(
      `INSERT INTO vyapora_group_buys (organizer_id, category, title, details, unit, target_qty, listing_id, state, district, deadline)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [userId, input.category, clean(input.title, 100), clean(input.details, 1000), input.unit, input.targetQty, input.listingId || null,
        st(input.state || shop?.state), dt(input.district || shop?.district, input.state || shop?.state), input.deadline]);
    row = r.rows[0];
    await client.query(`INSERT INTO vyapora_group_buy_members (group_id, user_id, quantity) VALUES ($1,$2,$3)`, [row.id, userId, input.myQty]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  audit("group_buy_created", userId, { groupId: row!.id });
  return (await groupViews(userId, [row!]))[0];
}

export async function listGroupBuys(viewerId: string, f: { mine?: boolean; category?: string; district?: string; state?: string }) {
  const where = [
    `NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = $1 AND b.blocked_id = g.organizer_id) OR (b.blocker_id = g.organizer_id AND b.blocked_id = $1))`,
  ];
  const params: unknown[] = [viewerId];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  if (f.mine) where.push(`(g.organizer_id = $1 OR EXISTS (SELECT 1 FROM vyapora_group_buy_members m WHERE m.group_id = g.id AND m.user_id = $1))`);
  else where.push(`g.status = 'open'`, `g.deadline >= ${p(todayIndia())}::date`);
  if (f.category) where.push(`g.category = ${p(f.category)}`);
  if (f.district) where.push(`${pk("g.district")} = ${p(placeParam(f.district, "district"))}`);
  if (f.state) where.push(`${pk("g.state")} = ${p(placeParam(f.state, "state"))}`);
  const r = await pool.query<GroupRow>(`SELECT g.* FROM vyapora_group_buys g WHERE ${where.join(" AND ")} ORDER BY g.deadline ASC, g.created_at DESC LIMIT 100`, params);
  return groupViews(viewerId, r.rows);
}

/**
 * VYA-B26: join / change / leave in one transaction with the group row
 * locked, so two people joining at once can't push the total past the
 * target or both miss the "target reached" notice.
 */
export async function joinGroupBuy(userId: string, groupId: string, quantity: number | null) {
  const client = await pool.connect();
  let g: GroupRow | undefined;
  let before = 0, after = 0, isNew = false;
  try {
    await client.query("BEGIN");
    g = (await client.query<GroupRow>(`SELECT * FROM vyapora_group_buys WHERE id=$1 FOR UPDATE`, [groupId])).rows[0];
    if (!g) fail(404, "Group buy not found.");
    if (await areBlockedEitherDirection(userId, g!.organizer_id)) fail(404, "Group buy not found.");
    if (g!.status !== "open" || ymd(g!.deadline)! < todayIndia()) fail(409, "This group buy is closed.");
    const ms = (await client.query<{ user_id: string; quantity: string }>(`SELECT user_id, quantity FROM vyapora_group_buy_members WHERE group_id=$1`, [groupId])).rows;
    before = ms.reduce((a, m) => a + Number(m.quantity), 0);
    const mine = ms.find((m) => m.user_id === userId);
    const target = Number(g!.target_qty);
    if (quantity === null || quantity <= 0) {
      if (g!.organizer_id === userId) fail(400, "As the organiser, cancel the group buy instead of leaving.");
      if (!mine) fail(404, "You're not in this group buy.");
      await client.query(`DELETE FROM vyapora_group_buy_members WHERE group_id=$1 AND user_id=$2`, [groupId, userId]);
      after = before - Number(mine!.quantity);
    } else {
      const left = target - (before - (mine ? Number(mine.quantity) : 0));
      if (quantity > left) fail(409, left > 0 ? `Only ${left} ${g!.unit} left to reach the target.` : "This group buy already has its full quantity.", "GROUP_FULL");
      isNew = !mine;
      await client.query(`INSERT INTO vyapora_group_buy_members (group_id, user_id, quantity) VALUES ($1,$2,$3) ON CONFLICT (group_id, user_id) DO UPDATE SET quantity=$3`, [groupId, userId, quantity]);
      after = before - (mine ? Number(mine.quantity) : 0) + quantity;
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  audit(quantity ? "group_buy_joined" : "group_buy_left", userId, { groupId, quantity });
  if (isNew && g!.organizer_id !== userId) {
    await createNotification({ recipientUserId: g!.organizer_id, actorUserId: userId, type: "vyapora_group_join", contentType: "vyapora_group_buy", contentId: groupId, metadata: { groupId, title: g!.title, quantity, unit: g!.unit } }).catch(() => {});
  }
  const target = Number(g!.target_qty);
  if (before < target && after >= target) {
    const ms = await pool.query<{ user_id: string }>(`SELECT user_id FROM vyapora_group_buy_members WHERE group_id=$1`, [groupId]);
    for (const m of ms.rows) {
      await createNotification({ recipientUserId: m.user_id, actorUserId: null, type: "vyapora_group_reached", contentType: "vyapora_group_buy", contentId: groupId, metadata: { groupId, title: g!.title } }).catch(() => {});
    }
  }
  return (await groupViews(userId, [g!]))[0];
}

export async function setGroupBuyStatus(userId: string, groupId: string, status: "closed" | "cancelled") {
  const r = await pool.query<GroupRow>(`UPDATE vyapora_group_buys SET status=$3 WHERE id=$1 AND organizer_id=$2 AND status='open' RETURNING *`, [groupId, userId, status]);
  if (!r.rows[0]) fail(404, "Group buy not found.");
  audit(`group_buy_${status}`, userId, { groupId });
  // VYA-B26: members hear about a close as well as a cancel.
  const ms = await pool.query<{ user_id: string }>(`SELECT user_id FROM vyapora_group_buy_members WHERE group_id=$1 AND user_id <> $2`, [groupId, userId]);
  for (const m of ms.rows) {
    await createNotification({ recipientUserId: m.user_id, actorUserId: userId, type: status === "cancelled" ? "vyapora_group_cancelled" : "vyapora_group_closed", contentType: "vyapora_group_buy", contentId: groupId, metadata: { groupId, title: r.rows[0].title } }).catch(() => {});
  }
  return (await groupViews(userId, r.rows))[0];
}

// ---------------------------------------------------------------- seller dashboard

export async function sellerStats(userId: string) {
  const r = await pool.query<{ listings: string; views: string; leads30: string; leads_new: string; quotes30: string }>(
    `SELECT
       (SELECT count(*) FROM vyapora_listings WHERE seller_id=$1 AND status IN ('active','paused','sold_out')) listings,
       (SELECT COALESCE(sum(views),0) FROM vyapora_listings WHERE seller_id=$1 AND status IN ('active','paused','sold_out')) views,
       (SELECT count(*) FROM vyapora_enquiries WHERE seller_id=$1 AND created_at > now() - interval '30 days') leads30,
       (SELECT count(*) FROM vyapora_enquiries WHERE seller_id=$1 AND status='new') leads_new,
       (SELECT count(*) FROM vyapora_quotes WHERE seller_id=$1 AND created_at > now() - interval '30 days') quotes30`, [userId]);
  const rating = (await ratingsFor([userId])).get(userId);
  const x = r.rows[0];
  return { listings: Number(x.listings), views: Number(x.views), leads30: Number(x.leads30), newLeads: Number(x.leads_new), quotes30: Number(x.quotes30), rating: rating?.avg ?? null, ratingCount: rating?.count ?? 0 };
}
