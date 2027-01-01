// Couples games round 2: request shapes for online play.
import { z } from "zod";

/** Same charset/length as conversationSchemas.ts's CONVERSATION_ID_RE. */
const CONVERSATION_ID_RE = /^[A-Za-z0-9_.:-]{1,260}$/;

export const createSessionSchema = z.object({
  // A creator game's id, or "skrim:<id>" for one of Skrim's own Couples games.
  gameRef: z.string().trim().min(1).max(80).regex(/^(skrim:[a-z0-9-]{1,40}|[0-9a-fA-F-]{36})$/, "Unknown game"),
  conversationId: z.string().regex(CONVERSATION_ID_RE, "Pick a chat"),
});

export const sessionIdParamSchema = z.object({ sessionId: z.string().uuid() });

// The move itself can be anything JSON; its size is checked in the service.
export const sendMoveSchema = z.object({ move: z.unknown() });

export const listMovesQuerySchema = z.object({
  after: z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
