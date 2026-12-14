// -----------------------------------------------------------------------------
// Input validation for the Veil Panic Lock REST routes
// (src/veilPanicLockRegistry.ts). Same conventions as
// src/validators/privacySchemas.ts.
// -----------------------------------------------------------------------------

import { z } from "zod";

/**
 * `gesture` is an OPAQUE, client-chosen identifier (e.g. a key-combination
 * name like "ctrl+shift+p", or a client-internal gesture id) — this server
 * never interprets or validates its meaning, only that it's a bounded,
 * printable string. Per this feature's own explicit framing: the actual
 * panic TRIGGER (keyboard shortcut, shake gesture, etc.) is a client-side
 * detection concern, not something this server needs to understand.
 */
export const updatePanicLockSettingsSchema = z.object({
  enabled: z.boolean(),
  gesture: z.string().trim().min(1).max(64).optional().nullable(),
});

export type UpdatePanicLockSettingsInput = z.infer<typeof updatePanicLockSettingsSchema>;
