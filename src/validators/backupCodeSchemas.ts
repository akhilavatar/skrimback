// -----------------------------------------------------------------------------
// Input validation for the account-recovery backup-code routes
// (Phase 8 part 2 — src/backupCodeRegistry.ts).
//
// Same conventions as src/validators/keySchemas.ts: plain zod object
// schemas, `safeParse`, bounded string lengths. `username` and `code` are
// deliberately NOT format-constrained beyond length here — Cognito itself
// is the source of truth on what a valid username/alias looks like
// (src/services/cognitoAdminService.ts's AdminGetUser is the real
// validator), and the code's exact alphabet/grouping is an implementation
// detail of backupCodeService.ts's `normalizeCode` (which strips
// formatting before comparison), not something this schema should
// second-guess. `newPassword`'s minimum length is a conservative baseline,
// NOT a substitute for Cognito's real password policy — the definitive
// check is AdminSetUserPassword's own InvalidPasswordException, which
// src/backupCodeRegistry.ts surfaces back to the caller.
// -----------------------------------------------------------------------------

import { z } from "zod";

export const backupCodeRedeemSchema = z.object({
  username: z.string().min(1, "username is required").max(256),
  code: z.string().min(1, "code is required").max(64),
  newPassword: z.string().min(8, "newPassword must be at least 8 characters").max(256),
});

export type BackupCodeRedeemInput = z.infer<typeof backupCodeRedeemSchema>;
