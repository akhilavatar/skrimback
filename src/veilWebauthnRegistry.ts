// -----------------------------------------------------------------------------
// src/veilWebauthnRegistry.ts
//
// Feature: real WebAuthn biometric unlock for Veil. Root cause + full
// design: see src/services/veilWebauthnService.ts's module doc comment.
//
// PIN REMAINS THE FALLBACK, ALWAYS: this is an ADDITIVE convenience unlock
// method, never the sole path — see veilWebauthnService.ts's module doc
// comment for the full reasoning. Nothing here disables or interacts with
// the PIN path at all.
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses):
//   POST   /veil/webauthn/register/options       — generates WebAuthn
//     registration options (challenge, rp/user info) for
//     navigator.credentials.create(); stores the challenge in Redis keyed
//     to the caller for the next step to verify against.
//   POST   /veil/webauthn/register/verify        — {response, deviceLabel?}.
//     Verifies the attestation response against the stored challenge; on
//     success, persists a new webauthn_credentials row.
//   POST   /veil/webauthn/authenticate/options    — generates authentication
//     options scoped to the caller's OWN already-registered credential(s).
//   POST   /veil/webauthn/authenticate/verify     — {response}. Verifies the
//     assertion against the stored challenge + the matching stored public
//     key, checks/updates the replay-protection counter, and on success
//     returns a short-lived `unlockToken` (see verifyAuthentication's doc
//     comment for why a token, not a bare {success:true}).
//   GET    /veil/webauthn/credentials             — the caller's registered
//     biometric devices ("manage biometric devices" settings screen).
//   DELETE /veil/webauthn/credentials/:id         — removes one, ownership-
//     checked, 404 (not 403) on a mismatched/nonexistent id.
//   GET    /veil/webauthn/unlock-status           — whether Veil is
//     currently unlocked for the caller right now (and until when) — the
//     one read surface that makes Panic Lock's invalidation effect
//     directly observable/testable (src/veilPanicLockRegistry.ts).
//
// Every route below 503s with a clear message if config.webauthn is unset
// in this environment (no real production origin/domain configured yet —
// see WebauthnConfig's doc comment in config.ts) rather than crashing or
// behaving unpredictably.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { registerVerifySchema, authenticateVerifySchema, credentialIdParamSchema } from "./validators/veilWebauthnSchemas.js";
import {
  startRegistration,
  verifyRegistration,
  startAuthentication,
  verifyAuthentication,
  listCredentials,
  deleteCredential,
} from "./services/veilWebauthnService.js";
import { getVeilUnlockStatus } from "./redis/veilWebauthn.js";
import { veilWebauthnRequestsTotal } from "./metrics/definitions.js";

const registerOptionsLimiter = new TokenBucketRateLimiter("http-veil-webauthn-register-options");
const registerVerifyLimiter = new TokenBucketRateLimiter("http-veil-webauthn-register-verify");
const authenticateOptionsLimiter = new TokenBucketRateLimiter("http-veil-webauthn-authenticate-options");
const authenticateVerifyLimiter = new TokenBucketRateLimiter("http-veil-webauthn-authenticate-verify");
const manageLimiter = new TokenBucketRateLimiter("http-veil-webauthn-manage");

const veilWebauthnRouter = Router();

function rateLimited(res: Response, action: string): void {
  veilWebauthnRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

function notConfigured(res: Response, action: string): void {
  veilWebauthnRequestsTotal.inc({ action, outcome: "not_configured" });
  res.status(503).json({ success: false, error: "Veil biometric unlock is not configured in this environment." });
}

// -----------------------------------------------------------------------------
// POST /veil/webauthn/register/options
// -----------------------------------------------------------------------------

veilWebauthnRouter.post("/veil/webauthn/register/options", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  if (!config.webauthn) {
    notConfigured(res, "register_options");
    return;
  }
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await registerOptionsLimiter.consume(callerUserId, config.veilWebauthnRateLimits.registerOptions);
    if (!allowed) {
      logWarn("Veil WebAuthn register-options rate limited", { callerUserId });
      rateLimited(res, "register_options");
      return;
    }

    const options = await startRegistration(callerUserId);
    veilWebauthnRequestsTotal.inc({ action: "register_options", outcome: "success" });
    res.status(200).json({ success: true, options });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// POST /veil/webauthn/register/verify
// -----------------------------------------------------------------------------

veilWebauthnRouter.post("/veil/webauthn/register/verify", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  if (!config.webauthn) {
    notConfigured(res, "register_verify");
    return;
  }
  const bodyParsed = registerVerifySchema.safeParse(req.body);
  if (!bodyParsed.success) {
    veilWebauthnRequestsTotal.inc({ action: "register_verify", outcome: "invalid" });
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const callerUserId = req.authUser!.userId;
  const { response, deviceLabel } = bodyParsed.data;

  (async () => {
    const allowed = await registerVerifyLimiter.consume(callerUserId, config.veilWebauthnRateLimits.registerVerify);
    if (!allowed) {
      logWarn("Veil WebAuthn register-verify rate limited", { callerUserId });
      rateLimited(res, "register_verify");
      return;
    }

    const result = await verifyRegistration(callerUserId, response, deviceLabel);

    if (result.outcome === "no_challenge") {
      veilWebauthnRequestsTotal.inc({ action: "register_verify", outcome: "invalid" });
      res.status(400).json({ success: false, error: "No pending registration challenge found (it may have expired). Start over." });
      return;
    }
    if (result.outcome === "invalid") {
      veilWebauthnRequestsTotal.inc({ action: "register_verify", outcome: "invalid" });
      res.status(400).json({ success: false, error: "WebAuthn registration could not be verified." });
      return;
    }
    if (result.outcome === "credential_already_registered") {
      veilWebauthnRequestsTotal.inc({ action: "register_verify", outcome: "invalid" });
      res.status(409).json({ success: false, error: "This authenticator is already registered." });
      return;
    }

    logInfo("Veil WebAuthn credential registered", { callerUserId, credentialRowId: result.credential.id });
    logAudit("veil_webauthn_credential_registered", { actorUserId: callerUserId, credentialRowId: result.credential.id }, true);
    veilWebauthnRequestsTotal.inc({ action: "register_verify", outcome: "success" });
    res.status(201).json({ success: true, credential: result.credential });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// POST /veil/webauthn/authenticate/options
// -----------------------------------------------------------------------------

veilWebauthnRouter.post("/veil/webauthn/authenticate/options", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  if (!config.webauthn) {
    notConfigured(res, "authenticate_options");
    return;
  }
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await authenticateOptionsLimiter.consume(callerUserId, config.veilWebauthnRateLimits.authenticateOptions);
    if (!allowed) {
      logWarn("Veil WebAuthn authenticate-options rate limited", { callerUserId });
      rateLimited(res, "authenticate_options");
      return;
    }

    const result = await startAuthentication(callerUserId);
    if (result.outcome === "no_credentials") {
      veilWebauthnRequestsTotal.inc({ action: "authenticate_options", outcome: "no_credentials" });
      res.status(404).json({ success: false, error: "No registered biometric devices. Register one first, or use your PIN." });
      return;
    }

    veilWebauthnRequestsTotal.inc({ action: "authenticate_options", outcome: "success" });
    res.status(200).json({ success: true, options: result.options });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// POST /veil/webauthn/authenticate/verify
// -----------------------------------------------------------------------------

veilWebauthnRouter.post("/veil/webauthn/authenticate/verify", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  if (!config.webauthn) {
    notConfigured(res, "authenticate_verify");
    return;
  }
  const bodyParsed = authenticateVerifySchema.safeParse(req.body);
  if (!bodyParsed.success) {
    veilWebauthnRequestsTotal.inc({ action: "authenticate_verify", outcome: "invalid" });
    sendValidationError(res, bodyParsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const callerUserId = req.authUser!.userId;
  const { response } = bodyParsed.data;

  (async () => {
    const allowed = await authenticateVerifyLimiter.consume(callerUserId, config.veilWebauthnRateLimits.authenticateVerify);
    if (!allowed) {
      logWarn("Veil WebAuthn authenticate-verify rate limited", { callerUserId });
      rateLimited(res, "authenticate_verify");
      return;
    }

    const result = await verifyAuthentication(callerUserId, response);

    if (result.outcome === "no_challenge") {
      veilWebauthnRequestsTotal.inc({ action: "authenticate_verify", outcome: "invalid" });
      res.status(400).json({ success: false, error: "No pending authentication challenge found (it may have expired). Start over." });
      return;
    }
    if (result.outcome === "unknown_credential") {
      veilWebauthnRequestsTotal.inc({ action: "authenticate_verify", outcome: "invalid" });
      res.status(400).json({ success: false, error: "This authenticator is not registered to your account." });
      return;
    }
    if (result.outcome === "invalid") {
      logAudit("veil_webauthn_authentication_rejected", { actorUserId: callerUserId }, false);
      veilWebauthnRequestsTotal.inc({ action: "authenticate_verify", outcome: "invalid" });
      res.status(401).json({ success: false, error: "WebAuthn authentication could not be verified." });
      return;
    }

    logAudit("veil_webauthn_authenticated", { actorUserId: callerUserId }, false);
    veilWebauthnRequestsTotal.inc({ action: "authenticate_verify", outcome: "success" });
    res.status(200).json({ success: true, unlockToken: result.unlockToken, expiresAt: result.expiresAt });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// GET /veil/webauthn/credentials, DELETE /veil/webauthn/credentials/:id
// -----------------------------------------------------------------------------

veilWebauthnRouter.get("/veil/webauthn/credentials", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await manageLimiter.consume(callerUserId, config.veilWebauthnRateLimits.manage);
    if (!allowed) {
      logWarn("Veil WebAuthn list-credentials rate limited", { callerUserId });
      rateLimited(res, "list_credentials");
      return;
    }

    const credentials = await listCredentials(callerUserId);
    veilWebauthnRequestsTotal.inc({ action: "list_credentials", outcome: "success" });
    res.status(200).json({ success: true, credentials });
  })().catch(next);
});

veilWebauthnRouter.delete("/veil/webauthn/credentials/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = credentialIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid id");
    return;
  }
  const { id } = paramsParsed.data;
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await manageLimiter.consume(callerUserId, config.veilWebauthnRateLimits.manage);
    if (!allowed) {
      logWarn("Veil WebAuthn delete-credential rate limited", { id, callerUserId });
      rateLimited(res, "delete_credential");
      return;
    }

    const result = await deleteCredential(callerUserId, id);
    if (result.outcome === "not_found") {
      veilWebauthnRequestsTotal.inc({ action: "delete_credential", outcome: "not_found" });
      res.status(404).json({ success: false, error: `No registered device found with id '${id}'.` });
      return;
    }

    logAudit("veil_webauthn_credential_removed", { actorUserId: callerUserId, credentialRowId: id }, true);
    veilWebauthnRequestsTotal.inc({ action: "delete_credential", outcome: "success" });
    res.status(200).json({ success: true });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// GET /veil/webauthn/unlock-status
// -----------------------------------------------------------------------------

veilWebauthnRouter.get("/veil/webauthn/unlock-status", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  if (!config.webauthn) {
    notConfigured(res, "unlock_status");
    return;
  }
  const callerUserId = req.authUser!.userId;

  (async () => {
    const allowed = await manageLimiter.consume(callerUserId, config.veilWebauthnRateLimits.manage);
    if (!allowed) {
      logWarn("Veil WebAuthn unlock-status rate limited", { callerUserId });
      rateLimited(res, "unlock_status");
      return;
    }

    const status = await getVeilUnlockStatus(callerUserId);
    veilWebauthnRequestsTotal.inc({ action: "unlock_status", outcome: "success" });
    res.status(200).json({ success: true, ...status });
  })().catch(next);
});

export { veilWebauthnRouter };
