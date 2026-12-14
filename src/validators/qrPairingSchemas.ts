// -----------------------------------------------------------------------------
// Input validation for src/qrPairingRegistry.ts's Device-B-facing (public,
// unauthenticated) QR-login pairing routes. Same conventions as
// src/validators/backupCodeSchemas.ts: plain zod object schemas,
// `safeParse`, bounded string lengths.
//
// `pairingId` is a src/redis/qrPairing.ts-generated `randomUUID()`;
// `pairingToken` is a `randomBytes(32).toString("base64url")` — both
// charsets are covered by the same regex shape used elsewhere in this repo
// for opaque ids (see messageSchemas.ts's *_ID_RE constants), just widened
// to include base64url's `-`/`_`.
// -----------------------------------------------------------------------------

import { z } from "zod";

const PAIRING_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const PAIRING_TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

// Same bound as messageSchemas.ts's encryptedEnvelopeSchema — WebAuthn
// creation-options/attestation-response blobs are typically a few KB; this
// is a generous cap, not a format validator. This server never parses
// WebAuthn payloads, only relays them opaquely (see qrPairing.ts's module
// doc comment).
const QR_PAIRING_BLOB_MAX_BYTES = 16_000;

const opaqueBlobSchema = z.record(z.string(), z.unknown()).refine((obj) => JSON.stringify(obj).length <= QR_PAIRING_BLOB_MAX_BYTES, {
  message: `must be a JSON object no larger than ${QR_PAIRING_BLOB_MAX_BYTES} bytes`,
});

/** POST /auth/qr-pairing/claim body. */
export const qrPairingClaimSchema = z.object({
  pairingId: z.string().regex(PAIRING_ID_RE, "pairingId contains invalid characters or is too long"),
  pairingToken: z.string().regex(PAIRING_TOKEN_RE, "pairingToken contains invalid characters or is too long"),
});

/** GET /auth/qr-pairing/:pairingId/status query string. */
export const qrPairingStatusQuerySchema = z.object({
  token: z.string().regex(PAIRING_TOKEN_RE, "token contains invalid characters or is too long"),
});

/** POST /auth/qr-pairing/:pairingId/complete-registration body. */
export const qrPairingCompleteRegistrationSchema = z.object({
  token: z.string().regex(PAIRING_TOKEN_RE, "token contains invalid characters or is too long"),
  attestationResponse: opaqueBlobSchema,
});

export const qrPairingIdParamSchema = z.string().regex(PAIRING_ID_RE, "pairingId contains invalid characters or is too long");
