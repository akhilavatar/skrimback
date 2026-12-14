// -----------------------------------------------------------------------------
// Input validation for GET /users/resolve (src/userResolveRegistry.ts).
//
// Same conventions as src/validators/backupCodeSchemas.ts: `username` is
// deliberately NOT format-constrained beyond length — Cognito's AdminGetUser
// is the real validator (it accepts the canonical username or any configured
// alias, e.g. email), and second-guessing that shape here would only risk
// rejecting a legitimately-resolvable value.
// -----------------------------------------------------------------------------

import { z } from "zod";

export const userResolveQuerySchema = z.object({
  username: z.string().min(1, "username is required").max(256),
});

export type UserResolveQueryInput = z.infer<typeof userResolveQuerySchema>;
