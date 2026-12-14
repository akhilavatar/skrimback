// -----------------------------------------------------------------------------
// Input validation for the conversation-list + message-request REST routes
// (src/conversationsRegistry.ts). Same conventions as
// src/validators/userProfileSchemas.ts/worldsSchemas.ts: plain zod object
// schemas, `safeParse`, bounded string lengths, regex-constrained ids.
// -----------------------------------------------------------------------------

import { z } from "zod";

const USER_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
/** Deliberately permissive/longer than USER_ID_RE — a 1:1 conversationId is `dm-{sub}:{sub}` (see conversationsService.ts's oneToOneConversationId), so it embeds two user ids plus separators. */
const CONVERSATION_ID_RE = /^[A-Za-z0-9_.:-]{1,260}$/;

export const conversationIdParamSchema = z.object({
  conversationId: z.string().regex(CONVERSATION_ID_RE, "conversationId contains invalid characters or is too long"),
});

export const requestIdParamSchema = z.object({
  requestId: z.string().uuid("requestId must be a valid UUID"),
});

const MAX_GROUP_PARTICIPANTS = 100;

/**
 * Exactly one of the two shapes: `participantUserId` (1:1) XOR
 * `participantUserIds` (group). A group needs at least 1 other participant
 * besides the caller (the caller is always added automatically —
 * conversationsService.ts's createGroupConversation, not this schema).
 * `name` is only meaningful for a group and is silently ignored for a 1:1
 * create (a 1:1 conversation has no separate name — see conversations.name
 * being nullable in the migration).
 */
export const createConversationSchema = z
  .object({
    participantUserId: z.string().regex(USER_ID_RE, "participantUserId contains invalid characters or is too long").optional(),
    participantUserIds: z
      .array(z.string().regex(USER_ID_RE, "participantUserIds contains an invalid userId"))
      .min(1, "A group needs at least one other participant")
      .max(MAX_GROUP_PARTICIPANTS, `A group cannot have more than ${MAX_GROUP_PARTICIPANTS} other participants`)
      .optional(),
    name: z.string().max(120).optional(),
  })
  .refine((val) => (val.participantUserId !== undefined) !== (val.participantUserIds !== undefined), {
    message: "Provide exactly one of participantUserId (1:1) or participantUserIds (group)",
  });

export const createMessageRequestSchema = z.object({
  recipientId: z.string().regex(USER_ID_RE, "recipientId contains invalid characters or is too long"),
  /** Optional short hello shown with the request (not end-to-end encrypted — the app says so). */
  introText: z.string().trim().max(200).optional(),
});

export type ConversationIdParam = z.infer<typeof conversationIdParamSchema>;
export type RequestIdParam = z.infer<typeof requestIdParamSchema>;
export type CreateConversationInput = z.infer<typeof createConversationSchema>;
export type CreateMessageRequestInput = z.infer<typeof createMessageRequestSchema>;
