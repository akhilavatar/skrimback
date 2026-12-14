// -----------------------------------------------------------------------------
// Input validation for the Privacy & Safety REST routes
// (src/privacySettingsRegistry.ts). Same conventions as
// src/validators/userProfileSchemas.ts: plain zod object schemas,
// `safeParse`, regex-constrained ids.
// -----------------------------------------------------------------------------

import { z } from "zod";

const USER_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

export const targetUserIdParamSchema = z.object({
  userId: z.string().regex(USER_ID_RE, "userId contains invalid characters or is too long"),
});

export const updatePrivacySchema = z.object({
  isPrivate: z.boolean(),
});

export type TargetUserIdParam = z.infer<typeof targetUserIdParamSchema>;
export type UpdatePrivacyInput = z.infer<typeof updatePrivacySchema>;
