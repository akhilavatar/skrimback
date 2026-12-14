// -----------------------------------------------------------------------------
// Input validation for the Worlds Voice Rooms REST layer
// (src/worldVoiceRegistry.ts) — a thin discovery/session-lifecycle surface
// over the already-real WS/LiveKit voice-room system (see room.types.ts).
// Same conventions as src/validators/worldsSchemas.ts: plain zod object
// schemas, `safeParse`, bounded string lengths, regex-constrained ids.
// -----------------------------------------------------------------------------

import { z } from "zod";

const WORLD_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const USER_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

/** The three "vibes" main-app's RoomCreationSheet offers — cosmetic, per room.types.ts's worldVoiceRoomId doc comment; not distinct room instances. */
export const ROOM_FORMATS = ["campfire", "roundtable", "stage"] as const;
export type RoomFormat = (typeof ROOM_FORMATS)[number];

export const worldIdParamSchema = z.object({
  worldId: z.string().regex(WORLD_ID_RE, "worldId contains invalid characters or is too long"),
});

export const sessionIdParamSchema = z.object({
  sessionId: z.string().uuid("sessionId must be a valid UUID"),
});

export const sessionParticipantParamsSchema = sessionIdParamSchema.extend({
  userId: z.string().regex(USER_ID_RE, "userId contains invalid characters or is too long"),
});

export const startVoiceRoomSchema = z.object({
  roomFormat: z.enum(ROOM_FORMATS),
  title: z.string().min(1).max(120).optional(),
});
