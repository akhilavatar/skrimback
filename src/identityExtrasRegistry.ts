// -----------------------------------------------------------------------------
// src/identityExtrasRegistry.ts
//
// Identity fixes — things that used to live only on one phone (or nowhere):
//   Portfolio (public project cards on your profile)
//     GET    /users/:userId/portfolio
//     POST   /users/me/portfolio            {title, description?, mediaUrl?, externalLink?}
//     PATCH  /users/me/portfolio/:id
//     DELETE /users/me/portfolio/:id
//     PUT    /users/me/portfolio/order      {orderedIds}
//   Creator payout method (the UPI id you get paid to)
//     GET    /creator/payout-method
//     PUT    /creator/payout-method         {upiId}
//   Books page — uploaded PDF publications + reading bookmarks
//     GET    /publications/mine
//     GET    /users/:userId/publications    (someone's shelf — hidden if either of you blocked the other)
//     POST   /publications                  {title, author?, publisher?, description?, fileUrl, fileName?, sizeBytes?, coverColor?}
//     DELETE /publications/:id
//     GET    /publications/:id/bookmarks
//     POST   /publications/:id/bookmarks    {pageIndex, label?}
//     DELETE /publications/bookmarks/:bookmarkId
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { pool } from "./db/pool.js";
import { config } from "./config.js";
import { logAudit } from "./logger.js";
import { requireMoneyAge } from "./services/moneyAgeGate.js";
import { extractS3KeyFromUrl } from "./services/s3Client.js";
import { areBlockedEitherDirection, isPrivateAndLockedForViewer } from "./services/privacyService.js";

const readLimiter = new TokenBucketRateLimiter("http-identity-extras-read");
const writeLimiter = new TokenBucketRateLimiter("http-identity-extras-write");
const READ_RULE = { max: 120, windowMs: 60_000 };
const WRITE_RULE = { max: 40, windowMs: 60_000 };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USER_ID_RE = /^[A-Za-z0-9_.:@-]{1,128}$/;
const MAX_PORTFOLIO_ENTRIES = 30;
const MAX_PUBLICATIONS = 100;

const httpsUrl = z.string().trim().max(2048).regex(/^https:\/\//i, "Must be an https:// link");
const optionalUrl = z.union([httpsUrl, z.literal("")]).optional();

const portfolioCreateSchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).optional(),
  mediaUrl: optionalUrl,
  externalLink: optionalUrl,
});
const portfolioPatchSchema = portfolioCreateSchema.partial().refine((v) => Object.keys(v).length > 0, { message: "Nothing to update" });
const orderSchema = z.object({ orderedIds: z.array(z.string().regex(UUID_RE)).max(MAX_PORTFOLIO_ENTRIES) });
const payoutSchema = z.object({
  upiId: z.string().trim().regex(/^[a-zA-Z0-9._-]{2,256}@[a-zA-Z]{2,64}$/, "Enter a valid UPI ID like name@bank"),
});
const publicationSchema = z.object({
  title: z.string().trim().min(1).max(200),
  author: z.string().trim().max(200).optional(),
  publisher: z.string().trim().max(200).optional(),
  description: z.string().trim().max(2000).optional(),
  fileUrl: httpsUrl,
  fileName: z.string().trim().max(255).optional(),
  sizeBytes: z.number().int().nonnegative().max(50 * 1024 * 1024).optional(),
  coverColor: z.string().trim().max(200).optional(),
});
const bookmarkSchema = z.object({ pageIndex: z.number().int().min(0).max(100_000), label: z.string().trim().max(120).optional() });

export interface PortfolioEntryView {
  id: string;
  userId: string;
  title: string;
  description: string;
  mediaUrl: string | null;
  externalLink: string | null;
  position: number;
  createdAt: string;
}

function mapEntry(r: any): PortfolioEntryView {
  return {
    id: r.id,
    userId: r.user_id,
    title: r.title,
    description: r.description,
    mediaUrl: r.media_url || null,
    externalLink: r.external_link || null,
    position: r.position,
    createdAt: r.created_at,
  };
}

function mapPublication(r: any) {
  return {
    id: r.id,
    ownerUserId: r.owner_user_id,
    title: r.title,
    author: r.author,
    publisher: r.publisher,
    description: r.description,
    fileUrl: r.file_url,
    fileName: r.file_name,
    sizeBytes: Number(r.size_bytes),
    coverColor: r.cover_color,
    createdAt: r.created_at,
  };
}

function mapBookmark(r: any) {
  return { id: r.id, publicationId: r.publication_id, pageIndex: r.page_index, label: r.label, createdAt: r.created_at };
}

const rateLimited = (res: Response) => res.status(429).json({ success: false, error: "Too many requests. Try again later." });
const notFound = (res: Response) => res.status(404).json({ success: false, error: "Not found." });

type Handler = (req: Request, res: Response, userId: string) => Promise<void>;
function route(kind: "read" | "write", fn: Handler) {
  return (req: Request, res: Response, next: NextFunction) => {
    const userId = req.authUser!.userId;
    (async () => {
      const ok = kind === "read" ? await readLimiter.consume(userId, READ_RULE) : await writeLimiter.consume(userId, WRITE_RULE);
      if (!ok) return rateLimited(res);
      await fn(req, res, userId);
    })().catch(next);
  };
}

export const identityExtrasRouter = Router();

// ---- Portfolio --------------------------------------------------------------

identityExtrasRouter.get("/users/:userId/portfolio", requireJwtAuth, route("read", async (req, res, me) => {
  const target = req.params.userId === "me" ? me : String(req.params.userId);
  if (!USER_ID_RE.test(target)) return void notFound(res);
  if (target !== me && (await areBlockedEitherDirection(me, target))) return void notFound(res);
  // Fix round 1 (IDN-B41): a private account's portfolio is only for its
  // approved followers, like its posts.
  if (target !== me && (await isPrivateAndLockedForViewer(target, me))) {
    res.status(200).json({ success: true, entries: [], isPrivateAndLocked: true });
    return;
  }
  const r = await pool.query(`SELECT * FROM portfolio_entries WHERE user_id = $1 ORDER BY position ASC, created_at ASC`, [target]);
  res.status(200).json({ success: true, entries: r.rows.map(mapEntry) });
}));

identityExtrasRouter.post("/users/me/portfolio", requireJwtAuth, route("write", async (req, res, me) => {
  const p = portfolioCreateSchema.safeParse(req.body);
  if (!p.success) return sendValidationError(res, p.error.issues[0]?.message ?? "Invalid request body");
  const count = await pool.query<{ n: string; maxpos: number | null }>(`SELECT COUNT(*) AS n, MAX(position) AS maxpos FROM portfolio_entries WHERE user_id = $1`, [me]);
  if (Number(count.rows[0].n) >= MAX_PORTFOLIO_ENTRIES) {
    res.status(400).json({ success: false, error: `You can have up to ${MAX_PORTFOLIO_ENTRIES} portfolio entries.` });
    return;
  }
  const pos = (count.rows[0].maxpos ?? -1) + 1;
  const r = await pool.query(
    `INSERT INTO portfolio_entries (user_id, title, description, media_url, external_link, position) VALUES ($1, $2, $3, NULLIF($4, ''), NULLIF($5, ''), $6) RETURNING *`,
    [me, p.data.title, p.data.description ?? "", p.data.mediaUrl ?? "", p.data.externalLink ?? "", pos],
  );
  logAudit("portfolio_entry_created", { actorUserId: me, entryId: r.rows[0].id }, true);
  res.status(201).json({ success: true, entry: mapEntry(r.rows[0]) });
}));

identityExtrasRouter.put("/users/me/portfolio/order", requireJwtAuth, route("write", async (req, res, me) => {
  const p = orderSchema.safeParse(req.body);
  if (!p.success) return sendValidationError(res, p.error.issues[0]?.message ?? "Invalid request body");
  // Low round 4 (IDN-B48): the new order must list every entry exactly once,
  // so no two entries end up sharing a position.
  const mine = await pool.query<{ id: string }>(`SELECT id FROM portfolio_entries WHERE user_id = $1`, [me]);
  const have = new Set(mine.rows.map((x) => String(x.id)));
  const sent = new Set(p.data.orderedIds.map(String));
  if (sent.size !== p.data.orderedIds.length || sent.size !== have.size || [...sent].some((id) => !have.has(id))) {
    return sendValidationError(res, "Send every portfolio entry once, in the new order.");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (let i = 0; i < p.data.orderedIds.length; i++) {
      await client.query(`UPDATE portfolio_entries SET position = $3, updated_at = now() WHERE id = $1 AND user_id = $2`, [p.data.orderedIds[i], me, i]);
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  logAudit("portfolio_reordered", { actorUserId: me, count: p.data.orderedIds.length }, true);
  const r = await pool.query(`SELECT * FROM portfolio_entries WHERE user_id = $1 ORDER BY position ASC, created_at ASC`, [me]);
  res.status(200).json({ success: true, entries: r.rows.map(mapEntry) });
}));

identityExtrasRouter.patch("/users/me/portfolio/:id", requireJwtAuth, route("write", async (req, res, me) => {
  if (!UUID_RE.test(String(req.params.id))) return void notFound(res);
  const p = portfolioPatchSchema.safeParse(req.body);
  if (!p.success) return sendValidationError(res, p.error.issues[0]?.message ?? "Invalid request body");
  const d = p.data;
  const r = await pool.query(
    `UPDATE portfolio_entries SET
       title = COALESCE($3, title),
       description = COALESCE($4, description),
       media_url = CASE WHEN $5::text IS NULL THEN media_url ELSE NULLIF($5, '') END,
       external_link = CASE WHEN $6::text IS NULL THEN external_link ELSE NULLIF($6, '') END,
       updated_at = now()
     WHERE id = $1 AND user_id = $2 RETURNING *`,
    [req.params.id, me, d.title ?? null, d.description ?? null, d.mediaUrl ?? null, d.externalLink ?? null],
  );
  if (!r.rows[0]) return void notFound(res);
  logAudit("portfolio_entry_updated", { actorUserId: me, entryId: req.params.id }, true);
  res.status(200).json({ success: true, entry: mapEntry(r.rows[0]) });
}));

identityExtrasRouter.delete("/users/me/portfolio/:id", requireJwtAuth, route("write", async (req, res, me) => {
  if (!UUID_RE.test(String(req.params.id))) return void notFound(res);
  const r = await pool.query(`DELETE FROM portfolio_entries WHERE id = $1 AND user_id = $2`, [req.params.id, me]);
  if (!r.rowCount) return void notFound(res);
  logAudit("portfolio_entry_deleted", { actorUserId: me, entryId: req.params.id }, true);
  res.status(200).json({ success: true });
}));

// ---- Creator payout method -------------------------------------------------

/**
 * Medium round 10 (CRT-B08): the full UPI id never goes back to the app;
 * it shows as "ak***@okaxis" so a borrowed or stolen session can't read it.
 */
export function maskUpiId(upiId: string): string {
  const at = upiId.indexOf("@");
  if (at <= 0) return "***";
  const name = upiId.slice(0, at);
  const shown = name.length <= 2 ? name.slice(0, 1) : name.slice(0, 2);
  return `${shown}***${upiId.slice(at)}`;
}

identityExtrasRouter.get("/creator/payout-method", requireJwtAuth, route("read", async (_req, res, me) => {
  const r = await pool.query(`SELECT upi_id, updated_at FROM creator_payout_methods WHERE user_id = $1`, [me]);
  const row = r.rows[0];
  res.status(200).json({ success: true, payoutMethod: row ? { method: "upi", upiId: maskUpiId(row.upi_id), masked: true, updatedAt: row.updated_at } : null });
}));

identityExtrasRouter.put("/creator/payout-method", requireJwtAuth, route("write", async (req, res, me) => {
  const p = payoutSchema.safeParse(req.body);
  if (!p.success) return sendValidationError(res, p.error.issues[0]?.message ?? "Invalid request body");
  // Creator round 3: a payout UPI id needs an 18+ date of birth on file.
  if (!(await requireMoneyAge(me, res))) return;
  const before = await pool.query<{ upi_id: string }>(`SELECT upi_id FROM creator_payout_methods WHERE user_id = $1`, [me]);
  const r = await pool.query(
    `INSERT INTO creator_payout_methods (user_id, upi_id) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET upi_id = EXCLUDED.upi_id, updated_at = now() RETURNING upi_id, updated_at`,
    [me, p.data.upiId],
  );
  // Medium round 10 (CRT-B08): a payout change is an audited event.
  logAudit(
    before.rows[0] ? "creator_payout_method_changed" : "creator_payout_method_added",
    { actorUserId: me, previous: before.rows[0] ? maskUpiId(before.rows[0].upi_id) : null, next: maskUpiId(r.rows[0].upi_id) },
    true,
  );
  res.status(200).json({ success: true, payoutMethod: { method: "upi", upiId: maskUpiId(r.rows[0].upi_id), masked: true, updatedAt: r.rows[0].updated_at } });
}));

// ---- Books page: PDF publications + bookmarks -------------------------------

identityExtrasRouter.get("/publications/mine", requireJwtAuth, route("read", async (_req, res, me) => {
  const r = await pool.query(`SELECT * FROM pdf_publications WHERE owner_user_id = $1 ORDER BY created_at DESC`, [me]);
  res.status(200).json({ success: true, publications: r.rows.map(mapPublication) });
}));

identityExtrasRouter.get("/users/:userId/publications", requireJwtAuth, route("read", async (req, res, me) => {
  const target = req.params.userId === "me" ? me : String(req.params.userId);
  if (!USER_ID_RE.test(target)) return void notFound(res);
  if (target !== me && (await areBlockedEitherDirection(me, target))) return void notFound(res);
  const r = await pool.query(`SELECT * FROM pdf_publications WHERE owner_user_id = $1 ORDER BY created_at DESC`, [target]);
  res.status(200).json({ success: true, publications: r.rows.map(mapPublication) });
}));

identityExtrasRouter.post("/publications", requireJwtAuth, route("write", async (req, res, me) => {
  const p = publicationSchema.safeParse(req.body);
  if (!p.success) return sendValidationError(res, p.error.issues[0]?.message ?? "Invalid request body");
  const count = await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM pdf_publications WHERE owner_user_id = $1`, [me]);
  if (Number(count.rows[0].n) >= MAX_PUBLICATIONS) {
    res.status(400).json({ success: false, error: `You can keep up to ${MAX_PUBLICATIONS} publications.` });
    return;
  }
  const d = p.data;
  // BOK-B02: the PDF must be your own upload in SkrimChat's media store, so the
  // reader never loads a page from some other site.
  if (config.s3) {
    const key = extractS3KeyFromUrl(d.fileUrl);
    if (!key || !key.startsWith(`books-media/${me}/`)) return sendValidationError(res, "Upload the PDF from the app.");
  }
  const r = await pool.query(
    `INSERT INTO pdf_publications (owner_user_id, title, author, publisher, description, file_url, file_name, size_bytes, cover_color)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
    [me, d.title, d.author ?? "", d.publisher ?? "", d.description ?? "", d.fileUrl, d.fileName ?? "", d.sizeBytes ?? 0, d.coverColor ?? ""],
  );
  logAudit("publication_created", { actorUserId: me, publicationId: r.rows[0].id }, true);
  res.status(201).json({ success: true, publication: mapPublication(r.rows[0]) });
}));

identityExtrasRouter.delete("/publications/bookmarks/:bookmarkId", requireJwtAuth, route("write", async (req, res, me) => {
  if (!UUID_RE.test(String(req.params.bookmarkId))) return void notFound(res);
  const r = await pool.query(`DELETE FROM pdf_bookmarks WHERE id = $1 AND user_id = $2`, [req.params.bookmarkId, me]);
  if (!r.rowCount) return void notFound(res);
  logAudit("bookmark_deleted", { actorUserId: me, bookmarkId: String(req.params.bookmarkId) }, true);
  res.status(200).json({ success: true });
}));

identityExtrasRouter.delete("/publications/:id", requireJwtAuth, route("write", async (req, res, me) => {
  if (!UUID_RE.test(String(req.params.id))) return void notFound(res);
  const r = await pool.query(`DELETE FROM pdf_publications WHERE id = $1 AND owner_user_id = $2 RETURNING file_url`, [req.params.id, me]);
  if (!r.rowCount) return void notFound(res);
  logAudit("publication_deleted", { actorUserId: me, publicationId: String(req.params.id) }, true);
  try {
    const { deleteS3ObjectForMediaUrl } = await import("./services/s3Client.js");
    await deleteS3ObjectForMediaUrl(r.rows[0].file_url);
  } catch {
    /* best effort — the row is gone either way */
  }
  res.status(200).json({ success: true });
}));

/** Bookmarks are your own reading marks — on your books or anyone's you can see. */
async function ownsPublication(me: string, id: string): Promise<boolean> {
  const r = await pool.query<{ owner_user_id: string }>(`SELECT owner_user_id FROM pdf_publications WHERE id = $1`, [id]);
  const owner = r.rows[0]?.owner_user_id;
  if (!owner) return false;
  return owner === me || !(await areBlockedEitherDirection(me, owner));
}

identityExtrasRouter.get("/publications/:id/bookmarks", requireJwtAuth, route("read", async (req, res, me) => {
  const id = String(req.params.id);
  if (!UUID_RE.test(id) || !(await ownsPublication(me, id))) return void notFound(res);
  const r = await pool.query(`SELECT * FROM pdf_bookmarks WHERE publication_id = $1 AND user_id = $2 ORDER BY page_index ASC`, [id, me]);
  res.status(200).json({ success: true, bookmarks: r.rows.map(mapBookmark) });
}));

identityExtrasRouter.post("/publications/:id/bookmarks", requireJwtAuth, route("write", async (req, res, me) => {
  const id = String(req.params.id);
  if (!UUID_RE.test(id) || !(await ownsPublication(me, id))) return void notFound(res);
  const p = bookmarkSchema.safeParse(req.body);
  if (!p.success) return sendValidationError(res, p.error.issues[0]?.message ?? "Invalid request body");
  const r = await pool.query(
    `INSERT INTO pdf_bookmarks (user_id, publication_id, page_index, label) VALUES ($1, $2, $3, $4) RETURNING *`,
    [me, id, p.data.pageIndex, p.data.label ?? `Page ${p.data.pageIndex + 1}`],
  );
  logAudit("bookmark_created", { actorUserId: me, publicationId: id }, true);
  res.status(201).json({ success: true, bookmark: mapBookmark(r.rows[0]) });
}));
