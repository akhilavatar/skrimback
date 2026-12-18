// -----------------------------------------------------------------------------
// src/services/contentReportsService.ts
//
// Feature: real content Report action — real data layer behind
// src/contentReportsRegistry.ts's POST /content-reports (migration
// 1735700000000_content-reports.cjs: content_reports). This app has no
// admin/moderation dashboard yet to actually review these reports (see
// that migration's doc comment) — but a real, persisted report row is
// genuinely useful even before a review UI exists: it creates a real audit
// trail (also logAudit'd at the registry layer) and stops "Report" from
// being a pure no-op button.
//
// Deliberately content-agnostic/polymorphic, same posture as
// content_views/content_reactions/content_comments — no FK to any of the
// three content tables, and this module never imports
// pulsePostsService.ts/sparksService.ts/vibesService.ts.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import type { ReactionContentType } from "../types/reaction.types.js";

export type ReportContentType = ReactionContentType | "user" | "chat_message" | "world_post";

export type ContentReportReason = "spam" | "harassment" | "inappropriate" | "other";
export type ContentReportStatus = "pending" | "reviewed" | "actioned" | "dismissed";

export interface ContentReportView {
  id: string;
  reporterUserId: string;
  contentType: ReportContentType;
  contentId: string;
  reportedUserId: string | null;
  conversationId: string | null;
  reason: ContentReportReason;
  details: string | null;
  status: ContentReportStatus;
  createdAt: string;
}

interface ContentReportDbRow {
  id: string;
  reporter_user_id: string;
  content_type: ReportContentType;
  content_id: string;
  reported_user_id: string | null;
  conversation_id: string | null;
  reason: ContentReportReason;
  details: string | null;
  status: ContentReportStatus;
  created_at: string;
}

function mapRow(row: ContentReportDbRow): ContentReportView {
  return {
    id: row.id,
    reporterUserId: row.reporter_user_id,
    contentType: row.content_type,
    contentId: row.content_id,
    reportedUserId: row.reported_user_id ?? null,
    conversationId: row.conversation_id ?? null,
    reason: row.reason,
    details: row.details,
    status: row.status,
    createdAt: row.created_at,
  };
}

/**
 * SYS-B07: one report per person per item. A repeat report from the same
 * person returns their first report (`created: false`) instead of adding a
 * row, so one person can't pile up reports on one item.
 * SYS-B08: angle brackets are taken out of `details` so a future review
 * screen can't be tricked into showing markup.
 */
export async function createContentReport(
  reporterUserId: string,
  contentType: ReportContentType,
  contentId: string,
  reason: ContentReportReason,
  details: string | undefined,
  extra: { reportedUserId?: string; conversationId?: string } = {},
): Promise<ContentReportView & { created: boolean }> {
  const cleanDetails = details === undefined ? null : details.replace(/[<>]/g, "").trim() || null;
  const result = await pool.query<ContentReportDbRow>(
    `INSERT INTO content_reports (reporter_user_id, content_type, content_id, reason, details, reported_user_id, conversation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (reporter_user_id, content_type, content_id) DO NOTHING
     RETURNING *`,
    [reporterUserId, contentType, contentId, reason, cleanDetails, extra.reportedUserId ?? null, extra.conversationId ?? null],
  );
  if (result.rows[0]) return { ...mapRow(result.rows[0]), created: true };
  const existing = await pool.query<ContentReportDbRow>(
    `SELECT * FROM content_reports WHERE reporter_user_id = $1 AND content_type = $2 AND content_id = $3`,
    [reporterUserId, contentType, contentId],
  );
  return { ...mapRow(existing.rows[0]), created: false };
}

const CONTENT_TABLES: Record<string, string> = { pulse_post: "pulse_posts", spark: "sparks", vibe: "vibes" };

/**
 * SYS-B07: a Pulse post, Spark or Vibe must exist to be reported, and its
 * author can't report it. Returns the author so the report records who
 * posted it.
 */
export async function checkContentItemReport(reporterUserId: string, contentType: string, contentId: string): Promise<string> {
  if (contentType === "world_post") return checkWorldPostReport(reporterUserId, contentId);
  const table = CONTENT_TABLES[contentType];
  if (!table) throw new ReportTargetNotFoundError();
  const r = await pool.query<{ author_user_id: string }>(`SELECT author_user_id FROM ${table} WHERE id = $1`, [contentId]);
  if (!r.rows[0]) throw new ReportTargetNotFoundError();
  if (r.rows[0].author_user_id === reporterUserId) throw new CannotReportSelfError();
  return r.rows[0].author_user_id;
}

/**
 * Improvements round 9 (WLD-I08): a World post can be reported only by a
 * member of its World (others get 404, so posts in private Worlds can't be
 * probed), and not by its author.
 */
async function checkWorldPostReport(reporterUserId: string, postId: string): Promise<string> {
  const r = await pool.query<{ author_user_id: string }>(
    `SELECT p.author_user_id FROM world_posts p
       JOIN world_members m ON m.world_id = p.world_id AND m.user_id = $2
      WHERE p.id = $1`,
    [postId, reporterUserId],
  );
  if (!r.rows[0]) throw new ReportTargetNotFoundError();
  if (r.rows[0].author_user_id === reporterUserId) throw new CannotReportSelfError();
  return r.rows[0].author_user_id;
}

export class ReportTargetNotFoundError extends Error {
  constructor() {
    super("Not found");
  }
}
export class CannotReportSelfError extends Error {
  constructor() {
    super("You can't report yourself.");
  }
}

/**
 * IDN-B11 / CON-B18: checks a person or message report before it's saved.
 * A person must exist and not be the reporter. For a message, when a chat
 * is named, both people must be in it (404 otherwise, so chat ids can't be
 * probed). A 1:1 message with no chat named is a report about its sender.
 */
export async function checkPersonOrMessageReport(
  reporterUserId: string,
  reportedUserId: string,
  conversationId: string | undefined,
): Promise<void> {
  if (reportedUserId === reporterUserId) throw new CannotReportSelfError();
  const user = await pool.query(`SELECT 1 FROM users WHERE user_id = $1`, [reportedUserId]);
  if (!user.rowCount) throw new ReportTargetNotFoundError();
  if (conversationId) {
    const r = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM conversation_members WHERE conversation_id = $1 AND user_id = ANY($2)`,
      [conversationId, [reporterUserId, reportedUserId]],
    );
    if (Number(r.rows[0]?.n ?? 0) < 2) throw new ReportTargetNotFoundError();
  }
}
