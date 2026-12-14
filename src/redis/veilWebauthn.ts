// -----------------------------------------------------------------------------
// src/redis/veilWebauthn.ts
//
// Feature: real WebAuthn biometric unlock for Veil + real Panic Lock.
//
// Two independent pieces of EPHEMERAL state, both Redis-backed (no Postgres
// migration for either — same "ephemeral room/session sub-state lives in
// Redis" convention as QR pairing/polls/presence, not the durable
// webauthn_credentials/veil_security_settings tables in migration
// 1735500000000_veil-webauthn-panic-lock.cjs):
//
//   1. WebAuthn CEREMONY CHALLENGES (registration + authentication). A
//      challenge is single-use by construction (consumeXChallenge is an
//      atomic GETDEL — Redis's own atomic single-command primitive, not a
//      client-side read-then-delete race) and short-lived
//      (VEIL_WEBAUTHN_CHALLENGE_TTL_SECONDS). At most one outstanding
//      challenge per (userId, ceremony type) at a time — starting a new
//      ceremony overwrites any prior unconsumed challenge for that same
//      user, same "at most one active X per scope" precedent as QR
//      pairing's one-active-pairing-per-connection / Phase 11's
//      one-active-poll-per-room.
//   2. VEIL "SESSION UNLOCK" STATE. Confirmed by grep before this feature:
//      no such state existed ANYWHERE in this repo before now — Veil's PIN
//      gate and clock mode were previously confirmed pure main-app
//      client-side concerns with zero server involvement (see CLAUDE.md's
//      "Feature: Veil destructive-timer support" section). This feature is
//      what INTRODUCES the first real server-tracked "is Veil currently
//      unlocked for this user" signal: a successful WebAuthn authentication
//      (src/services/veilWebauthnService.ts's verifyAuthentication) writes
//      a short-lived `veil-unlock:{userId}` key holding an opaque token;
//      Panic Lock's trigger route (src/veilPanicLockRegistry.ts) deletes
//      that same key to force immediate re-authentication. The token value
//      itself is never re-verified against anything (there is no separate
//      "present this token back" endpoint) — its PRESENCE in Redis is the
//      entire signal; GET /veil/webauthn/unlock-status simply reports
//      whether that signal is currently live, which is what lets Panic
//      Lock's invalidation actually be observed/tested end-to-end.
// -----------------------------------------------------------------------------

import { redis } from "./client.js";
import { logError } from "../logger.js";

const REG_CHALLENGE_PREFIX = "veil-webauthn-reg-challenge:";
const AUTH_CHALLENGE_PREFIX = "veil-webauthn-auth-challenge:";
const UNLOCK_PREFIX = "veil-unlock:";

function regChallengeKey(userId: string): string {
  return `${REG_CHALLENGE_PREFIX}${userId}`;
}

function authChallengeKey(userId: string): string {
  return `${AUTH_CHALLENGE_PREFIX}${userId}`;
}

function unlockKey(userId: string): string {
  return `${UNLOCK_PREFIX}${userId}`;
}

// -----------------------------------------------------------------------------
// Registration ceremony challenge
// -----------------------------------------------------------------------------

export async function storeRegistrationChallenge(userId: string, challenge: string, ttlSeconds: number): Promise<void> {
  await redis.set(regChallengeKey(userId), challenge, "EX", ttlSeconds);
}

/** Atomic GETDEL — single-use: a second verify attempt against the same challenge always sees `null`, never a replay of the first. */
export async function consumeRegistrationChallenge(userId: string): Promise<string | null> {
  try {
    return await redis.getdel(regChallengeKey(userId));
  } catch (err) {
    logError("Failed to consume Veil WebAuthn registration challenge from Redis", {
      userId,
      message: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

// -----------------------------------------------------------------------------
// Authentication ceremony challenge
// -----------------------------------------------------------------------------

export async function storeAuthenticationChallenge(userId: string, challenge: string, ttlSeconds: number): Promise<void> {
  await redis.set(authChallengeKey(userId), challenge, "EX", ttlSeconds);
}

/** Atomic GETDEL — same single-use reasoning as consumeRegistrationChallenge above. */
export async function consumeAuthenticationChallenge(userId: string): Promise<string | null> {
  try {
    return await redis.getdel(authChallengeKey(userId));
  } catch (err) {
    logError("Failed to consume Veil WebAuthn authentication challenge from Redis", {
      userId,
      message: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

// -----------------------------------------------------------------------------
// Session-level "Veil is unlocked" state
// -----------------------------------------------------------------------------

export interface VeilUnlockStatus {
  active: boolean;
  expiresAt: string | null;
}

/** Called on a successful WebAuthn authentication (veilWebauthnService.ts's verifyAuthentication) — marks Veil unlocked for `ttlSeconds`. */
export async function activateVeilUnlock(userId: string, token: string, ttlSeconds: number): Promise<string> {
  await redis.set(unlockKey(userId), token, "EX", ttlSeconds);
  return new Date(Date.now() + ttlSeconds * 1000).toISOString();
}

/**
 * Panic Lock's actual server-side effect (src/veilPanicLockRegistry.ts's
 * POST /veil/panic-lock/trigger): forcibly clears any active unlock state
 * for `userId`, regardless of how much of its TTL remained. Returns
 * whether a key genuinely existed and was removed — lets the trigger route
 * report honestly whether there was anything to invalidate, rather than
 * always claiming success.
 */
export async function clearVeilUnlock(userId: string): Promise<boolean> {
  const removed = await redis.del(unlockKey(userId));
  return removed > 0;
}

/** Backs GET /veil/webauthn/unlock-status — lets a client (or this feature's own tests) observe the exact effect of activateVeilUnlock/clearVeilUnlock. */
export async function getVeilUnlockStatus(userId: string): Promise<VeilUnlockStatus> {
  const ttlMs = await redis.pttl(unlockKey(userId));
  if (ttlMs <= 0) return { active: false, expiresAt: null };
  return { active: true, expiresAt: new Date(Date.now() + ttlMs).toISOString() };
}
