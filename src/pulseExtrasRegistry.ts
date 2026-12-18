// -----------------------------------------------------------------------------
// src/pulseExtrasRegistry.ts — Improvements round 6 (Pulse + Spark).
//
//   GET    /pulse-drafts                 your drafts, newest first (PUL-I03)
//   POST   /pulse-drafts {text, extras?} keep a new draft (at most 50)
//   PUT    /pulse-drafts/:id             change one
//   DELETE /pulse-drafts/:id             drop one
//   GET    /posts/:id/insights           author only: views, reach, saves, shares (PUL-P-I07)
//   GET    /link-preview?url=            title/description/picture of an https page (PUL-P-I05)
//   GET    /pulse/search?q=&type=        Pulse posts, people and #tags (PUL-P-I04)
//   GET    /pulse/trending-tags          most used #tags in the last 7 days
//   POST   /sparks/:id/sticker-response  answer a Question or vote in a Poll sticker (SPK-I03)
//   GET    /sparks/:id/sticker-responses poll counts for everyone; question answers for the author
//
// All routes need sign-in. Search, tags and stickers only ever show what the
// viewer could open anyway (blocks, private accounts, Spark audiences).
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { Request, Response } from "express";
import https from "node:https";
import dns from "node:dns";
import net from "node:net";
import { z } from "zod";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { pool } from "./db/pool.js";
import { pulseDraftSchema, pulseSearchQuerySchema, sparkStickerResponseSchema } from "./validators/contentSchemas.js";
import { appendViewerCanSeeAuthorCondition } from "./services/privacyService.js";
import { getPulsePost, type PulsePostView } from "./services/pulsePostsService.js";
import { getSpark } from "./services/sparksService.js";
import { searchUsers } from "./services/discoverService.js";

const readLimiter = new TokenBucketRateLimiter("http-pulse-extras-read");
const writeLimiter = new TokenBucketRateLimiter("http-pulse-extras-write");
const previewLimiter = new TokenBucketRateLimiter("http-link-preview");
const READ = { max: 120, windowMs: 60_000 };
const WRITE = { max: 60, windowMs: 60_000 };
const PREVIEW = { max: 30, windowMs: 60_000 };

export const MAX_DRAFTS_PER_USER = 50;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const pulseExtrasRouter = Router();

function tooMany(res: Response): void {
  res.status(429).json({ success: false, error: "Too many requests. Try again in a minute." });
}

/** Wraps an async handler with a per-user rate limit and error forwarding. */
function route(limiter: TokenBucketRateLimiter, limit: { max: number; windowMs: number }, fn: (req: Request, res: Response, userId: string) => Promise<unknown>) {
  return (req: Request, res: Response, next: (e?: unknown) => void) => {
    const userId = req.authUser!.userId;
    (async () => {
      if (!(await limiter.consume(userId, limit))) return tooMany(res);
      await fn(req, res, userId);
    })().catch(next);
  };
}

// -----------------------------------------------------------------------------
// Drafts (PUL-I03)
// -----------------------------------------------------------------------------

interface DraftRow { id: string; text: string; extras: Record<string, unknown> | null; created_at: Date; updated_at: Date }
const mapDraft = (r: DraftRow) => ({
  id: r.id,
  text: r.text,
  extras: r.extras ?? {},
  createdAt: new Date(r.created_at).toISOString(),
  updatedAt: new Date(r.updated_at).toISOString(),
});

pulseExtrasRouter.get("/pulse-drafts", requireJwtAuth, route(readLimiter, READ, async (_req, res, userId) => {
  const r = await pool.query<DraftRow>(
    `SELECT id, text, extras, created_at, updated_at FROM pulse_drafts WHERE user_id = $1 ORDER BY updated_at DESC LIMIT $2`,
    [userId, MAX_DRAFTS_PER_USER],
  );
  res.json({ success: true, drafts: r.rows.map(mapDraft) });
}));

pulseExtrasRouter.post("/pulse-drafts", requireJwtAuth, route(writeLimiter, WRITE, async (req, res, userId) => {
  const parsed = pulseDraftSchema.safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid draft.");
  const count = await pool.query<{ n: string }>(`SELECT count(*)::text AS n FROM pulse_drafts WHERE user_id = $1`, [userId]);
  if (Number(count.rows[0].n) >= MAX_DRAFTS_PER_USER) {
    return res.status(409).json({ success: false, error: `You can keep up to ${MAX_DRAFTS_PER_USER} drafts. Delete one to save another.` });
  }
  const r = await pool.query<DraftRow>(
    `INSERT INTO pulse_drafts (user_id, text, extras) VALUES ($1, $2, $3::jsonb) RETURNING id, text, extras, created_at, updated_at`,
    [userId, parsed.data.text, JSON.stringify(parsed.data.extras ?? {})],
  );
  res.status(201).json({ success: true, draft: mapDraft(r.rows[0]) });
}));

pulseExtrasRouter.put("/pulse-drafts/:id", requireJwtAuth, route(writeLimiter, WRITE, async (req, res, userId) => {
  if (!UUID_RE.test(req.params.id)) return sendValidationError(res, "Invalid draft id.");
  const parsed = pulseDraftSchema.safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid draft.");
  const r = await pool.query<DraftRow>(
    `UPDATE pulse_drafts SET text = $3, extras = $4::jsonb, updated_at = now() WHERE id = $1 AND user_id = $2
     RETURNING id, text, extras, created_at, updated_at`,
    [req.params.id, userId, parsed.data.text, JSON.stringify(parsed.data.extras ?? {})],
  );
  if (!r.rows[0]) return res.status(404).json({ success: false, error: "Draft not found." });
  res.json({ success: true, draft: mapDraft(r.rows[0]) });
}));

pulseExtrasRouter.delete("/pulse-drafts/:id", requireJwtAuth, route(writeLimiter, WRITE, async (req, res, userId) => {
  if (!UUID_RE.test(req.params.id)) return sendValidationError(res, "Invalid draft id.");
  await pool.query(`DELETE FROM pulse_drafts WHERE id = $1 AND user_id = $2`, [req.params.id, userId]);
  res.json({ success: true });
}));

// -----------------------------------------------------------------------------
// Own-post numbers (PUL-P-I07)
// -----------------------------------------------------------------------------

export interface PostInsights { views: number; reach: number; saves: number; shares: number }

export async function getPostInsights(postId: string): Promise<PostInsights> {
  const r = await pool.query<{ views: string; reach: string; saves: string; reposts: string; reshares: string }>(
    `SELECT
       (SELECT count(*) FROM content_views WHERE content_type = 'pulse_post' AND content_id = $1)::text AS views,
       (SELECT count(*) FROM content_view_dedup WHERE content_type = 'pulse_post' AND content_id = $1)::text AS reach,
       (SELECT count(*) FROM saved_items WHERE content_type = 'pulse_post' AND content_id = $1)::text AS saves,
       (SELECT count(*) FROM reposts WHERE original_content_type = 'pulse_post' AND original_content_id = $1)::text AS reposts,
       (SELECT count(*) FROM sparks WHERE reshared_from_content_type = 'pulse_post' AND reshared_from_content_id = $1)::text AS reshares`,
    [postId],
  );
  const row = r.rows[0];
  return { views: Number(row.views), reach: Number(row.reach), saves: Number(row.saves), shares: Number(row.reposts) + Number(row.reshares) };
}

pulseExtrasRouter.get("/posts/:id/insights", requireJwtAuth, route(readLimiter, READ, async (req, res, userId) => {
  if (!UUID_RE.test(req.params.id)) return sendValidationError(res, "Invalid post id.");
  const owner = await pool.query<{ author_user_id: string }>(`SELECT author_user_id FROM pulse_posts WHERE id = $1`, [req.params.id]);
  if (!owner.rows[0]) return res.status(404).json({ success: false, error: "Post not found." });
  if (owner.rows[0].author_user_id !== userId) return res.status(403).json({ success: false, error: "Only the author can see these numbers." });
  res.json({ success: true, insights: await getPostInsights(req.params.id) });
}));

// -----------------------------------------------------------------------------
// Link preview (PUL-P-I05)
// -----------------------------------------------------------------------------

/** True for addresses a server must never be tricked into calling (local, private, cloud metadata). */
export function isBlockedAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (net.isIPv6(ip)) {
    const low = ip.toLowerCase();
    const mapped = low.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isBlockedAddress(mapped[1]);
    return low === "::" || low === "::1" || /^f[cd]/.test(low) || /^fe[89ab]/.test(low) || low.startsWith("ff") || low.startsWith("64:ff9b:") || low.startsWith("2001:db8");
  }
  return true;
}

/** Looks a host up and refuses if any of its addresses is local or private. */
function safeLookup(hostname: string, options: dns.LookupOptions, cb: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void): void {
  dns.lookup(hostname, { all: true }, (err, addresses) => {
    if (err) return cb(err, "", 4);
    const list = addresses as dns.LookupAddress[];
    if (!list.length || list.some((a) => isBlockedAddress(a.address))) {
      const e = new Error("blocked address") as NodeJS.ErrnoException;
      e.code = "EBLOCKED";
      return cb(e, "", 4);
    }
    if (options && (options as { all?: boolean }).all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}

export function isAllowedPreviewUrl(raw: string): URL | null {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  if (u.port && u.port !== "443") return null;
  if (net.isIP(u.hostname.replace(/^\[|\]$/g, "")) ) return null;
  if (!u.hostname.includes(".") || u.hostname.endsWith(".local") || u.hostname.endsWith(".internal") || u.hostname === "localhost") return null;
  return u;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'", nbsp: " " };
function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Math.min(Number(d), 0x10ffff)))
    .replace(/&([a-z0-9#]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/\s+/g, " ")
    .trim();
}

export interface LinkPreview { url: string; title: string; description?: string; siteName?: string; imageUrl?: string }

/** Reads the page's og: tags (or <title>) into a card. Pure, so it's easy to test. */
export function parseLinkPreview(html: string, pageUrl: string): LinkPreview | null {
  const head = html.slice(0, 200_000);
  const meta = (key: string): string | undefined => {
    const re = new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*>`, "i");
    const tag = head.match(re)?.[0];
    const content = tag?.match(/content=["']([^"']*)["']/i)?.[1];
    return content ? decodeEntities(content) : undefined;
  };
  const title = meta("og:title") ?? meta("twitter:title") ?? (head.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ? decodeEntities(head.match(/<title[^>]*>([^<]*)<\/title>/i)![1]) : undefined);
  if (!title) return null;
  const out: LinkPreview = { url: pageUrl, title: title.slice(0, 200) };
  const description = meta("og:description") ?? meta("description") ?? meta("twitter:description");
  if (description) out.description = description.slice(0, 400);
  const site = meta("og:site_name");
  if (site) out.siteName = site.slice(0, 100);
  const image = meta("og:image") ?? meta("twitter:image");
  if (image) {
    try {
      const abs = new URL(image, pageUrl);
      if (abs.protocol === "https:" && abs.href.length <= 2048) out.imageUrl = abs.href;
    } catch { /* ignore a bad picture link */ }
  }
  return out;
}

const PREVIEW_TIMEOUT_MS = 4000;
const PREVIEW_MAX_BYTES = 512 * 1024;
const previewCache = new Map<string, { at: number; value: LinkPreview | null }>();
const PREVIEW_CACHE_MS = 60 * 60_000;

function fetchHtml(u: URL): Promise<{ status: number; location?: string; html?: string }> {
  return new Promise((resolve, reject) => {
    const req = https.get(u, {
      lookup: safeLookup as never,
      timeout: PREVIEW_TIMEOUT_MS,
      headers: { "user-agent": "SkrimChatLinkPreview/1.0", accept: "text/html,application/xhtml+xml" },
    }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        return resolve({ status, location: res.headers.location });
      }
      const type = String(res.headers["content-type"] ?? "");
      if (status !== 200 || !/text\/html|application\/xhtml/i.test(type)) {
        res.resume();
        return resolve({ status });
      }
      let size = 0;
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => {
        size += c.length;
        if (size > PREVIEW_MAX_BYTES) { res.destroy(); return; }
        chunks.push(c);
      });
      res.on("close", () => resolve({ status, html: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}

export async function fetchLinkPreview(raw: string): Promise<LinkPreview | null> {
  let u = isAllowedPreviewUrl(raw);
  if (!u) return null;
  const key = u.href;
  const hit = previewCache.get(key);
  if (hit && Date.now() - hit.at < PREVIEW_CACHE_MS) return hit.value;
  let value: LinkPreview | null = null;
  try {
    for (let hop = 0; hop < 4 && u; hop++) {
      const r = await fetchHtml(u);
      if (r.location) { u = isAllowedPreviewUrl(new URL(r.location, u).href); continue; }
      if (r.html) value = parseLinkPreview(r.html, raw);
      break;
    }
  } catch {
    value = null;
  }
  if (previewCache.size > 500) previewCache.delete(previewCache.keys().next().value as string);
  previewCache.set(key, { at: Date.now(), value });
  return value;
}

pulseExtrasRouter.get("/link-preview", requireJwtAuth, route(previewLimiter, PREVIEW, async (req, res) => {
  const url = typeof req.query.url === "string" ? req.query.url.trim() : "";
  if (!url || url.length > 2048 || !isAllowedPreviewUrl(url)) return sendValidationError(res, "Only https links can show a preview.");
  const preview = await fetchLinkPreview(url);
  res.json({ success: true, preview });
}));

// -----------------------------------------------------------------------------
// Pulse search + trending tags (PUL-P-I04)
// -----------------------------------------------------------------------------

function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const TAG_RE_SQL = "#([[:alnum:]_]{2,40})";

export async function trendingTags(viewerUserId: string, days = 7, prefix?: string, limit = 10): Promise<{ tag: string; count: number }[]> {
  const params: unknown[] = [days, limit];
  const visible = appendViewerCanSeeAuthorCondition(params, viewerUserId);
  let prefixCond = "";
  if (prefix) {
    params.push(`${escapeLike(prefix.toLowerCase())}%`);
    prefixCond = `WHERE tag LIKE $${params.length}`;
  }
  const r = await pool.query<{ tag: string; n: string }>(
    `SELECT tag, count(*)::text AS n FROM (
       SELECT lower(m[1]) AS tag FROM pulse_posts p, regexp_matches(p.caption, '${TAG_RE_SQL}', 'g') m
        WHERE p.created_at <= now() AND p.created_at > now() - make_interval(days => $1)
          AND (p.unlock_at IS NULL OR p.unlock_at <= now()) AND ${visible}
     ) t ${prefixCond}
     GROUP BY tag ORDER BY count(*) DESC, tag ASC LIMIT $2`,
    params,
  );
  return r.rows.map((x) => ({ tag: x.tag, count: Number(x.n) }));
}

async function searchPulsePosts(viewerUserId: string, q: string): Promise<PulsePostView[]> {
  const params: unknown[] = [`%${escapeLike(q)}%`];
  const visible = appendViewerCanSeeAuthorCondition(params, viewerUserId);
  const r = await pool.query<{ id: string }>(
    `SELECT id FROM pulse_posts
      WHERE (caption ILIKE $1 OR title ILIKE $1) AND created_at <= now() AND (unlock_at IS NULL OR unlock_at <= now()) AND ${visible}
      ORDER BY created_at DESC LIMIT 20`,
    params,
  );
  const posts: PulsePostView[] = [];
  for (const { id } of r.rows) {
    const got = await getPulsePost(id, viewerUserId);
    if (got.outcome === "found") posts.push(got.post);
  }
  return posts;
}

pulseExtrasRouter.get("/pulse/search", requireJwtAuth, route(readLimiter, READ, async (req, res, userId) => {
  const parsed = pulseSearchQuerySchema.safeParse(req.query);
  if (!parsed.success) return sendValidationError(res, "Type something to search.");
  const { q, type } = parsed.data;
  const tagQ = q.replace(/^#/, "");
  const [posts, people, tags] = await Promise.all([
    !type || type === "posts" ? searchPulsePosts(userId, q) : Promise.resolve([]),
    !type || type === "people" ? searchUsers(userId, q.replace(/^@/, ""), { limit: 20 }) : Promise.resolve([]),
    (!type || type === "tags") && /^[A-Za-z0-9_]{1,40}$/.test(tagQ) ? trendingTags(userId, 90, tagQ, 20) : Promise.resolve([]),
  ]);
  res.json({ success: true, posts, people, tags });
}));

pulseExtrasRouter.get("/pulse/trending-tags", requireJwtAuth, route(readLimiter, READ, async (_req, res, userId) => {
  res.json({ success: true, tags: await trendingTags(userId) });
}));

// -----------------------------------------------------------------------------
// Spark Question + Poll stickers (SPK-I03)
// -----------------------------------------------------------------------------

const idParam = z.string().regex(UUID_RE);

pulseExtrasRouter.post("/sparks/:id/sticker-response", requireJwtAuth, route(writeLimiter, WRITE, async (req, res, userId) => {
  if (!idParam.safeParse(req.params.id).success) return sendValidationError(res, "Invalid Spark id.");
  const parsed = sparkStickerResponseSchema.safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, "Invalid answer.");
  const got = await getSpark(req.params.id, userId);
  if (got.outcome !== "found") return res.status(404).json({ success: false, error: "Spark not found." });
  const deco = got.spark.decorations;
  const body = parsed.data;
  if (got.spark.authorUserId === userId) return res.status(400).json({ success: false, error: "You can't answer your own Spark." });
  if (body.kind === "question" && !deco?.question) return res.status(400).json({ success: false, error: "This Spark has no question." });
  if (body.kind === "poll" && (!deco?.poll || body.optionIndex >= deco.poll.options.length)) {
    return res.status(400).json({ success: false, error: "That isn't one of the choices." });
  }
  await pool.query(
    `INSERT INTO spark_sticker_responses (spark_id, user_id, kind, answer, option_index) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (spark_id, user_id, kind) DO UPDATE SET answer = EXCLUDED.answer, option_index = EXCLUDED.option_index, created_at = now()`,
    [req.params.id, userId, body.kind, body.kind === "question" ? body.answer : null, body.kind === "poll" ? body.optionIndex : null],
  );
  res.json({ success: true, ...(await stickerSummary(req.params.id, userId, false, deco?.poll?.options.length ?? 0)) });
}));

async function stickerSummary(sparkId: string, viewerUserId: string, isAuthor: boolean, pollOptions: number) {
  const votes = await pool.query<{ option_index: number; n: string }>(
    `SELECT option_index, count(*)::text AS n FROM spark_sticker_responses WHERE spark_id = $1 AND kind = 'poll' GROUP BY option_index`,
    [sparkId],
  );
  const counts = Array.from({ length: pollOptions }, () => 0);
  for (const v of votes.rows) if (v.option_index < counts.length) counts[v.option_index] = Number(v.n);
  const mine = await pool.query<{ kind: string; answer: string | null; option_index: number | null }>(
    `SELECT kind, answer, option_index FROM spark_sticker_responses WHERE spark_id = $1 AND user_id = $2`,
    [sparkId, viewerUserId],
  );
  const myPoll = mine.rows.find((r) => r.kind === "poll")?.option_index ?? null;
  const myAnswer = mine.rows.find((r) => r.kind === "question")?.answer ?? null;
  let answers: { userId: string; answer: string; createdAt: string }[] | undefined;
  if (isAuthor) {
    const a = await pool.query<{ user_id: string; answer: string; created_at: Date }>(
      `SELECT user_id, answer, created_at FROM spark_sticker_responses WHERE spark_id = $1 AND kind = 'question' ORDER BY created_at DESC LIMIT 200`,
      [sparkId],
    );
    answers = a.rows.map((r) => ({ userId: r.user_id, answer: r.answer, createdAt: new Date(r.created_at).toISOString() }));
  }
  return { pollCounts: counts, myPollChoice: myPoll, myAnswer, ...(answers ? { answers } : {}) };
}

pulseExtrasRouter.get("/sparks/:id/sticker-responses", requireJwtAuth, route(readLimiter, READ, async (req, res, userId) => {
  if (!idParam.safeParse(req.params.id).success) return sendValidationError(res, "Invalid Spark id.");
  const got = await getSpark(req.params.id, userId);
  if (got.outcome !== "found") return res.status(404).json({ success: false, error: "Spark not found." });
  const isAuthor = got.spark.authorUserId === userId;
  res.json({ success: true, ...(await stickerSummary(req.params.id, userId, isAuthor, got.spark.decorations?.poll?.options.length ?? 0)) });
}));
