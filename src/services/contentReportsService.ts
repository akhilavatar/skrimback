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

export type ContentReportReason = "spam" | "harassment" | "inappropriate" | "other";
export type ContentReportStatus = "pending" | "reviewed" | "actioned" | "dismissed";

export interface ContentReportView {
  id: string;
  reporterUserId: string;
  contentType: ReactionContentType;
  contentId: string;
  reason: ContentReportReason;
  details: string | null;
  status: ContentReportStatus;
  createdAt: string;
}

interface ContentReportDbRow {
  id: string;
  reporter_user_id: string;
  content_type: ReactionContentType;
  content_id: string;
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
  contentType: ReactionContentType,
  contentId: string,
  reason: ContentReportReason,
  details: string | undefined,
): Promise<ContentReportView> {
  const result = await pool.query<ContentReportDbRow>(
    `INSERT INTO content_reports (reporter_user_id, content_type, content_id, reason, details)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [reporterUserId, contentType, contentId, reason, details ?? null],
  );
  return mapRow(result.rows[0]);
}
