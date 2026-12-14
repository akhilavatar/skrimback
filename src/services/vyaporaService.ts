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
import { createNotification } from "./notificationsService.js";
import { areBlockedEitherDirection } from "./privacyService.js";
import { createMatchConversation } from "./conversationsService.js";
import { deleteS3ObjectForMediaUrl, extractS3KeyFromUrl } from "./s3Client.js";
import { moderateImage } from "./loveModeration.js";
import { getCognitoVerificationStatus } from "./cognitoAdminService.js";
import { logError } from "../logger.js";
import { findBannedWord, AUTO_HIDE_REPORTS } from "./vyaporaCatalog.js";
import { validateListingTaxonomy, requireCategory, categoriesMatching, TaxonomyError, type ListingType } from "./vyaporaTaxonomy.js";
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
  return getMyShop(userId);
}

async function loadShop(userId: string): Promise<ShopRow | undefined> {
  return (await pool.query<ShopRow>(`SELECT * FROM vyapora_shops WHERE user_id = $1`, [userId])).rows[0];
}

async function ratingsFor(sellerIds: string[]): Promise<Map<string, { avg: number; count: number }>> {
  const out = new Map<string, { avg: number; count: number }>();
  if (!sellerIds.length) return out;
  const r = await pool.query<{ seller_id: string; avg: string; n: string }>(
    `SELECT seller_id, avg(rating) avg, count(*) n FROM vyapora_reviews WHERE seller_id = ANY($1) GROUP BY seller_id`, [sellerIds]);
  for (const row of r.rows) out.set(row.seller_id, { avg: Math.round(Number(row.avg) * 10) / 10, count: Number(row.n) });
  return out;
}

function shopCard(s: ShopRow, user: { username: string | null; avatar_url: string | null } | undefined, rating: { avg: number; count: number } | undefined, viewerIsOwner: boolean) {
  return {
    userId: s.user_id,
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

export async function getShop(viewerId: string, sellerId: string) {
  const s = await loadShop(sellerId);
  if (!s || s.status !== "active") fail(404, "Shop not found.");
  await assertNotBlocked(viewerId, sellerId);
  const [u, r] = await Promise.all([usersById([sellerId]), ratingsFor([sellerId])]);
  const listings = await searchListings(viewerId, { sellerId, limit: 60 });
  const reviews = await listReviews(sellerId);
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
}

function isOwnMedia(url: string, userId: string): boolean {
  if (!config.s3) return true;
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
  return getListing(userId, id);
}

export async function setListingStatus(userId: string, id: string, status: "active" | "paused" | "sold_out") {
  const row = await ownListing(userId, id);
  if (row.status === "hidden") fail(403, "This listing is hidden while our team reviews reports about it.");
  await pool.query(`UPDATE vyapora_listings SET status=$3, updated_at=now() WHERE id=$1 AND seller_id=$2`, [id, userId, status]);
  return getListing(userId, id);
}

export async function deleteListing(userId: string, id: string) {
  const row = await ownListing(userId, id);
  await pool.query(`UPDATE vyapora_listings SET status='removed', photos='[]'::jsonb, updated_at=now() WHERE id=$1`, [id]);
  for (const p of row.photos) await deleteS3ObjectForMediaUrl(p.url).catch(() => {});
}

function listingView(l: ListingRow, viewerId: string, shop?: ShopCard, saved?: boolean, extra?: { enquiries?: number }) {
  const own = l.seller_id === viewerId;
  return {
    id: l.id,
    sellerId: l.seller_id,
    kind: l.kind,
    category: l.category,
    listingType: l.listing_type,
    subcategory: l.subcategory,
    attributes: l.attributes || {},
    title: l.title,
    description: l.description,
    photos: own ? l.photos : l.photos.filter((p) => p.status === "approved").map((p) => ({ id: p.id, url: p.url, status: p.status })),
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
    await pool.query(`UPDATE vyapora_listings SET views = views + 1 WHERE id = $1`, [id]);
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
    const like = p(`%${s.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
    // "టమాటా", "टमाटर" and "tomato" all find tomato listings: category / sub-category
    // names match in every language, not just the seller's own title.
    const m = await categoriesMatching(s.q);
    const byCat = m.categories.length ? ` OR l.category = ANY(${p(m.categories)})` : "";
    const bySub = m.subs.length ? ` OR l.subcategory = ANY(${p(m.subs)})` : "";
    where.push(`(l.title ILIKE ${like} OR l.description ILIKE ${like} OR s.name ILIKE ${like} OR l.village ILIKE ${like} OR l.district ILIKE ${like}${byCat}${bySub})`);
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
}

// ---------------------------------------------------------------- enquiries (leads)

export async function createEnquiry(buyerId: string, listingId: string, input: { quantity?: number | null; message: string }) {
  const l = (await pool.query<ListingRow>(`SELECT * FROM vyapora_listings WHERE id = $1 AND status = 'active'`, [listingId])).rows[0];
  if (!l) fail(404, "This listing isn't available any more.");
  if (l!.seller_id === buyerId) fail(400, "This is your own listing.");
  await assertNotBlocked(buyerId, l!.seller_id);
  const recent = await pool.query<{ id: string; conversation_id: string }>(
    `SELECT id, conversation_id FROM vyapora_enquiries WHERE listing_id=$1 AND buyer_id=$2 AND created_at > now() - interval '24 hours'`, [listingId, buyerId]);
  if (recent.rows[0]) return { id: recent.rows[0].id, conversationId: recent.rows[0].conversation_id, already: true };
  if ((await countSince("vyapora_enquiries", "buyer_id", buyerId)) >= LIMITS.enquiriesPerDay) fail(429, "You've sent a lot of enquiries today. Try again tomorrow.");
  const conversationId = await createMatchConversation(buyerId, l!.seller_id);
  const r = await pool.query<{ id: string }>(
    `INSERT INTO vyapora_enquiries (listing_id, buyer_id, seller_id, quantity, message, conversation_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [listingId, buyerId, l!.seller_id, input.quantity ?? null, clean(input.message, 1000), conversationId]);
  await createNotification({
    recipientUserId: l!.seller_id, actorUserId: buyerId, type: "vyapora_enquiry", contentType: "vyapora_listing", contentId: listingId,
    metadata: { listingId, title: l!.title, quantity: input.quantity ?? null, unit: l!.unit, conversationId },
  }).catch(() => {});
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
  const shops = role === "buyer" && other.length ? (await pool.query<ShopRow>(`SELECT * FROM vyapora_shops WHERE user_id = ANY($1)`, [other])).rows : [];
  return r.rows.map((x, i) => {
    const u = users.get(other[i]);
    const shop = shops.find((s) => s.user_id === other[i]);
    return {
      id: x.id, listingId: x.listing_id, listingTitle: x.title, unit: x.unit,
      photo: x.photos.find((p) => p.status === "approved")?.url ?? null,
      quantity: num(x.quantity), message: x.message, status: x.status, conversationId: x.conversation_id, createdAt: x.created_at,
      person: { userId: other[i], name: shop?.name || u?.display_name || u?.username || "SkrimChat user", username: u?.username ?? null, avatarUrl: u?.avatar_url ?? null },
    };
  });
}

export async function setEnquiryStatus(sellerId: string, id: string, status: "new" | "replied" | "closed") {
  const r = await pool.query(`UPDATE vyapora_enquiries SET status=$3 WHERE id=$1 AND seller_id=$2`, [id, sellerId, status]);
  if (!r.rowCount) fail(404, "Enquiry not found.");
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
    targetPricePaise: num(r.target_price_paise), state: r.state, district: r.district, neededBy: r.needed_by, status: r.status, createdAt: r.created_at,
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
  if (f.q) where.push(`r.title ILIKE ${p(`%${f.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`)}`);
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
  const conversationId = await createMatchConversation(sellerId, req!.buyer_id);
  const r = await pool.query<{ id: string }>(
    `INSERT INTO vyapora_quotes (requirement_id, seller_id, price_paise, quantity, message, valid_until, conversation_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (requirement_id, seller_id) DO UPDATE SET price_paise=$3, quantity=$4, message=$5, valid_until=$6, status='sent'
     RETURNING id`,
    [requirementId, sellerId, input.pricePaise, input.quantity, clean(input.message, 1000), input.validUntil || null, conversationId]);
  await createNotification({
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
    rows = (await pool.query(`SELECT q.*, r.title, r.unit FROM vyapora_quotes q JOIN vyapora_requirements r ON r.id = q.requirement_id
      WHERE q.requirement_id=$1 AND q.status <> 'withdrawn'
        AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = $2 AND b.blocked_id = q.seller_id) OR (b.blocker_id = q.seller_id AND b.blocked_id = $2))
      ORDER BY q.price_paise ASC`, [f.requirementId, userId])).rows;
  } else {
    rows = (await pool.query(`SELECT q.*, r.title, r.unit FROM vyapora_quotes q JOIN vyapora_requirements r ON r.id = q.requirement_id WHERE q.seller_id=$1 ORDER BY q.created_at DESC LIMIT 200`, [userId])).rows;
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
    message: q.message, validUntil: q.valid_until, status: q.status, conversationId: q.conversation_id, createdAt: q.created_at, shop: shopBy.get(q.seller_id),
  }));
}

export async function respondQuote(buyerId: string, quoteId: string, action: "accepted" | "declined") {
  const r = await pool.query<{ seller_id: string; requirement_id: string; title: string }>(
    `UPDATE vyapora_quotes q SET status=$3 FROM vyapora_requirements r
     WHERE q.id=$1 AND r.id = q.requirement_id AND r.buyer_id=$2 AND q.status='sent'
     RETURNING q.seller_id, q.requirement_id, r.title`, [quoteId, buyerId, action]);
  const row = r.rows[0];
  if (!row) fail(404, "Quote not found.");
  await createNotification({
    recipientUserId: row!.seller_id, actorUserId: buyerId, type: "vyapora_quote_response", contentType: "vyapora_requirement", contentId: row!.requirement_id,
    metadata: { requirementId: row!.requirement_id, title: row!.title, action },
  }).catch(() => {});
}

export async function withdrawQuote(sellerId: string, quoteId: string) {
  const r = await pool.query(`UPDATE vyapora_quotes SET status='withdrawn' WHERE id=$1 AND seller_id=$2 AND status='sent'`, [quoteId, sellerId]);
  if (!r.rowCount) fail(404, "Quote not found.");
}

// ---------------------------------------------------------------- reviews

export async function listReviews(sellerId: string) {
  const r = await pool.query<{ reviewer_id: string; rating: number; text: string; created_at: string; username: string | null; display_name: string | null; avatar_url: string | null }>(
    `SELECT v.*, u.username, u.display_name, u.avatar_url FROM vyapora_reviews v LEFT JOIN users u ON u.user_id = v.reviewer_id
     WHERE v.seller_id=$1 ORDER BY v.updated_at DESC LIMIT 50`, [sellerId]);
  return r.rows.map((x) => ({ reviewerId: x.reviewer_id, name: x.display_name || x.username || "Buyer", avatarUrl: x.avatar_url, rating: x.rating, text: x.text, createdAt: x.created_at }));
}

/** Only someone who really contacted this seller (an enquiry, or a quote from them) can review. */
export async function canReview(reviewerId: string, sellerId: string): Promise<boolean> {
  if (reviewerId === sellerId) return false;
  const r = await pool.query(
    `SELECT 1 FROM vyapora_enquiries WHERE buyer_id=$1 AND seller_id=$2
     UNION ALL SELECT 1 FROM vyapora_quotes q JOIN vyapora_requirements r ON r.id = q.requirement_id WHERE r.buyer_id=$1 AND q.seller_id=$2
     LIMIT 1`, [reviewerId, sellerId]);
  return !!r.rowCount;
}

export async function upsertReview(reviewerId: string, sellerId: string, rating: number, text: string) {
  await assertNotBlocked(reviewerId, sellerId);
  if (!(await canReview(reviewerId, sellerId))) fail(403, "You can review a seller after you've sent them an enquiry or got a quote from them.");
  const fresh = await pool.query(
    `INSERT INTO vyapora_reviews (reviewer_id, seller_id, rating, text) VALUES ($1,$2,$3,$4)
     ON CONFLICT (reviewer_id, seller_id) DO UPDATE SET rating=$3, text=$4, updated_at=now() RETURNING (xmax = 0) AS inserted`,
    [reviewerId, sellerId, rating, clean(text, 500)]);
  if ((fresh.rows[0] as { inserted: boolean }).inserted) {
    await createNotification({ recipientUserId: sellerId, actorUserId: reviewerId, type: "vyapora_review", metadata: { rating } }).catch(() => {});
  }
}

// ---------------------------------------------------------------- reports, block, saved

export async function report(reporterId: string, input: { listingId?: string; requirementId?: string; sellerId?: string; reason: string; details?: string | null; block?: boolean }) {
  let sellerId = input.sellerId || null;
  if (input.listingId) sellerId = (await pool.query<{ seller_id: string }>(`SELECT seller_id FROM vyapora_listings WHERE id=$1`, [input.listingId])).rows[0]?.seller_id ?? null;
  if (input.requirementId) sellerId = (await pool.query<{ buyer_id: string }>(`SELECT buyer_id FROM vyapora_requirements WHERE id=$1`, [input.requirementId])).rows[0]?.buyer_id ?? null;
  if (!sellerId || sellerId === reporterId) fail(404, "Not found.");
  await pool.query(`INSERT INTO vyapora_reports (reporter_id, seller_id, listing_id, requirement_id, reason, details) VALUES ($1,$2,$3,$4,$5,$6)`,
    [reporterId, sellerId, input.listingId || null, input.requirementId || null, input.reason, input.details ? clean(input.details, 1000) : null]);
  if (input.listingId) {
    const n = await pool.query<{ n: string }>(`SELECT count(DISTINCT reporter_id) n FROM vyapora_reports WHERE listing_id=$1 AND status='open'`, [input.listingId]);
    if (Number(n.rows[0].n) >= AUTO_HIDE_REPORTS) await pool.query(`UPDATE vyapora_listings SET status='hidden' WHERE id=$1 AND status IN ('active','paused','sold_out')`, [input.listingId]);
  }
  if (input.requirementId) {
    const n = await pool.query<{ n: string }>(`SELECT count(DISTINCT reporter_id) n FROM vyapora_reports WHERE requirement_id=$1 AND status='open'`, [input.requirementId]);
    if (Number(n.rows[0].n) >= AUTO_HIDE_REPORTS) await pool.query(`UPDATE vyapora_requirements SET status='hidden' WHERE id=$1`, [input.requirementId]);
  }
  if (input.block) await block(reporterId, sellerId!);
}

export async function block(userId: string, otherId: string) {
  if (userId === otherId) fail(400, "You can't block yourself.");
  await pool.query(`INSERT INTO blocked_users (blocker_id, blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [userId, otherId]);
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
  return rows.map((g) => {
    const ms = members.filter((m) => m.group_id === g.id);
    const total = ms.reduce((a, m) => a + Number(m.quantity), 0);
    const mine = ms.find((m) => m.user_id === viewerId);
    const org = users.get(g.organizer_id);
    const isOrganizer = g.organizer_id === viewerId;
    return {
      id: g.id, category: g.category, title: g.title, details: g.details, unit: g.unit, targetQty: Number(g.target_qty), totalQty: total,
      memberCount: ms.length, myQty: mine ? Number(mine.quantity) : null, listingId: g.listing_id, state: g.state, district: g.district,
      deadline: g.deadline, status: g.status, reached: total >= Number(g.target_qty), createdAt: g.created_at, isOrganizer,
      organizer: { userId: g.organizer_id, name: org?.display_name || org?.username || "Organiser", avatarUrl: org?.avatar_url ?? null },
      // Only the organiser sees who joined and how much (to arrange the order).
      members: isOrganizer ? ms.map((m) => ({ userId: m.user_id, name: users.get(m.user_id)?.display_name || users.get(m.user_id)?.username || "Member", quantity: Number(m.quantity) })) : undefined,
    };
  });
}

export async function createGroupBuy(userId: string, input: GroupBuyInput) {
  await tax(requireCategory(input.category));
  assertAllowed(input.title, input.details || "");
  if (input.myQty > input.targetQty) fail(400, "Your quantity is more than the group target.");
  if (new Date(input.deadline) < new Date(new Date().toDateString())) fail(400, "The deadline can't be in the past.");
  if ((await countSince("vyapora_group_buys", "organizer_id", userId)) >= LIMITS.groupBuysPerDay) fail(429, `You can start up to ${LIMITS.groupBuysPerDay} group buys a day.`);
  const shop = await loadShop(userId);
  const r = await pool.query<GroupRow>(
    `INSERT INTO vyapora_group_buys (organizer_id, category, title, details, unit, target_qty, listing_id, state, district, deadline)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [userId, input.category, clean(input.title, 100), clean(input.details, 1000), input.unit, input.targetQty, input.listingId || null,
      st(input.state || shop?.state), dt(input.district || shop?.district, input.state || shop?.state), input.deadline]);
  await pool.query(`INSERT INTO vyapora_group_buy_members (group_id, user_id, quantity) VALUES ($1,$2,$3)`, [r.rows[0].id, userId, input.myQty]);
  return (await groupViews(userId, r.rows))[0];
}

export async function listGroupBuys(viewerId: string, f: { mine?: boolean; category?: string; district?: string }) {
  const where = [
    `NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = $1 AND b.blocked_id = g.organizer_id) OR (b.blocker_id = g.organizer_id AND b.blocked_id = $1))`,
  ];
  const params: unknown[] = [viewerId];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  if (f.mine) where.push(`(g.organizer_id = $1 OR EXISTS (SELECT 1 FROM vyapora_group_buy_members m WHERE m.group_id = g.id AND m.user_id = $1))`);
  else where.push(`g.status = 'open'`, `g.deadline >= current_date`);
  if (f.category) where.push(`g.category = ${p(f.category)}`);
  if (f.district) where.push(`${pk("g.district")} = ${p(placeParam(f.district, "district"))}`);
  const r = await pool.query<GroupRow>(`SELECT g.* FROM vyapora_group_buys g WHERE ${where.join(" AND ")} ORDER BY g.deadline ASC, g.created_at DESC LIMIT 100`, params);
  return groupViews(viewerId, r.rows);
}

export async function joinGroupBuy(userId: string, groupId: string, quantity: number | null) {
  const g = (await pool.query<GroupRow>(`SELECT * FROM vyapora_group_buys WHERE id=$1`, [groupId])).rows[0];
  if (!g) fail(404, "Group buy not found.");
  await assertNotBlocked(userId, g!.organizer_id);
  if (g!.status !== "open" || new Date(g!.deadline) < new Date(new Date().toDateString())) fail(409, "This group buy is closed.");
  const before = Number((await pool.query<{ t: string }>(`SELECT COALESCE(sum(quantity),0) t FROM vyapora_group_buy_members WHERE group_id=$1`, [groupId])).rows[0].t);
  if (quantity === null || quantity <= 0) {
    if (g!.organizer_id === userId) fail(400, "As the organiser, cancel the group buy instead of leaving.");
    await pool.query(`DELETE FROM vyapora_group_buy_members WHERE group_id=$1 AND user_id=$2`, [groupId, userId]);
  } else {
    const isNew = !(await pool.query(`SELECT 1 FROM vyapora_group_buy_members WHERE group_id=$1 AND user_id=$2`, [groupId, userId])).rowCount;
    await pool.query(`INSERT INTO vyapora_group_buy_members (group_id, user_id, quantity) VALUES ($1,$2,$3) ON CONFLICT (group_id, user_id) DO UPDATE SET quantity=$3`, [groupId, userId, quantity]);
    if (isNew && g!.organizer_id !== userId) {
      await createNotification({ recipientUserId: g!.organizer_id, actorUserId: userId, type: "vyapora_group_join", contentType: "vyapora_group_buy", contentId: groupId, metadata: { groupId, title: g!.title, quantity, unit: g!.unit } }).catch(() => {});
    }
  }
  const after = Number((await pool.query<{ t: string }>(`SELECT COALESCE(sum(quantity),0) t FROM vyapora_group_buy_members WHERE group_id=$1`, [groupId])).rows[0].t);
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
  if (status === "cancelled") {
    const ms = await pool.query<{ user_id: string }>(`SELECT user_id FROM vyapora_group_buy_members WHERE group_id=$1 AND user_id <> $2`, [groupId, userId]);
    for (const m of ms.rows) {
      await createNotification({ recipientUserId: m.user_id, actorUserId: userId, type: "vyapora_group_cancelled", contentType: "vyapora_group_buy", contentId: groupId, metadata: { groupId, title: r.rows[0].title } }).catch(() => {});
    }
  }
  return (await groupViews(userId, r.rows))[0];
}

// ---------------------------------------------------------------- seller dashboard

export async function sellerStats(userId: string) {
  const r = await pool.query<{ listings: string; views: string; leads30: string; leads_new: string; quotes30: string }>(
    `SELECT
       (SELECT count(*) FROM vyapora_listings WHERE seller_id=$1 AND status IN ('active','paused','sold_out')) listings,
       (SELECT COALESCE(sum(views),0) FROM vyapora_listings WHERE seller_id=$1) views,
       (SELECT count(*) FROM vyapora_enquiries WHERE seller_id=$1 AND created_at > now() - interval '30 days') leads30,
       (SELECT count(*) FROM vyapora_enquiries WHERE seller_id=$1 AND status='new') leads_new,
       (SELECT count(*) FROM vyapora_quotes WHERE seller_id=$1 AND created_at > now() - interval '30 days') quotes30`, [userId]);
  const rating = (await ratingsFor([userId])).get(userId);
  const x = r.rows[0];
  return { listings: Number(x.listings), views: Number(x.views), leads30: Number(x.leads30), newLeads: Number(x.leads_new), quotes30: Number(x.quotes30), rating: rating?.avg ?? null, ratingCount: rating?.count ?? 0 };
}
