// -----------------------------------------------------------------------------
// src/services/veilWebauthnService.ts
//
// Real data logic behind src/veilWebauthnRegistry.ts's REST routes
// (migration 1735500000000_veil-webauthn-panic-lock.cjs: webauthn_credentials).
//
// Root cause this feature closes: Veil's "biometric unlock" was a fake
// animation that always auto-succeeded after ~500ms with no real check —
// the UI's own code comments already flagged this as unstarted Phase
// 8/Passkeys work. This wraps @simplewebauthn/server (a real, maintained
// WebAuthn server library — no suitable WebAuthn dependency already
// existed in this repo's package.json, confirmed before adding it; this
// repo's existing passkey-adjacent code, src/services/cognitoAdminService.ts's
// StartWebAuthnRegistration/CompleteWebAuthnRegistration, is a DIFFERENT
// thing — it delegates the whole WebAuthn ceremony to Cognito itself for
// ACCOUNT LOGIN/enrollment, Phase 8 part 1/3. This feature is a separate,
// second WebAuthn relying party used purely as a LOCAL RE-AUTHENTICATION
// gate for an already-signed-in session's Veil unlock — it does not touch
// Cognito, does not mint or verify Cognito tokens, and is not a substitute
// for that flow) for the actual cryptographic registration/authentication
// ceremony verification, never hand-rolled.
//
// PIN REMAINS THE FALLBACK, ALWAYS: WebAuthn here is an ADDITIVE
// convenience unlock method, never the sole path — biometric hardware can
// be unavailable, or a device can be lost/reset. This service has no
// concept of "PIN" at all (it's a pure main-app client-side concern, per
// CLAUDE.md's "Feature: Veil destructive-timer support" section) — nothing
// here disables or gates the PIN path; a user with zero registered
// credentials (or every one of them since deleted) simply always falls
// back to it, unaffected by anything in this file.
//
// `userId` throughout is the Cognito `sub`, same convention as every other
// user-keyed table in this repo.
// -----------------------------------------------------------------------------

import { randomBytes } from "node:crypto";
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import { isoUint8Array } from "@simplewebauthn/server/helpers";
import type {
  RegistrationResponseJSON,
  AuthenticationResponseJSON,
  WebAuthnCredential,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/server";
import { pool } from "../db/pool.js";
import { config } from "../config.js";
import { resolveUsernameForSub } from "./cognitoAdminService.js";
import {
  storeRegistrationChallenge,
  consumeRegistrationChallenge,
  storeAuthenticationChallenge,
  consumeAuthenticationChallenge,
  activateVeilUnlock,
} from "../redis/veilWebauthn.js";
import { CREDENTIAL_ID_RE } from "../validators/veilWebauthnSchemas.js";
import { logError, logWarn } from "../logger.js";

// -----------------------------------------------------------------------------
// Row / mapping types
// -----------------------------------------------------------------------------

export interface WebauthnCredentialSummary {
  id: string;
  deviceLabel: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

interface WebauthnCredentialDbRow {
  id: string;
  user_id: string;
  credential_id: string;
  public_key: string;
  counter: string; // bigint comes back as a string from `pg`
  device_label: string | null;
  created_at: string;
  last_used_at: string | null;
}

/** Never includes publicKey/counter — those are internal verification material, never returned to a client. */
function mapSummary(row: WebauthnCredentialDbRow): WebauthnCredentialSummary {
  return { id: row.id, deviceLabel: row.device_label, createdAt: row.created_at, lastUsedAt: row.last_used_at };
}

export async function listCredentials(userId: string): Promise<WebauthnCredentialSummary[]> {
  const result = await pool.query<WebauthnCredentialDbRow>(
    `SELECT * FROM webauthn_credentials WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId],
  );
  return result.rows.map(mapSummary);
}

export async function deleteCredential(userId: string, id: string): Promise<{ outcome: "deleted" | "not_found" }> {
  const result = await pool.query(`DELETE FROM webauthn_credentials WHERE id = $1 AND user_id = $2`, [id, userId]);
  return { outcome: (result.rowCount ?? 0) > 0 ? "deleted" : "not_found" };
}

// -----------------------------------------------------------------------------
// Shared config guard
// -----------------------------------------------------------------------------

export class WebauthnNotConfiguredError extends Error {
  constructor() {
    super("Veil WebAuthn is not configured in this environment");
    this.name = "WebauthnNotConfiguredError";
  }
}

function requireWebauthnConfig(): { rpId: string; rpName: string; origins: string[] } {
  if (!config.webauthn) throw new WebauthnNotConfiguredError();
  return config.webauthn;
}

// -----------------------------------------------------------------------------
// Registration ceremony
// -----------------------------------------------------------------------------

export async function startRegistration(userId: string): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const { rpId, rpName } = requireWebauthnConfig();

  // Deliberately NOT the same posture as QR pairing's own use of this same
  // function (server.ts's handleQrPairingStart), which treats a resolution
  // failure as fatal to the whole operation — a considered, independent
  // choice for THIS call site: `userName` here is purely cosmetic (shown in
  // the browser's native passkey picker), so a Cognito Admin API hiccup (or,
  // in a local/test environment with no AWS credentials configured at all,
  // a guaranteed failure) degrading to the raw userId is a materially better
  // outcome than blocking Veil's biometric registration entirely over an
  // unrelated dependency. `resolveUsernameForSub` THROWS (not a null
  // return) on a client/network failure — caught here explicitly, not just
  // handled for its documented null-on-ambiguous-match case.
  const [username, existing] = await Promise.all([
    resolveUsernameForSub(userId).catch((err: unknown) => {
      logWarn("Could not resolve username for Veil WebAuthn registration; falling back to raw userId", {
        userId,
        message: err instanceof Error ? err.message : String(err),
      });
      return null;
    }),
    listCredentials(userId),
  ]);

  const options = await generateRegistrationOptions({
    rpName,
    rpID: rpId,
    userName: username ?? userId,
    userID: isoUint8Array.fromUTF8String(userId),
    userDisplayName: username ?? userId,
    attestationType: "none",
    // Real, unverified credential rows would otherwise let a user
    // register the SAME authenticator twice for their own account —
    // excludeCredentials is what makes the browser itself refuse to
    // create a duplicate for an authenticator it recognizes as already
    // enrolled here.
    excludeCredentials: existing.map((c) => ({ id: c.id })),
    authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
  });

  await storeRegistrationChallenge(userId, options.challenge, config.veilWebauthnChallengeTtlSeconds);
  return options;
}

export type VerifyRegistrationOutcome =
  | { outcome: "no_challenge" }
  | { outcome: "invalid" }
  | { outcome: "credential_already_registered" }
  | { outcome: "registered"; credential: WebauthnCredentialSummary };

export async function verifyRegistration(userId: string, response: unknown, deviceLabel: string | undefined): Promise<VerifyRegistrationOutcome> {
  const { rpId, origins } = requireWebauthnConfig();

  const challenge = await consumeRegistrationChallenge(userId);
  if (!challenge) return { outcome: "no_challenge" };

  let verified: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
  try {
    verified = await verifyRegistrationResponse({
      response: response as RegistrationResponseJSON,
      expectedChallenge: challenge,
      expectedOrigin: origins,
      expectedRPID: rpId,
    });
  } catch (err) {
    logWarn("Veil WebAuthn registration verification rejected", { userId, message: err instanceof Error ? err.message : String(err) });
    return { outcome: "invalid" };
  }

  if (!verified.verified || !verified.registrationInfo) return { outcome: "invalid" };

  const { credential } = verified.registrationInfo;
  const publicKeyBase64 = Buffer.from(credential.publicKey).toString("base64");

  try {
    const result = await pool.query<WebauthnCredentialDbRow>(
      `INSERT INTO webauthn_credentials (user_id, credential_id, public_key, counter, device_label)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [userId, credential.id, publicKeyBase64, credential.counter, deviceLabel ?? null],
    );
    return { outcome: "registered", credential: mapSummary(result.rows[0]) };
  } catch (err) {
    // A real WebAuthn credential_id collision (webauthn_credentials_credential_id_unique)
    // — practically only reachable via a replayed/duplicated attestation,
    // since a genuine authenticator's credential id is unique by
    // construction. Reported as a distinct outcome rather than a 500.
    if (err instanceof Error && "code" in err && (err as { code?: string }).code === "23505") {
      return { outcome: "credential_already_registered" };
    }
    throw err;
  }
}

// -----------------------------------------------------------------------------
// Authentication ceremony
// -----------------------------------------------------------------------------

export type StartAuthenticationOutcome =
  | { outcome: "no_credentials" }
  | { outcome: "ok"; options: PublicKeyCredentialRequestOptionsJSON };

/** Scoped to the caller's OWN registered credential(s) — the browser's native picker only ever offers devices this account actually registered, never a blanket "any passkey on this machine" prompt. */
export async function startAuthentication(userId: string): Promise<StartAuthenticationOutcome> {
  const { rpId } = requireWebauthnConfig();

  const existing = await listCredentialIdsForUser(userId);
  if (existing.length === 0) return { outcome: "no_credentials" };

  const options = await generateAuthenticationOptions({
    rpID: rpId,
    allowCredentials: existing.map((id) => ({ id })),
    userVerification: "preferred",
  });

  await storeAuthenticationChallenge(userId, options.challenge, config.veilWebauthnChallengeTtlSeconds);
  return { outcome: "ok", options };
}

async function listCredentialIdsForUser(userId: string): Promise<string[]> {
  const result = await pool.query<{ credential_id: string }>(`SELECT credential_id FROM webauthn_credentials WHERE user_id = $1`, [userId]);
  return result.rows.map((r) => r.credential_id);
}

async function findCredentialForUser(userId: string, credentialId: string): Promise<WebauthnCredentialDbRow | undefined> {
  const result = await pool.query<WebauthnCredentialDbRow>(
    `SELECT * FROM webauthn_credentials WHERE user_id = $1 AND credential_id = $2`,
    [userId, credentialId],
  );
  return result.rows[0];
}

export type VerifyAuthenticationOutcome =
  | { outcome: "no_challenge" }
  | { outcome: "unknown_credential" }
  | { outcome: "invalid" }
  | { outcome: "authenticated"; unlockToken: string; expiresAt: string };

/**
 * Short-lived unlock TOKEN, not a bare `{success: true}` — deliberate, per
 * this feature's own explicit reasoning: a stale/replayed "success"
 * response body would otherwise be indefinitely reusable as proof of
 * unlock if it ever leaked (e.g. via a proxy log, a buggy client-side
 * cache). Binding "Veil is unlocked" to a fresh, random, short-TTL Redis
 * token (src/redis/veilWebauthn.ts's activateVeilUnlock) means that proof
 * expires on its own shortly regardless of what happens to the HTTP
 * response afterward, AND gives Panic Lock's trigger route
 * (src/veilPanicLockRegistry.ts) a concrete piece of server-side state it
 * can forcibly revoke on demand — a stateless "just check the JWT again"
 * design would have nothing for Panic Lock to actually invalidate.
 */
export async function verifyAuthentication(userId: string, response: unknown): Promise<VerifyAuthenticationOutcome> {
  const { rpId, origins } = requireWebauthnConfig();

  const challenge = await consumeAuthenticationChallenge(userId);
  if (!challenge) return { outcome: "no_challenge" };

  const candidateId = (response as { id?: unknown } | null)?.id;
  if (typeof candidateId !== "string" || !CREDENTIAL_ID_RE.test(candidateId)) {
    return { outcome: "unknown_credential" };
  }

  const row = await findCredentialForUser(userId, candidateId);
  if (!row) return { outcome: "unknown_credential" };

  const credential: WebAuthnCredential = {
    id: row.credential_id,
    publicKey: new Uint8Array(Buffer.from(row.public_key, "base64")),
    counter: Number(row.counter),
  };

  let verified: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
  try {
    verified = await verifyAuthenticationResponse({
      response: response as AuthenticationResponseJSON,
      expectedChallenge: challenge,
      expectedOrigin: origins,
      expectedRPID: rpId,
      credential,
    });
  } catch (err) {
    // Includes the library's own replay-protection rejection (a presented
    // signature counter that hasn't strictly advanced past the stored
    // value) — a real, expected failure mode for a replayed old assertion,
    // not a server bug, so this is logged at warn (not error) and reported
    // as a normal "invalid" outcome, never a 500.
    logWarn("Veil WebAuthn authentication verification rejected", { userId, message: err instanceof Error ? err.message : String(err) });
    return { outcome: "invalid" };
  }

  if (!verified.verified) return { outcome: "invalid" };

  await pool
    .query(`UPDATE webauthn_credentials SET counter = $1, last_used_at = now() WHERE id = $2`, [
      verified.authenticationInfo.newCounter,
      row.id,
    ])
    .catch((err: unknown) => {
      // The authentication itself already succeeded at this point — a
      // failure to persist the refreshed counter must not turn a real,
      // successful unlock into an error response. Logged loudly since a
      // stuck counter does weaken future replay protection for this one
      // credential until it's next successfully used.
      logError("Failed to persist refreshed WebAuthn counter after a successful Veil authentication", {
        userId,
        credentialRowId: row.id,
        message: err instanceof Error ? err.message : String(err),
      });
    });

  const unlockToken = randomBytes(32).toString("base64url");
  const expiresAt = await activateVeilUnlock(userId, unlockToken, config.veilUnlockTokenTtlSeconds);

  return { outcome: "authenticated", unlockToken, expiresAt };
}
