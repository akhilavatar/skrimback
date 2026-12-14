// -----------------------------------------------------------------------------
// src/services/cognitoAdminService.ts
//
// Phase 8 part 2 (backup codes): the ONLY module in this repo that calls
// AWS Cognito's ADMIN API surface — everything else here that talks to
// Cognito is JWKS-based JWT verification (src/auth/jwtVerifier.ts), which
// needs no AWS credentials at all (Cognito's JWKS public keys are public by
// design, confirmed in config.ts's own doc comment). Admin APIs are
// different: they require real AWS IAM credentials with
// cognito-idp:AdminGetUser and cognito-idp:AdminSetUserPassword permission
// on this service's execution role (an ECS task role in production — see
// .env.example's note next to COGNITO_REGION/COGNITO_USER_POOL_ID).
//
// This module deliberately passes NO explicit `credentials` to the SDK
// client — unlike main-app's BROWSER use of this same SDK family (Phase 8
// part 1's passkey work, which needs a placeholder credentials object
// purely to satisfy the browser runtime's signing step for APIs Cognito
// doesn't actually IAM-authorize). This is a Node/server context: the
// SDK's default Node credential provider chain resolves real credentials
// from the environment/ECS container/instance metadata automatically, and
// these two Admin APIs DO require real IAM authorization (unlike
// StartWebAuthnRegistration et al in Part 1, which explicitly documents
// "IAM policies aren't evaluated" for that operation — Admin APIs have no
// such exemption).
//
// Why these two specific APIs: Phase 8 part 2's confirmed design (B) is
// that backup-code redemption resets the account's password server-side,
// then the CLIENT re-signs-in through the existing, already-tested SRP
// `signIn()` path in main-app (cognitoClient.ts) — never minting or
// transporting raw Cognito tokens over a non-Cognito HTTP response. That
// needs exactly one Admin write (AdminSetUserPassword) plus one Admin read
// (AdminGetUser, to resolve whatever identifier the caller typed — which
// may be an alias like email, not necessarily the canonical Cognito
// username — to the SAME `sub` every other table in this repo already
// keys user data by; see src/backupCodeRegistry.ts's redeem handler for
// why this resolution must happen before backup_codes is ever queried).
// -----------------------------------------------------------------------------

import {
  CognitoIdentityProviderClient,
  AdminGetUserCommand,
  AdminSetUserPasswordCommand,
  ListUsersCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { config } from "../config.js";
import { pool } from "../db/pool.js";

// Local test login (LOCAL_TEST_LOGIN=true, no AWS): there is no Cognito, so
// the lookups below read the users table instead (username ↔ id), local
// accounts count as email-verified, and setting a password isn't possible.
const local = () => config.localTestLogin.enabled;
async function localUserBy(column: "username" | "user_id", value: string) {
  const r = await pool.query<{ user_id: string; username: string | null }>(
    `SELECT user_id, username FROM users WHERE ${column === "username" ? "lower(username) = lower($1)" : "user_id = $1"} LIMIT 1`, [value]);
  return r.rows[0] ?? null;
}

let cachedClient: CognitoIdentityProviderClient | null = null;

function getClient(): CognitoIdentityProviderClient {
  if (!cachedClient) {
    cachedClient = new CognitoIdentityProviderClient({ region: config.jwt.region });
  }
  return cachedClient;
}

export interface ResolvedCognitoUser {
  /** The Cognito `sub` — same identity every other table in this repo (devices, prekey_bundles, etc.) keys `user_id` by. */
  sub: string;
  /** The CANONICAL Cognito username (not necessarily what the caller typed, e.g. an email alias) — this is what AdminSetUserPassword's `Username` parameter needs. */
  username: string;
}

/**
 * Resolves whatever the caller typed (canonical Cognito username OR a
 * configured alias like email — AdminGetUser's own docs confirm "the value
 * of this parameter is typically your user's username, but it can be any
 * of their alias attributes") to the canonical username + sub.
 *
 * Returns null (not a thrown error) specifically for "no such user" —
 * src/backupCodeRegistry.ts's redeem handler folds this into the EXACT
 * same generic "invalid code" response an actual wrong-code guess gets, so
 * this endpoint never lets a caller distinguish "no such account" from
 * "wrong code" via the response shape. Any other error (throttling,
 * network, misconfiguration) is rethrown and handled like every other
 * unexpected error in this repo (propagates to centralizedErrorHandler).
 */
export async function resolveCognitoUser(usernameOrAlias: string): Promise<ResolvedCognitoUser | null> {
  if (local()) { const u = await localUserBy("username", usernameOrAlias); return u?.username ? { sub: u.user_id, username: u.username } : null; }
  const client = getClient();
  try {
    const result = await client.send(
      new AdminGetUserCommand({ UserPoolId: config.jwt.userPoolId, Username: usernameOrAlias }),
    );
    const sub = result.UserAttributes?.find((attr) => attr.Name === "sub")?.Value;
    const username = result.Username;
    if (!sub || !username) return null;
    return { sub, username };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "UserNotFoundException") {
      return null;
    }
    throw err;
  }
}

/**
 * Reverse of `resolveCognitoUser` above: given a KNOWN `sub` (the JWT
 * subject of an already-verified access token — never a caller-typed
 * value), resolves the canonical Cognito username. Used by the QR-pairing
 * flow (src/redis/qrPairing.ts's `startPairing`) so Device A's own
 * authenticated identity, not a client-supplied field, determines the
 * username later handed to Device B — see CLAUDE.md's QR-pairing section
 * on why the username must never be embedded in the QR payload itself.
 *
 * `sub` is filterable via Cognito's ListUsers `Filter` parameter (AWS docs
 * list it alongside username/email/phone_number/etc). Returns null (not a
 * thrown error) if zero or more-than-one user matches — `sub` is unique in
 * a real user pool, so more-than-one is not expected, but this treats that
 * as "can't safely resolve" rather than guessing which match is right.
 */
export async function resolveUsernameForSub(sub: string): Promise<string | null> {
  if (local()) return (await localUserBy("user_id", sub))?.username ?? null;
  const client = getClient();
  const escapedSub = sub.replace(/"/g, '\\"');
  const result = await client.send(
    new ListUsersCommand({
      UserPoolId: config.jwt.userPoolId,
      Filter: `sub = "${escapedSub}"`,
      Limit: 2,
    }),
  );
  const users = result.Users ?? [];
  if (users.length !== 1) return null;
  return users[0].Username ?? null;
}

export interface CognitoVerificationStatus {
  emailVerified: boolean;
  phoneVerified: boolean;
}

/**
 * Feature: real Account Verification (via existing Cognito status) — see
 * `GET /users/me/verification-status` (src/userProfileRegistry.ts) for the
 * full framing: this is intentionally a lightweight, honest "verified
 * contact info" signal, not a new identity/KYC verification system. Reuses
 * the SAME `ListUsersCommand` `sub`-filter query `resolveUsernameForSub`
 * above already uses — one Admin API call, since `email_verified`/
 * `phone_number_verified` come back in that SAME response's `Attributes`
 * list, with no separate `AdminGetUser` round trip needed.
 *
 * Returns null if `sub` doesn't resolve to exactly one real Cognito user —
 * should not happen for an already-JWT-verified caller (same "can't safely
 * resolve" posture as `resolveUsernameForSub`), but callers must treat this
 * as "cannot determine verification status" (fail closed to unverified),
 * never assume verified.
 */
export async function getCognitoVerificationStatus(sub: string): Promise<CognitoVerificationStatus | null> {
  if (local()) return (await localUserBy("user_id", sub)) ? { emailVerified: true, phoneVerified: false } : null;
  const client = getClient();
  const escapedSub = sub.replace(/"/g, '\\"');
  const result = await client.send(
    new ListUsersCommand({
      UserPoolId: config.jwt.userPoolId,
      Filter: `sub = "${escapedSub}"`,
      Limit: 2,
    }),
  );
  const users = result.Users ?? [];
  if (users.length !== 1) return null;
  const attributes = users[0].Attributes ?? [];
  const emailVerified = attributes.find((attr) => attr.Name === "email_verified")?.Value === "true";
  const phoneVerified = attributes.find((attr) => attr.Name === "phone_number_verified")?.Value === "true";
  return { emailVerified, phoneVerified };
}

/**
 * Sets a NEW permanent password for the resolved account. This is the
 * entire "issuance" step of design (B) — no tokens are minted or returned
 * by this service or by backupCodeRegistry.ts; the client is expected to
 * immediately call the existing SRP sign-in path with this new password.
 *
 * Real, intentional side effect: this GIVES a password to an account that
 * may never have had one (e.g. a passkey-only signup, per Cognito's
 * passwordless SignUp behavior documented in Phase 8 part 1's research) —
 * an accepted consequence of recovery, not a bug.
 *
 * `InvalidPasswordException` (the new password doesn't meet this pool's
 * REAL password policy, which this backend has no other way to know in
 * advance) is left to propagate — src/backupCodeRegistry.ts's redeem
 * handler catches that one specific case and turns it into a client-facing
 * message; every other error propagates like elsewhere in this repo
 * (next(err) -> centralizedErrorHandler, 500).
 */
export async function adminSetPassword(canonicalUsername: string, newPassword: string): Promise<void> {
  if (local()) throw new Error("Passwords don't exist in local test login mode.");
  const client = getClient();
  await client.send(
    new AdminSetUserPasswordCommand({
      UserPoolId: config.jwt.userPoolId,
      Username: canonicalUsername,
      Password: newPassword,
      Permanent: true,
    }),
  );
}
