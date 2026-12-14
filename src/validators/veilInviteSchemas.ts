// -----------------------------------------------------------------------------
// Input validation for the Veil invite REST routes
// (src/veilInvitesRegistry.ts). Same conventions as
// src/validators/conversationSchemas.ts: plain zod object schemas,
// `safeParse`, bounded/regex-constrained ids.
// -----------------------------------------------------------------------------

import { z } from "zod";

const USER_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

export const createVeilInviteSchema = z.object({
  recipientUserId: z.string().regex(USER_ID_RE, "recipientUserId contains invalid characters or is too long"),
});

export const veilInviteIdParamSchema = z.object({
  id: z.string().uuid("id must be a valid UUID"),
});

export type CreateVeilInviteInput = z.infer<typeof createVeilInviteSchema>;
export type VeilInviteIdParam = z.infer<typeof veilInviteIdParamSchema>;
