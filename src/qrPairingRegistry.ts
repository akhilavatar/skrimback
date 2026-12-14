// -----------------------------------------------------------------------------
// src/qrPairingRegistry.ts
//
// Phase 8 part 3: QR login pairing — Device B's (the new, not-yet-
// authenticated device) side of the flow. Device A's side lives entirely on
// the existing authenticated WebSocket connection (see server.ts's
// qr-pairing-* message handlers) — Device B has no Cognito session at any
// point in this router, so (like src/backupCodeRegistry.ts's redeem route)
// every route here is deliberately PUBLIC, no requireJwtAuth. See
// src/redis/qrPairing.ts's module doc comment for the full state machine
// and the "why REST, not WS" reasoning.
//
// Routes:
//   POST /auth/qr-pairing/claim                            — Device B
//     scanned the QR; marks the pairing "scanned" and notifies Device A in
//     real time. Requires the pairingToken encoded in the QR (the actual
//     secret — pairingId alone is just a non-secret routing key).
//   GET  /auth/qr-pairing/:pairingId/status                 — Device B
//     polls this for state changes (approved/rejected/expired/etc.) and,
//     once Device A has started the WebAuthn ceremony, the creation-options
//     blob to feed into navigator.credentials.create().
//   POST /auth/qr-pairing/:pairingId/complete-registration  — Device B
//     submits the resulting attestation response; relayed to Device A (over
//     its existing WS) so Device A can call Cognito's
//     CompleteWebAuthnRegistration with ITS OWN access token. This route
//     never touches Cognito itself. Fix 1: after relaying, this call BLOCKS
//     (src/redis/qrPairing.ts's awaitDeviceBCompletion) until Device A's own
//     CompleteWebAuthnRegistration call actually resolves (or the pairing is
//     abandoned / passively expires) — only on a genuine "completed" outcome
//     does the JSON response include `username` (Device A's own account,
//     resolved server-side at qr-pairing-start time — see server.ts's
//     handleQrPairingStart). Device B needs this username to call
//     signInWithPasskey(username) once its own passkey has been enrolled,
//     and it is NEVER available any earlier in this flow (not in the QR
//     payload, not from the status poll) — see CLAUDE.md's QR-pairing
//     section for why.
//
// Same "no pairingId/state enumeration via response shape" posture as
// backup-codes redeem: every failure mode (not found, expired, wrong token,
// wrong state) returns the same generic message, and every attempt is
// audit-logged. Rate limiting mirrors backupCodeRegistry.ts's dual IP +
// per-key bucket pattern — status polling gets a looser bucket than
// claim/complete-registration since a legitimate Device B polls it
// repeatedly (every ~2s) for up to the pairing's full ~150s ceremony
// budget (~75 polls).
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logAudit, logInfo, logWarn } from "./logger.js";
import {
  qrPairingClaimSchema,
  qrPairingCompleteRegistrationSchema,
  qrPairingIdParamSchema,
  qrPairingStatusQuerySchema,
} from "./validators/qrPairingSchemas.js";
import { claimPairing, getStatusForDeviceB, submitAttestation, awaitDeviceBCompletion } from "./redis/qrPairing.js";
import { qrPairingEventsTotal } from "./metrics/definitions.js";

const claimIpLimiter = new TokenBucketRateLimiter("http-qr-pairing-claim-ip");
const claimKeyLimiter = new TokenBucketRateLimiter("http-qr-pairing-claim-pairing-id");
const statusIpLimiter = new TokenBucketRateLimiter("http-qr-pairing-status-ip");
const statusKeyLimiter = new TokenBucketRateLimiter("http-qr-pairing-status-pairing-id");
const completeIpLimiter = new TokenBucketRateLimiter("http-qr-pairing-complete-ip");
const completeKeyLimiter = new TokenBucketRateLimiter("http-qr-pairing-complete-pairing-id");

// Thresholds are env-tunable — see config.ts's QrPairingRateLimitConfig doc
// comment — so ops can tighten these under an active brute-force incident
// without a redeploy. Defaults unchanged from this file's original values.
const CLAIM_IP_RATE_LIMIT = config.qrPairingRateLimits.claimIp;
const CLAIM_KEY_RATE_LIMIT = config.qrPairingRateLimits.claimKey;
const STATUS_IP_RATE_LIMIT = config.qrPairingRateLimits.statusIp;
const STATUS_KEY_RATE_LIMIT = config.qrPairingRateLimits.statusKey;
const COMPLETE_IP_RATE_LIMIT = config.qrPairingRateLimits.completeIp;
const COMPLETE_KEY_RATE_LIMIT = config.qrPairingRateLimits.completeKey;

const GENERIC_FAILURE = "This QR code is invalid or has expired. Please generate a new one.";

/** Mirrors backupCodeRegistry.ts's getClientIp — duplicated locally for the same "small, self-contained module" reasoning as that file's own doc comment on its copy. */
function getClientIp(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    return forwarded.split(",")[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded.length > 0) {
    return forwarded[0];
  }
  return req.socket.remoteAddress || "anonymous";
}

const qrPairingRouter = Router();

qrPairingRouter.post("/auth/qr-pairing/claim", (req: Request, res: Response, next: NextFunction) => {
  const parsed = qrPairingClaimSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: "Invalid request body." });
    return;
  }
  const { pairingId, pairingToken } = parsed.data;
  const ip = getClientIp(req);

  (async () => {
    const [ipAllowed, keyAllowed] = await Promise.all([
      claimIpLimiter.consume(ip, CLAIM_IP_RATE_LIMIT),
      claimKeyLimiter.consume(pairingId, CLAIM_KEY_RATE_LIMIT),
    ]);
    if (!ipAllowed || !keyAllowed) {
      logWarn("QR pairing claim rate limited", { ip, pairingId });
      res.status(429).json({ success: false, error: "Too many attempts. Try again later." });
      return;
    }

    const deviceBUserAgent = typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : undefined;
    const result = await claimPairing(pairingId, pairingToken, deviceBUserAgent);
    if (!result) {
      logAudit("qr_pairing_claim_failed", { pairingId }, false);
      res.status(400).json({ success: false, error: GENERIC_FAILURE });
      return;
    }

    qrPairingEventsTotal.inc({ event: "claimed" });
    logAudit("qr_pairing_claimed", { actorUserId: result.userId, pairingId }, false);
    logInfo("QR pairing claimed", { pairingId });
    res.json({ success: true, expiresAt: result.expiresAt });
  })().catch(next);
});

qrPairingRouter.get("/auth/qr-pairing/:pairingId/status", (req: Request, res: Response, next: NextFunction) => {
  const parsedId = qrPairingIdParamSchema.safeParse(req.params.pairingId);
  const parsedQuery = qrPairingStatusQuerySchema.safeParse(req.query);
  if (!parsedId.success || !parsedQuery.success) {
    res.status(400).json({ success: false, error: "Invalid request." });
    return;
  }
  const pairingId = parsedId.data;
  const ip = getClientIp(req);

  (async () => {
    const [ipAllowed, keyAllowed] = await Promise.all([
      statusIpLimiter.consume(ip, STATUS_IP_RATE_LIMIT),
      statusKeyLimiter.consume(pairingId, STATUS_KEY_RATE_LIMIT),
    ]);
    if (!ipAllowed || !keyAllowed) {
      res.status(429).json({ success: false, error: "Too many requests. Slow down." });
      return;
    }

    const status = await getStatusForDeviceB(pairingId, parsedQuery.data.token);
    if (!status) {
      res.status(404).json({ success: false, error: GENERIC_FAILURE });
      return;
    }

    res.json({ success: true, state: status.state, creationOptions: status.creationOptions });
  })().catch(next);
});

qrPairingRouter.post(
  "/auth/qr-pairing/:pairingId/complete-registration",
  (req: Request, res: Response, next: NextFunction) => {
    const parsedId = qrPairingIdParamSchema.safeParse(req.params.pairingId);
    const parsedBody = qrPairingCompleteRegistrationSchema.safeParse(req.body);
    if (!parsedId.success || !parsedBody.success) {
      res.status(400).json({ success: false, error: "Invalid request." });
      return;
    }
    const pairingId = parsedId.data;
    const ip = getClientIp(req);

    (async () => {
      const [ipAllowed, keyAllowed] = await Promise.all([
        completeIpLimiter.consume(ip, COMPLETE_IP_RATE_LIMIT),
        completeKeyLimiter.consume(pairingId, COMPLETE_KEY_RATE_LIMIT),
      ]);
      if (!ipAllowed || !keyAllowed) {
        logWarn("QR pairing complete-registration rate limited", { ip, pairingId });
        res.status(429).json({ success: false, error: "Too many attempts. Try again later." });
        return;
      }

      const result = await submitAttestation(pairingId, parsedBody.data.token, parsedBody.data.attestationResponse);
      if (!result) {
        logAudit("qr_pairing_attestation_submit_failed", { pairingId }, false);
        res.status(400).json({ success: false, error: GENERIC_FAILURE });
        return;
      }

      qrPairingEventsTotal.inc({ event: "attestation_submitted" });
      logAudit("qr_pairing_attestation_submitted", { actorUserId: result.userId, pairingId }, false);

      // Fix 1: block here until Device A's own CompleteWebAuthnRegistration
      // call actually resolves — the username is only ever included in the
      // response below on a genuine "completed" outcome, never before.
      const completion = await awaitDeviceBCompletion(pairingId);
      if (completion.outcome === "completed") {
        res.json({ success: true, username: completion.username });
        return;
      }
      if (completion.outcome === "failed") {
        res.status(400).json({ success: false, error: "Registration could not be completed on the other device. Please try again." });
        return;
      }
      // "expired" (Device A disconnected/superseded the pairing, or its TTL
      // ran out) and "timeout" (no response from Device A within the
      // ceremony window) both get the same generic message — Device B has
      // already proven possession of the pairingToken by this point, so
      // this isn't a new enumeration surface, just an honest "didn't finish
      // in time" outcome.
      res.status(400).json({ success: false, error: GENERIC_FAILURE });
    })().catch(next);
  },
);

export { qrPairingRouter };
