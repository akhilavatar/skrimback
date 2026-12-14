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

export type ReportContentType = ReactionContentType | "user" | "chat_message";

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
 * No dedup/uniqueness constraint — a reporter reporting the same content
 * twice creates two real, independent rows (see the migration's doc
 * comment for why this is deliberate, not an oversight). No check that
 * `contentId` actually resolves to a real, existing content item either —
 * this task's own scope is the reporting mechanism/data capture, and a
 * report referencing content that's since been deleted is still a real,
 * useful signal for a future moderation tool, not an error.
 */
export async function createContentReport(
  reporterUserId: string,
  contentType: ReportContentType,
  contentId: string,
  reason: ContentReportReason,
  details: string | undefined,
  extra: { reportedUserId?: string; conversationId?: string } = {},
): Promise<ContentReportView> {
  const result = await pool.query<ContentReportDbRow>(
    `INSERT INTO content_reports (reporter_user_id, content_type, content_id, reason, details, reported_user_id, conversation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [reporterUserId, contentType, contentId, reason, details ?? null, extra.reportedUserId ?? null, extra.conversationId ?? null],
  );
  return mapRow(result.rows[0]);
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
