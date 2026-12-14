// -----------------------------------------------------------------------------
// Input validation for the Veil WebAuthn REST routes
// (src/veilWebauthnRegistry.ts). Same conventions as
// src/validators/veilInviteSchemas.ts: plain zod object schemas,
// `safeParse`, bounded/regex-constrained ids.
//
// The attestation/assertion response bodies (`navigator.credentials.create()`/
// `navigator.credentials.get()` output, relayed here opaquely) are validated
// the same way src/validators/messageSchemas.ts validates an encrypted
// envelope: an arbitrary JSON object, byte-size-capped, never deeply
// shape-checked here — @simplewebauthn/server's verifyRegistrationResponse/
// verifyAuthenticationResponse do the real structural/cryptographic
// validation (src/services/veilWebauthnService.ts). MAX_RESPONSE_BYTES is
// higher than messageSchemas.ts's MAX_ENVELOPE_BYTES (16,000) — a WebAuthn
// registration response's attestationObject can legitimately run several KB
// larger than a chat envelope, especially for platform authenticators that
// include certificate-chain data — but still bounded, not open-ended, as
// defense-in-depth against an oversized payload (rate limiting is the
// primary abuse defense for these one-shot ceremony calls; see
// VeilWebauthnRateLimitConfig in config.ts).
// -----------------------------------------------------------------------------

import { z } from "zod";

const MAX_RESPONSE_BYTES = 32_000;

const webauthnResponseSchema = z
  .record(z.string(), z.unknown())
  .refine((obj) => JSON.stringify(obj).length <= MAX_RESPONSE_BYTES, {
    message: `WebAuthn response must be a JSON object no larger than ${MAX_RESPONSE_BYTES} bytes`,
  });

const DEVICE_LABEL_MAX = 128;

export const registerVerifySchema = z.object({
  response: webauthnResponseSchema,
  /** Optional, client-supplied friendly label (e.g. "Chrome on Windows") — purely for the user's own "manage biometric devices" list; this server never interprets it. */
  deviceLabel: z.string().trim().min(1).max(DEVICE_LABEL_MAX).optional(),
});

export const authenticateVerifySchema = z.object({
  response: webauthnResponseSchema,
});

const CREDENTIAL_ID_RE = /^[A-Za-z0-9_-]{1,512}$/;

export const credentialIdParamSchema = z.object({
  id: z.string().uuid("id must be a valid UUID"),
});

export type RegisterVerifyInput = z.infer<typeof registerVerifySchema>;
export type AuthenticateVerifyInput = z.infer<typeof authenticateVerifySchema>;
export type CredentialIdParam = z.infer<typeof credentialIdParamSchema>;

// Exported for veilWebauthnService.ts's own defensive validation of the
// `response.id` field it pulls out of an otherwise-opaque response body
// before using it as a DB lookup key — not applied at the route layer
// (the schema above deliberately treats `response` as opaque), but this
// keeps that one extracted field bounded to WebAuthn's own real base64url
// credential-id alphabet rather than trusting it completely unchecked.
export { CREDENTIAL_ID_RE };
