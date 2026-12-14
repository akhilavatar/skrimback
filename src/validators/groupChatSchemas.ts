// -----------------------------------------------------------------------------
// Input validation for the group-chat-membership REST routes
// (src/groupChatRegistry.ts). Same conventions as src/validators/
// groupKeySchemas.ts / streamSchemas.ts: plain zod object schemas,
// `safeParse`, bounded string lengths, regex-constrained ids.
// -----------------------------------------------------------------------------

import { z } from "zod";

const CHAT_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const USER_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

export const GROUP_CHAT_ROLES = ["admin", "member"] as const;

export const chatIdParamSchema = z.object({
  chatId: z.string().regex(CHAT_ID_RE, "chatId contains invalid characters or is too long"),
});

export const chatIdUserIdParamSchema = z.object({
  chatId: z.string().regex(CHAT_ID_RE, "chatId contains invalid characters or is too long"),
  userId: z.string().regex(USER_ID_RE, "userId contains invalid characters or is too long"),
});

/** `chatId` is optional — omit to let the server generate one (mirrors createStreamSchema's roomId convention, src/validators/streamSchemas.ts). */
export const createGroupChatSchema = z.object({
  chatId: z.string().regex(CHAT_ID_RE).optional(),
});

/**
 * `role` defaults to 'member'. Allowing an admin to specify 'admin' here
 * (rather than requiring a separate promote endpoint this task never
 * asked for) doubles as this table's only promotion path — re-adding an
 * existing member with `role: "admin"` upserts their role. See
 * groupChatService.ts's `addMember` doc comment.
 */
export const addMemberSchema = z.object({
  userId: z.string().regex(USER_ID_RE, "userId contains invalid characters or is too long"),
  role: z.enum(GROUP_CHAT_ROLES).default("member"),
});

export type CreateGroupChatInput = z.infer<typeof createGroupChatSchema>;
export type AddMemberInput = z.infer<typeof addMemberSchema>;
export type ChatIdParam = z.infer<typeof chatIdParamSchema>;
export type ChatIdUserIdParam = z.infer<typeof chatIdUserIdParamSchema>;
