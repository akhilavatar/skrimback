// -----------------------------------------------------------------------------
// src/utils/httpResponse.ts
//
// Signaling Phase 6 (code-quality pass): a small shared helper for the
// `res.status(400).json({ success: false, error: <message> })` pattern
// that had been independently re-typed at each individual call site
// across keyRegistry.ts, groupKeyRegistry.ts, and streamRegistry.ts (the
// latter had its own locally-scoped, zod-issue-specific version —
// unchanged, see that file — this helper covers the simpler
// plain-string-message case that appears repeatedly across all three).
//
// Deliberately minimal: this is a genuine, safe, no-behavior-change
// consolidation (identical response shape, just centralizing the
// literal), not an attempt to unify EVERY validation-response variant in
// this codebase (several have subtly different shapes — zod issue
// objects, additional fields — that would need individual review before
// safely consolidating; see README's "Signaling Phase 6" section for
// that broader duplication documented as technical debt rather than
// changed here unilaterally).
// -----------------------------------------------------------------------------

import type { Response } from "express";

export function sendValidationError(res: Response, message: string): void {
  res.status(400).json({ success: false, error: message });
}
