// -----------------------------------------------------------------------------
// Input validation for the group-key-distribution HTTP routes
// (Encryption Phase E3 — src/groupKeyRegistry.ts). Same conventions as
// src/validators/keySchemas.ts (Phase E1): plain zod object schemas,
// `safeParse`, bounded string lengths, regex-constrained ids.
//
// `encryptedBlob` is treated as an OPAQUE base64 string here — this server
// never decodes or interprets it (see groupKeyRegistry.ts's module doc
// comment): it was already encrypted client-side via a 1:1 Double Ratchet
// session (Encryption Phase E2) before reaching this server, so there is
// no "correct shape" for this module to check beyond "is this plausibly
// base64 and not absurdly large."
// -----------------------------------------------------------------------------

import { z } from "zod";

const GROUP_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const USER_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const DEVICE_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Generous but bounded — this carries an encrypted Sender Key (a signing
 * public key + chain key + small metadata), not message content, so it
 * should be well under this ceiling in practice; the limit exists purely
 * to reject absurd/abusive payloads, not to constrain legitimate use.
 */
const MAX_ENCRYPTED_BLOB_LEN = 8_000;
const MAX_DISTRIBUTIONS_PER_REQUEST = 500; // matches this phase's stated group-size ceiling

export const groupIdParamSchema = z.string().regex(GROUP_ID_RE, "groupId contains invalid characters or is too long");

const senderKeyDistributionEntrySchema = z.object({
  recipientUserId: z.string().regex(USER_ID_RE),
  recipientDeviceId: z.string().regex(DEVICE_ID_RE),
  encryptedBlob: z.string().regex(BASE64_RE, "encryptedBlob must be base64-encoded").max(MAX_ENCRYPTED_BLOB_LEN),
});

export const postSenderKeysSchema = z.object({
  deviceId: z.string().regex(DEVICE_ID_RE), // the SENDER's device id — see groupKeyRegistry.ts's doc comment on why this isn't taken from the JWT
  epoch: z.number().int().min(0),
  distributions: z.array(senderKeyDistributionEntrySchema).min(1).max(MAX_DISTRIBUTIONS_PER_REQUEST),
});

export const getSenderKeysQuerySchema = z.object({
  deviceId: z.string().regex(DEVICE_ID_RE),
});

export const REKEY_REASONS = ["join", "leave", "removal", "manual", "scheduled", "compromise"] as const;

export const postRekeySchema = z.object({
  reason: z.enum(REKEY_REASONS),
});

export type PostSenderKeysInput = z.infer<typeof postSenderKeysSchema>;
export type GetSenderKeysQuery = z.infer<typeof getSenderKeysQuerySchema>;
export type PostRekeyInput = z.infer<typeof postRekeySchema>;
