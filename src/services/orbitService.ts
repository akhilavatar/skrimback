// -----------------------------------------------------------------------------
// src/services/orbitService.ts
//
// Orbit v1, Phase 1 — safety-critical backend. See migration
// 1732900000000_orbit-safety-backend.cjs's doc comment for the full schema
// design rationale and the main-app source confirmations (mood/safety-mode/
// gender enum values, filtering direction) this was built against.
//
// `userId` throughout is the Cognito `sub`, same convention as every other
// user-keyed table in this repo.
// -----------------------------------------------------------------------------

import { randomUUID } from "node:crypto";
import { pool } from "../db/pool.js";
import { encodeGeohash, geohashCellsWithinRadius, DEFAULT_GEOHASH_PRECISION } from "../utils/geohash.js";
import { getCognitoVerificationStatus } from "./cognitoAdminService.js";
import { logWarn, logError } from "../logger.js";
import { createNotification } from "./notificationsService.js";

export const ORBIT_GENDERS = ["male", "female", "other"] as const;
export type OrbitGender = (typeof ORBIT_GENDERS)[number];

export const ORBIT_MOODS = ["want_to_chat", "busy", "looking_for_friends", "study_partner", "invisible"] as const;
export type OrbitMood = (typeof ORBIT_MOODS)[number];

export const ORBIT_PRESENCE_DURATIONS = ["15m", "1h", "3h", "always"] as const;
export type OrbitPresenceDuration = (typeof ORBIT_PRESENCE_DURATIONS)[number];

export const ORBIT_SAFETY_MODES = ["off", "women_only", "verified_only", "nobody_first"] as const;
export type OrbitSafetyMode = (typeof ORBIT_SAFETY_MODES)[number];

const DURATION_MS: Record<OrbitPresenceDuration, number | null> = {
  "15m": 15 * 60 * 1000,
  "1h": 60 * 60 * 1000,
  "3h": 3 * 60 * 60 * 1000,
  always: null,
};

const MAX_NEARBY_RESULTS = 100;

/**
 * Feature: real Discovery Radius — matches main-app's own
 * `DEFAULT_SETTINGS.radiusKm` (useOrbit.ts) exactly, and the
 * `orbit_presence.discovery_radius_km` column's own DB default (migration
 * 1735400000000) — kept as one named constant so the two never drift.
 */
const DEFAULT_DISCOVERY_RADIUS_KM = 10;

/**
 * Feature: safety-critical 18+ hard gate on Orbit presence updates. This is
 * SEPARATE from, and stricter than, `orbit_profiles.age`'s existing
 * self-reported `>= 18` zod/DB check (upsertProfileSchema, migration
 * 1732900000000) — that check trusts whatever age the client submits; this
 * one is enforced from `users.date_of_birth`, which nothing in this
 * codebase lets a client set to an untrue value any more easily than any
 * other profile field, but which is still fundamentally self-reported (no
 * real government-id verification exists anywhere in this repo). Documented
 * plainly: this hard gate can only reject an account that HAS a
 * `date_of_birth` on file indicating under 18 — an account with no
 * `date_of_birth` at all falls back to the pre-existing, weaker,
 * self-reported `orbit_profiles.age` check as its only gate. See
 * `updatePresence`'s doc comment below for the full enforcement point.
 */
const MIN_ORBIT_AGE = 18;

// -----------------------------------------------------------------------------
// Profile
// -----------------------------------------------------------------------------

export interface OrbitProfileRow {
  userId: string;
  /** The caller's own opaque identifier — safe to return here since a user always already knows their own real identity. Never derive a STRANGER's userId->publicId mapping via this shape; see resolvePublicId/mapUserIdsToPublicIds below for that. */
  publicId: string;
  nickname: string;
  avatar: string | null;
  interests: string[];
  age: number;
  gender: OrbitGender;
  bio: string | null;
  verified: boolean;
  updatedAt: string;
}

interface OrbitProfileDbRow {
  user_id: string;
  public_id: string;
  nickname: string;
  avatar: string | null;
  interests: string[];
  age: number;
  gender: OrbitGender;
  bio: string | null;
  verified: boolean;
  updated_at: string;
}

function mapProfile(row: OrbitProfileDbRow): OrbitProfileRow {
  return {
    userId: row.user_id,
    publicId: row.public_id,
    nickname: row.nickname,
    avatar: row.avatar,
    interests: row.interests ?? [],
    age: row.age,
    gender: row.gender,
    bio: row.bio,
    verified: row.verified,
    updatedAt: row.updated_at,
  };
}

export interface UpsertProfileInput {
  nickname: string;
  avatar?: string;
  interests?: string[];
  age: number;
  gender: OrbitGender;
  bio?: string;
}

/**
 * Feature: real Account Verification (via existing Cognito status) —
 * CORRECTED from the original Phase 1 design. `verified` used to be a
 * manually-set/admin-set flag with no admin surface ever built to set it —
 * in practice always false, a real "Mock verify" badge (see
 * `GET /users/me/verification-status`'s doc comment,
 * src/userProfileRegistry.ts, for the full framing). It is now
 * automatically derived from the caller's own real Cognito
 * `email_verified`/`phone_number_verified` attributes (`isVerified =
 * emailVerified || phoneVerified` — "at least one confirmed contact
 * method"), refreshed at every Orbit profile upsert — the one natural,
 * already-existing touchpoint where this service has the caller's own
 * userId in hand, without adding a live Cognito Admin API call to
 * `findNearby` (which would mean one such call per candidate returned, up
 * to `MAX_NEARBY_RESULTS` per request — does not scale, and this repo has
 * no batch-Cognito-lookup mechanism to make it cheap).
 *
 * Still NOT client-writable in the sense that matters: the request body
 * has no `verified` field (unchanged — `upsertProfileSchema` never
 * declared one), and a client cannot set this to anything other than
 * whatever Cognito's own real attribute state says. The one accepted
 * trade-off, stated plainly: the Orbit "verified" badge only refreshes
 * when the user next edits their Orbit profile, not the instant their
 * Cognito verification status changes — `GET /users/me/verification-status`
 * is always live or a caller checking their OWN status, and
 * `updateOrbitVerifiedFlag` (below) gives that same route a best-effort
 * way to also refresh an existing Orbit profile's cached badge immediately.
 *
 * A Cognito lookup failure (network hiccup, throttling) does NOT fail
 * profile creation/update — `computeVerifiedOrUndefined` returns
 * `undefined` in that case, and the SQL below `COALESCE`s to `false` on
 * INSERT (nothing to fall back to yet) or leaves an existing row's
 * `verified` value untouched on UPDATE (never downgrades a
 * previously-verified user just because one lookup hiccuped).
 */
async function computeVerifiedOrUndefined(userId: string): Promise<boolean | undefined> {
  try {
    const status = await getCognitoVerificationStatus(userId);
    if (!status) return undefined;
    return status.emailVerified || status.phoneVerified;
  } catch (err) {
    logWarn("Failed to resolve Cognito verification status for Orbit profile upsert", {
      userId,
      error: err instanceof Error ? err.message : String(err),
    });
    return undefined;
  }
}

/**
 * Creates or updates the caller's own Orbit profile. `verified` — see
 * `computeVerifiedOrUndefined`'s doc comment above for how this is now
 * derived; still never a caller-supplied `UpsertProfileInput` field.
 *
 * `public_id` gets the SAME "generated fresh, but only on INSERT" treatment
 * for a different structural reason: it's app-generated (`randomUUID()`,
 * migration 1733100000000_orbit-public-id.cjs's convention) and deliberately
 * absent from the `ON CONFLICT DO UPDATE SET` list — a user's public_id
 * must stay stable across profile edits, since a counterparty may already
 * hold a reference to it (a pending icebreaker request, a block).
 */
export async function upsertProfile(userId: string, input: UpsertProfileInput): Promise<OrbitProfileRow> {
  const newPublicId = randomUUID();
  const verified = await computeVerifiedOrUndefined(userId);
  const result = await pool.query<OrbitProfileDbRow>(
    `INSERT INTO orbit_profiles (user_id, public_id, nickname, avatar, interests, age, gender, bio, verified)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE($9, false))
     ON CONFLICT (user_id) DO UPDATE SET
       nickname = excluded.nickname,
       avatar = excluded.avatar,
       interests = excluded.interests,
       age = excluded.age,
       gender = excluded.gender,
       bio = excluded.bio,
       verified = COALESCE($9, orbit_profiles.verified),
       updated_at = now()
     RETURNING user_id, public_id, nickname, avatar, interests, age, gender, bio, verified, updated_at`,
    [userId, newPublicId, input.nickname, input.avatar ?? null, input.interests ?? [], input.age, input.gender, input.bio ?? null, verified ?? null],
  );
  return mapProfile(result.rows[0]);
}

/**
 * Best-effort refresh of an EXISTING Orbit profile's cached `verified`
 * badge from live Cognito status, without waiting for the user's next
 * profile edit — called (non-fatally) from `GET
 * /users/me/verification-status` (src/userProfileRegistry.ts) so checking
 * your own verification status also keeps your Orbit badge fresh. A plain
 * `UPDATE`, not an upsert — a no-op if the caller has no Orbit profile at
 * all (nothing to refresh; `upsertProfile` above is what sets it on first
 * creation).
 */
export async function updateOrbitVerifiedFlag(userId: string, verified: boolean): Promise<void> {
  await pool.query("UPDATE orbit_profiles SET verified = $2, updated_at = now() WHERE user_id = $1", [userId, verified]);
}

export async function getProfile(userId: string): Promise<OrbitProfileRow | undefined> {
  const result = await pool.query<OrbitProfileDbRow>(
    "SELECT user_id, public_id, nickname, avatar, interests, age, gender, bio, verified, updated_at FROM orbit_profiles WHERE user_id = $1",
    [userId],
  );
  const row = result.rows[0];
  return row ? mapProfile(row) : undefined;
}

// -----------------------------------------------------------------------------
// Identifier boundary — public_id <-> user_id resolution. THE ONLY place
// (besides revealRequest, further below) that ever translates between the
// two. Every other function in this file that needs to serialize a
// STRANGER's identity to a client must go through one of these, never
// return a raw user_id for anyone but the calling user themselves.
// -----------------------------------------------------------------------------

/**
 * Resolves an opaque public_id to the real user_id behind it — used
 * wherever a client supplies a public_id as a request target (icebreaker
 * requests, block, report). Returns undefined if no profile has that
 * public_id, which callers must treat as a hard rejection, NOT a silent
 * fallback to treating the input as a raw user_id — accepting a
 * client-supplied value that merely LOOKS like an id (e.g. a real user_id
 * guessed by an attacker) as if it were a resolved one would completely
 * defeat the point of this boundary.
 */
export async function resolvePublicId(publicId: string): Promise<string | undefined> {
  const result = await pool.query<{ user_id: string }>(
    "SELECT user_id FROM orbit_profiles WHERE public_id = $1",
    [publicId],
  );
  return result.rows[0]?.user_id;
}

/**
 * Batch-resolves real user_ids to their public_ids — used when serializing
 * a LIST of requests (each naming a counterparty by real user_id
 * internally) out to a client. A user_id with no Orbit profile (should not
 * happen in practice — see createRequest's own "sender must have a
 * profile" check below, and every request target is itself resolved FROM
 * a public_id at creation time, so it's guaranteed to have had a profile
 * at that point) is simply omitted from the returned map; callers must
 * treat a missing entry as "cannot safely disclose", never fall back to
 * the real user_id.
 */
export async function mapUserIdsToPublicIds(userIds: string[]): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map();
  const result = await pool.query<{ user_id: string; public_id: string }>(
    "SELECT user_id, public_id FROM orbit_profiles WHERE user_id = ANY($1::text[])",
    [userIds],
  );
  return new Map(result.rows.map((row) => [row.user_id, row.public_id]));
}

// -----------------------------------------------------------------------------
// Presence — the one place raw coordinates ever touch this server.
// -----------------------------------------------------------------------------

export type UpdatePresenceOutcome =
  | { outcome: "updated"; presence: OrbitPresenceSummary }
  | { outcome: "no_profile" }
  | { outcome: "underage" }
  | { outcome: "needs_dob" };

export interface OrbitPresenceSummary {
  userId: string;
  mood: OrbitMood;
  expiresAt: string | null;
  lastSeenAt: string;
}

/**
 * SAFETY-CRITICAL: the hard 18+ gate on Orbit presence updates (see
 * `MIN_ORBIT_AGE`'s doc comment for exactly what this can and can't catch).
 * Reads `users.date_of_birth` (migration 1735400000000) directly — computed
 * via Postgres's own `age()` function (calendar-aware, not a naive
 * year-subtraction) against `current_date`, entirely server-side, so there
 * is no client-supplied age or host-timezone round-trip involved (the
 * exact class of bug Phase 15's `combineEventDateTime` hit once already —
 * avoided here by never touching a JS `Date` for this calculation at all).
 * Returns `false` (not underage / cannot determine) when the caller has no
 * `date_of_birth` on file — see this function's only caller,
 * `updatePresence`, for why that's the correct, documented fallback rather
 * than a block.
 */
/**
 * Medium round 6 (ORB-B07/B23): Orbit's age status from the real date of
 * birth on file. "no_dob" means nothing is on file, so the app must ask for
 * it before Orbit can be used.
 */
export async function orbitAgeStatus(userId: string): Promise<"ok" | "underage" | "no_dob"> {
  const result = await pool.query<{ computed_age: number | null }>(
    `SELECT EXTRACT(YEAR FROM age(current_date, date_of_birth))::int AS computed_age
     FROM users WHERE user_id = $1`,
    [userId],
  );
  const age = result.rows[0]?.computed_age;
  if (age === null || age === undefined) return "no_dob";
  return age < MIN_ORBIT_AGE ? "underage" : "ok";
}

async function isCallerUnderage(userId: string): Promise<boolean> {
  const result = await pool.query<{ computed_age: number }>(
    `SELECT EXTRACT(YEAR FROM age(current_date, date_of_birth))::int AS computed_age
     FROM users WHERE user_id = $1 AND date_of_birth IS NOT NULL`,
    [userId],
  );
  const row = result.rows[0];
  if (!row) return false;
  return row.computed_age < MIN_ORBIT_AGE;
}

/**
 * Safety-critical data flow, confirmed and documented per this task's own
 * explicit requirement: `lat`/`lon` arrive here as plain request-body
 * numbers (validated by src/validators/orbitSchemas.ts's
 * updatePresenceSchema) and are used ONLY as local function arguments to
 * `encodeGeohash` on the very next line. Neither value is ever passed to
 * `pool.query` (the only thing persisted is the derived geohash string),
 * never passed to any logger call in this function, and never included in
 * this function's return value (`OrbitPresenceSummary` has no lat/lon
 * field at all — not even the requesting user's own read-back). Once
 * `encodeGeohash` returns, the raw `lat`/`lon` local variables are simply
 * unused/dropped by normal JS garbage collection; there is no code path
 * anywhere below this point that can reintroduce them.
 *
 * Requires the caller to already have an orbit_profiles row
 * (orbit_presence.user_id REFERENCES orbit_profiles.user_id) — returns
 * "no_profile" rather than throwing an FK-violation error if not, so the
 * route layer can give a clear "create your profile first" response.
 *
 * SAFETY-CRITICAL, checked BEFORE the upsert: `isCallerUnderage` — a real
 * `date_of_birth` on file indicating under 18 rejects the ENTIRE presence
 * update outright ("underage"), never partially applying it. This is a new,
 * additional gate — Orbit previously had NO enforcement beyond the
 * self-reported `orbit_profiles.age >= 18` check at profile-creation time.
 *
 * Feature: real Discovery Radius + Age Filter — `radiusKm`/`ageMin`/
 * `ageMax` are all OPTIONAL (backward-compatible: a pre-existing client
 * that only ever sent `{lat, lon, mood, duration}` gets byte-identical
 * behavior — its radius/age columns simply keep their existing/default
 * value via the `COALESCE` below). See `findNearby`'s doc comment for
 * exactly how these are enforced at match time.
 *
 * Upsert-in-place only (user_id is the table's PRIMARY KEY) — never an
 * append-only history row, per this task's explicit instruction.
 */
export async function updatePresence(
  userId: string,
  input: {
    lat: number;
    lon: number;
    mood: OrbitMood;
    duration: OrbitPresenceDuration;
    radiusKm?: number;
    /** `null` explicitly clears a previously-set age filter (distinct from `undefined`, which leaves it untouched) — see the `ageFilterTouched` boolean below for why this can't be inferred from the value alone. */
    ageMin?: number | null;
    ageMax?: number | null;
  },
): Promise<UpdatePresenceOutcome> {
  const ageStatus = await orbitAgeStatus(userId);
  if (ageStatus === "underage") return { outcome: "underage" };
  // Medium round 6 (ORB-B23): Orbit needs a real date of birth on file.
  if (ageStatus === "no_dob") return { outcome: "needs_dob" };

  const geohashCell = encodeGeohash(input.lat, input.lon, DEFAULT_GEOHASH_PRECISION);
  const durationMs = DURATION_MS[input.duration];
  const expiresAt = durationMs === null ? null : new Date(Date.now() + durationMs).toISOString();
  // Whether THIS call touched the age filter at all — computed in JS, not
  // inferred from whether $6/$7 are SQL NULL, since an explicit {ageMin:
  // null, ageMax: null} (clearing the filter) is indistinguishable from
  // "omitted" at the SQL value level alone.
  const ageFilterTouched = input.ageMin !== undefined || input.ageMax !== undefined;

  try {
    const result = await pool.query<{ user_id: string; mood: OrbitMood; expires_at: string | null; last_seen_at: string }>(
      `INSERT INTO orbit_presence (user_id, mood, expires_at, last_known_geohash_cell, last_seen_at, discovery_radius_km, age_filter_min, age_filter_max)
       VALUES ($1, $2, $3, $4, now(), COALESCE($5, ${DEFAULT_DISCOVERY_RADIUS_KM}), $7, $8)
       ON CONFLICT (user_id) DO UPDATE SET
         mood = excluded.mood,
         expires_at = excluded.expires_at,
         last_known_geohash_cell = excluded.last_known_geohash_cell,
         last_seen_at = now(),
         discovery_radius_km = COALESCE($5, orbit_presence.discovery_radius_km),
         age_filter_min = CASE WHEN $6 THEN $7 ELSE orbit_presence.age_filter_min END,
         age_filter_max = CASE WHEN $6 THEN $8 ELSE orbit_presence.age_filter_max END
       RETURNING user_id, mood, expires_at, last_seen_at`,
      [userId, input.mood, expiresAt, geohashCell, input.radiusKm ?? null, ageFilterTouched, input.ageMin ?? null, input.ageMax ?? null],
    );
    const row = result.rows[0];
    return {
      outcome: "updated",
      presence: { userId: row.user_id, mood: row.mood, expiresAt: row.expires_at, lastSeenAt: row.last_seen_at },
    };
  } catch (err) {
    if (isForeignKeyViolation(err)) return { outcome: "no_profile" };
    throw err;
  }
}

/**
 * Improvements round 8 (SET-I08): "Stop sharing location" in Privacy Center.
 * Ends the caller's Orbit presence now, so nobody nearby sees them until
 * they open Orbit again. Their saved preferences stay.
 */
export async function stopPresence(userId: string): Promise<boolean> {
  const result = await pool.query(
    `UPDATE orbit_presence SET expires_at = now()
     WHERE user_id = $1 AND (expires_at IS NULL OR expires_at > now())`,
    [userId],
  );
  return (result.rowCount ?? 0) > 0;
}

// -----------------------------------------------------------------------------
// Feature: real Discovery Radius + Age Filter — a dedicated, lightweight
// preferences update, independent of `updatePresence` above. Unlike that
// function, this does NOT require a fresh lat/lon (or mood/duration) —
// main-app's real Orbit settings sheet lets a user change their radius/age
// filter pills without necessarily re-triggering a location fix (see
// OrbitSettingsSheet.tsx's `handleUpdate`), so a client can adjust these
// without pretending it also has a new GPS fix to report. Requires an
// EXISTING `orbit_presence` row (mood/geohash have no sensible default to
// insert with here) — "no_presence" if none exists yet, telling the
// caller to call `updatePresence` (a full presence update) first.
// -----------------------------------------------------------------------------

export interface OrbitPreferences {
  radiusKm: number;
  ageMin: number | null;
  ageMax: number | null;
  /** Medium round 6 (ORB-B19): read back so a new device doesn't reset them. Only on GET. */
  mood?: OrbitMood | null;
  expiresAt?: string | null;
}

/** Returns the caller's stored preferences, or the documented defaults (radiusKm: DEFAULT_DISCOVERY_RADIUS_KM, no age filter) if they have no presence row yet — mirrors this file's `defaultProfile`-style "sensible default, nothing persisted" convention. */
export async function getPreferences(userId: string): Promise<OrbitPreferences> {
  const result = await pool.query<{ discovery_radius_km: number; age_filter_min: number | null; age_filter_max: number | null; mood: OrbitMood; expires_at: string | null }>(
    "SELECT discovery_radius_km, age_filter_min, age_filter_max, mood, expires_at FROM orbit_presence WHERE user_id = $1",
    [userId],
  );
  const row = result.rows[0];
  if (!row) return { radiusKm: DEFAULT_DISCOVERY_RADIUS_KM, ageMin: null, ageMax: null, mood: null, expiresAt: null };
  return { radiusKm: row.discovery_radius_km, ageMin: row.age_filter_min, ageMax: row.age_filter_max, mood: row.mood, expiresAt: row.expires_at };
}

export type UpdatePreferencesOutcome = { outcome: "updated"; preferences: OrbitPreferences } | { outcome: "no_presence" };

/**
 * At least one of `radiusKm`/`ageMin`/`ageMax` is required (enforced by
 * `updatePreferencesSchema`'s `.refine`, src/validators/orbitSchemas.ts,
 * before this is ever called). `ageMin`/`ageMax` are updated TOGETHER as a
 * pair whenever either is present in this call (matching `updatePresence`'s
 * own CASE logic above) — a caller clearing the age filter sends both as
 * `null`/omitted together, not one at a time, so there's no ambiguous
 * partial state where only one bound is real and the other is stale.
 */
export async function updatePreferencesOnly(
  userId: string,
  input: { radiusKm?: number; ageMin?: number | null; ageMax?: number | null },
): Promise<UpdatePreferencesOutcome> {
  const result = await pool.query<{ discovery_radius_km: number; age_filter_min: number | null; age_filter_max: number | null }>(
    `UPDATE orbit_presence SET
       discovery_radius_km = COALESCE($2, discovery_radius_km),
       age_filter_min = CASE WHEN $3 THEN $4 ELSE age_filter_min END,
       age_filter_max = CASE WHEN $3 THEN $5 ELSE age_filter_max END
     WHERE user_id = $1
     RETURNING discovery_radius_km, age_filter_min, age_filter_max`,
    [userId, input.radiusKm ?? null, input.ageMin !== undefined || input.ageMax !== undefined, input.ageMin ?? null, input.ageMax ?? null],
  );
  const row = result.rows[0];
  if (!row) return { outcome: "no_presence" };
  return {
    outcome: "updated",
    preferences: { radiusKm: row.discovery_radius_km, ageMin: row.age_filter_min, ageMax: row.age_filter_max },
  };
}

const PG_FOREIGN_KEY_VIOLATION = "23503";
function isForeignKeyViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: unknown }).code === PG_FOREIGN_KEY_VIOLATION;
}

// -----------------------------------------------------------------------------
// Safety mode
// -----------------------------------------------------------------------------

export async function getSafetyMode(userId: string): Promise<OrbitSafetyMode> {
  const result = await pool.query<{ safety_mode: OrbitSafetyMode }>(
    "SELECT safety_mode FROM orbit_safety_flags WHERE user_id = $1",
    [userId],
  );
  return result.rows[0]?.safety_mode ?? "off";
}

export async function setSafetyMode(userId: string, mode: OrbitSafetyMode): Promise<OrbitSafetyMode> {
  const result = await pool.query<{ safety_mode: OrbitSafetyMode }>(
    `INSERT INTO orbit_safety_flags (user_id, safety_mode)
     VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET safety_mode = excluded.safety_mode, updated_at = now()
     RETURNING safety_mode`,
    [userId, mode],
  );
  return result.rows[0].safety_mode;
}

// -----------------------------------------------------------------------------
// Blocks — Orbit-scoped, deliberately separate from the app's general
// social-graph block list (see migration doc comment for why).
// -----------------------------------------------------------------------------

export async function createBlock(blockerUserId: string, blockedUserId: string): Promise<void> {
  await pool.query(
    `INSERT INTO orbit_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)
     ON CONFLICT (blocker_user_id, blocked_user_id) DO NOTHING`,
    [blockerUserId, blockedUserId],
  );
  // Fix round 2 (ORB-B04): a block also ends every pending or accepted
  // icebreaker between the two, so neither side can accept or reveal later.
  await pool.query(
    `UPDATE orbit_requests SET status = 'declined'
      WHERE status IN ('sent', 'accepted')
        AND ((from_user_id = $1 AND to_user_id = $2) OR (from_user_id = $2 AND to_user_id = $1))`,
    [blockerUserId, blockedUserId],
  );
}

/** Medium round 6 (ORB-B06): the people this user blocked in Orbit, by their Orbit identity only. */
export async function listOrbitBlocks(blockerUserId: string): Promise<Array<{ publicId: string; nickname: string; avatar: string | null }>> {
  const result = await pool.query<{ public_id: string; nickname: string; avatar: string | null }>(
    `SELECT p.public_id, p.nickname, p.avatar
       FROM orbit_blocks b JOIN orbit_profiles p ON p.user_id = b.blocked_user_id
      WHERE b.blocker_user_id = $1
      ORDER BY b.created_at DESC NULLS LAST`,
    [blockerUserId],
  );
  return result.rows.map((r) => ({ publicId: r.public_id, nickname: r.nickname, avatar: r.avatar }));
}

export async function removeBlock(blockerUserId: string, blockedUserId: string): Promise<boolean> {
  const result = await pool.query(
    "DELETE FROM orbit_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2",
    [blockerUserId, blockedUserId],
  );
  return (result.rowCount ?? 0) > 0;
}

// -----------------------------------------------------------------------------
// Reports — real, server-persisted (not the localStorage-only mock this
// task's context confirms existed before this pass).
// -----------------------------------------------------------------------------

export interface OrbitReportRow {
  id: string;
  reporterUserId: string;
  reportedUserId: string;
  reason: string;
  details: string | null;
  status: "open" | "reviewed";
  createdAt: string;
}

export async function createReport(
  reporterUserId: string,
  reportedUserId: string,
  reason: string,
  details: string | undefined,
): Promise<OrbitReportRow> {
  const id = randomUUID();
  const result = await pool.query<{
    id: string;
    reporter_user_id: string;
    reported_user_id: string;
    reason: string;
    details: string | null;
    status: "open" | "reviewed";
    created_at: string;
  }>(
    `INSERT INTO orbit_reports (id, reporter_user_id, reported_user_id, reason, details)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, reporter_user_id, reported_user_id, reason, details, status, created_at`,
    [id, reporterUserId, reportedUserId, reason, details ?? null],
  );
  const row = result.rows[0];
  return {
    id: row.id,
    reporterUserId: row.reporter_user_id,
    reportedUserId: row.reported_user_id,
    reason: row.reason,
    details: row.details,
    status: row.status,
    createdAt: row.created_at,
  };
}

// -----------------------------------------------------------------------------
// Icebreaker requests — Orbit v1, Phase 2. Real per-pair request records,
// replacing main-app's useOrbit.ts sendRequest() mock (localStorage +
// setTimeout + Math.random() coin flip, no sender identity, no transport).
//
// CONFIRMED against main-app source before writing this: `type` is exactly
// mockOrbit.ts's `IcebreakerType` ('coffee'/'gaming'/'movie'/'sayhi') — see
// the migration's doc comment. `status` starts 'sent' and transitions to
// 'accepted'/'declined' via respondToRequest — no chat transport, no
// further states, per this phase's explicit scope boundary.
// -----------------------------------------------------------------------------

export const ORBIT_ICEBREAKER_TYPES = ["coffee", "gaming", "movie", "sayhi"] as const;
export type OrbitIcebreakerType = (typeof ORBIT_ICEBREAKER_TYPES)[number];

export const ORBIT_REQUEST_STATUSES = ["sent", "accepted", "declined"] as const;
export type OrbitRequestStatus = (typeof ORBIT_REQUEST_STATUSES)[number];

export interface OrbitRequestRow {
  id: string;
  fromUserId: string;
  toUserId: string;
  type: OrbitIcebreakerType;
  status: OrbitRequestStatus;
  createdAt: string;
}

interface OrbitRequestDbRow {
  id: string;
  from_user_id: string;
  to_user_id: string;
  type: OrbitIcebreakerType;
  status: OrbitRequestStatus;
  created_at: string;
}

function mapRequestRow(row: OrbitRequestDbRow): OrbitRequestRow {
  return {
    id: row.id,
    fromUserId: row.from_user_id,
    toUserId: row.to_user_id,
    type: row.type,
    status: row.status,
    createdAt: row.created_at,
  };
}

/**
 * Mutual block check, both directions — same query shape findNearby
 * already uses inline for matching; factored out here as its own function
 * (rather than reused from there) so this file's two independent
 * "should these two users be allowed to interact" call sites — matching
 * and request-creation — don't need to share a helper neither originally
 * had, and findNearby's already-tested query is left untouched.
 */
async function arePairBlocked(userA: string, userB: string): Promise<boolean> {
  // Fix round 2 (ORB-B03): Orbit's own block list AND the app-wide one
  // (which Love and profile blocks write), so a block anywhere holds here.
  const result = await pool.query(
    `SELECT 1 FROM orbit_blocks
     WHERE (blocker_user_id = $1 AND blocked_user_id = $2)
        OR (blocker_user_id = $2 AND blocked_user_id = $1)
     UNION ALL
     SELECT 1 FROM blocked_users
     WHERE (blocker_id = $1 AND blocked_id = $2)
        OR (blocker_id = $2 AND blocked_id = $1)
     LIMIT 1`,
    [userA, userB],
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * The ONLY shape an icebreaker request is ever serialized to a client in
 * (outside revealRequest, see below) — never the raw OrbitRequestRow,
 * which carries real user_ids. `counterpartPublicId` + `direction` (rather
 * than a fromPublicId/toPublicId pair) is deliberate: it never requires
 * the client to also know/compare against "my own" identifier just to
 * figure out who's who, and it means the caller's own identity never has
 * to be resolved/echoed back at all.
 */
export interface PublicOrbitRequestView {
  id: string;
  counterpartPublicId: string;
  /** The other person's Orbit nickname/avatar (never their real identity) — lets the app show matches and requests even when they aren't nearby. */
  counterpartNickname: string;
  counterpartAvatar: string | null;
  direction: "incoming" | "outgoing";
  type: OrbitIcebreakerType;
  status: OrbitRequestStatus;
  createdAt: string;
}

/**
 * Builds the public-safe view of a request row relative to `callerUserId`
 * (which of the two real parties is asking). Returns undefined if the
 * counterpart's profile can't be found (should not happen in normal
 * operation — every counterpart in a request row got there via a resolved
 * public_id at creation time, so it had a profile then; this only guards
 * against a hypothetical future profile-deletion path) — callers MUST
 * treat undefined as "cannot safely disclose this request," never fall
 * back to exposing the real counterpart user_id.
 */
async function toPublicRequestView(row: OrbitRequestRow, callerUserId: string): Promise<PublicOrbitRequestView | undefined> {
  const direction: "incoming" | "outgoing" = row.toUserId === callerUserId ? "incoming" : "outgoing";
  const counterpartUserId = direction === "incoming" ? row.fromUserId : row.toUserId;
  const counterpartProfile = await getProfile(counterpartUserId);
  if (!counterpartProfile) return undefined;
  return {
    id: row.id,
    counterpartPublicId: counterpartProfile.publicId,
    counterpartNickname: counterpartProfile.nickname,
    counterpartAvatar: counterpartProfile.avatar ?? null,
    direction,
    type: row.type,
    status: row.status,
    createdAt: row.createdAt,
  };
}

export type CreateRequestOutcome =
  | { outcome: "sender_no_profile" }
  | { outcome: "invalid_target" }
  | { outcome: "self" }
  | { outcome: "blocked" }
  | { outcome: "nobody_first_blocked" }
  | { outcome: "daily_limit" }
  | { outcome: "underage" }
  | { outcome: "needs_dob" }
  | { outcome: "created"; request: PublicOrbitRequestView };

/**
 * Creates a new icebreaker request from `fromUserId` to whoever
 * `toPublicId` resolves to.
 *
 * **Identifier boundary, fixed as part of the Orbit identity-exposure
 * gap correction**: `toPublicId` is an opaque public_id, never a raw
 * user_id — resolved server-side via `resolvePublicId`. A public_id that
 * doesn't resolve to any real profile is rejected outright
 * (`invalid_target`) rather than silently treated as if it were already a
 * real user_id — this is what stops a client from bypassing the
 * pseudonym layer by simply guessing/supplying a real user_id directly.
 * The sender must ALSO already have their own Orbit profile
 * (`sender_no_profile` otherwise) — a new requirement introduced by this
 * fix, not present before it: without a profile, the sender has no
 * public_id of their own, so the recipient's incoming-request view (which
 * must show a `counterpartPublicId` for the sender) would have nothing
 * real to resolve.
 *
 * Self-request (the resolved target IS the caller) is now checked AFTER
 * resolution, against the real resolved user_id — this correctly catches
 * a caller supplying their OWN public_id as the target, which the OLD
 * route-layer check (comparing raw toUserId strings before this fix)
 * could never have expressed, since there was no separate identifier to
 * begin with.
 *
 * Two hard exclusions, both checked before the INSERT (UNCHANGED from
 * before this fix — both still operate on real, resolved user_ids
 * internally):
 *
 * 1. **Block list** (either direction) — reuses orbit_blocks, the same
 *    table findNearby already excludes matching candidates with.
 *
 * 2. **nobody_first safety mode** — CONFIRMED against main-app's real
 *    OrbitSettingsSheet.tsx copy before implementing, per this task's own
 *    "don't assume" instruction: the option is labelled "Nobody can
 *    message first" with description "You must send the first
 *    icebreaker". This describes protection for whoever ENABLES it on
 *    their own profile — other users cannot initiate contact with THEM;
 *    THEY must be the one to send the first icebreaker to any given
 *    person. It does NOT mean a nobody_first user can never send at all
 *    (the description says the opposite: they must).
 *
 *    Enforcement: if the resolved target's safety_mode is 'nobody_first',
 *    this request is rejected UNLESS the target has already sent
 *    `fromUserId` an earlier request (i.e. the nobody_first user already
 *    broke the ice with this specific person) — in which case a request
 *    back from `fromUserId` is a reply within an already-initiated pair,
 *    not an unsolicited first contact, so it's allowed.
 */
export async function createRequest(
  fromUserId: string,
  toPublicId: string,
  type: OrbitIcebreakerType,
): Promise<CreateRequestOutcome> {
  const senderProfile = await getProfile(fromUserId);
  if (!senderProfile) return { outcome: "sender_no_profile" };
  // Medium round 6 (ORB-B07/B23): the 18+ check applies to icebreakers too.
  const senderAge = await orbitAgeStatus(fromUserId);
  if (senderAge === "underage") return { outcome: "underage" };
  if (senderAge === "no_dob") return { outcome: "needs_dob" };

  const toUserId = await resolvePublicId(toPublicId);
  if (!toUserId) return { outcome: "invalid_target" };

  if (toUserId === fromUserId) return { outcome: "self" };

  if (await arePairBlocked(fromUserId, toUserId)) {
    return { outcome: "blocked" };
  }

  const targetSafetyMode = await getSafetyMode(toUserId);
  // "Women only" works both ways — only women can send her an icebreaker.
  // Same generic answer as a block, so it doesn't reveal her setting.
  if (targetSafetyMode === "women_only" && senderProfile.gender !== "female") {
    return { outcome: "blocked" };
  }
  if (targetSafetyMode === "nobody_first") {
    const priorContact = await pool.query(
      "SELECT 1 FROM orbit_requests WHERE from_user_id = $1 AND to_user_id = $2 LIMIT 1",
      [toUserId, fromUserId],
    );
    if ((priorContact.rowCount ?? 0) === 0) {
      return { outcome: "nobody_first_blocked" };
    }
  }

  // Daily limit, enforced here (it used to be counted only on the phone).
  if (!senderProfile.verified && (await countRequestsSentToday(fromUserId)) >= ORBIT_DAILY_REQUEST_LIMIT) {
    return { outcome: "daily_limit" };
  }

  const id = randomUUID();
  const result = await pool.query<OrbitRequestDbRow>(
    `INSERT INTO orbit_requests (id, from_user_id, to_user_id, type)
     VALUES ($1, $2, $3, $4)
     RETURNING id, from_user_id, to_user_id, type, status, created_at`,
    [id, fromUserId, toUserId, type],
  );
  const row = mapRequestRow(result.rows[0]);
  const view = await toPublicRequestView(row, fromUserId);
  if (!view) return { outcome: "invalid_target" };
  void notifyOrbitRequest(toUserId, "orbit_icebreaker", { nickname: senderProfile.nickname, icebreakerType: type, requestId: row.id });
  return { outcome: "created", request: view };
}

/** Free accounts can send this many icebreakers per 24 hours (verified accounts: no limit). */
export const ORBIT_DAILY_REQUEST_LIMIT = 10;

export async function countRequestsSentToday(userId: string): Promise<number> {
  const r = await pool.query<{ n: string }>(
    "SELECT count(*)::text AS n FROM orbit_requests WHERE from_user_id = $1 AND created_at > now() - interval '24 hours'",
    [userId],
  );
  return Number(r.rows[0]?.n ?? 0);
}

/**
 * Orbit notifications never carry the real sender (no actor) — only their
 * Orbit nickname — so a notification can't reveal who someone is before
 * they choose to reveal it.
 */
async function notifyOrbitRequest(
  recipientUserId: string,
  type: "orbit_icebreaker" | "orbit_icebreaker_accepted",
  metadata: Record<string, unknown>,
): Promise<void> {
  try {
    await createNotification({ recipientUserId, actorUserId: null, type, metadata });
  } catch (err) {
    logError("Failed to send Orbit notification", { type, message: err instanceof Error ? err.message : String(err) });
  }
}

export interface ListRequestsResult {
  incoming: OrbitRequestRow[];
  outgoing: OrbitRequestRow[];
}

/** Lists a user's requests, split by direction relative to `userId` — internal, real-user_id-keyed shape. Never returned to a client directly — see listRequestsForClient, below, for the public-safe wrapper every route actually uses. */
/** Fix round 2 (ORB-B04): requests with someone you're blocked with (either list, either way) drop out of your lists. `$1` is you. */
const NOT_BLOCKED_REQUEST = (otherCol: string) => `AND NOT EXISTS (SELECT 1 FROM orbit_blocks ob
    WHERE (ob.blocker_user_id = $1 AND ob.blocked_user_id = ${otherCol}) OR (ob.blocker_user_id = ${otherCol} AND ob.blocked_user_id = $1))
  AND NOT EXISTS (SELECT 1 FROM blocked_users gb
    WHERE (gb.blocker_id = $1 AND gb.blocked_id = ${otherCol}) OR (gb.blocker_id = ${otherCol} AND gb.blocked_id = $1))`;

export async function listRequests(userId: string): Promise<ListRequestsResult> {
  const [incomingResult, outgoingResult] = await Promise.all([
    pool.query<OrbitRequestDbRow>(
      `SELECT id, from_user_id, to_user_id, type, status, created_at FROM orbit_requests r
        WHERE to_user_id = $1 ${NOT_BLOCKED_REQUEST("r.from_user_id")} ORDER BY created_at DESC`,
      [userId],
    ),
    pool.query<OrbitRequestDbRow>(
      `SELECT id, from_user_id, to_user_id, type, status, created_at FROM orbit_requests r
        WHERE from_user_id = $1 ${NOT_BLOCKED_REQUEST("r.to_user_id")} ORDER BY created_at DESC`,
      [userId],
    ),
  ]);
  return {
    incoming: incomingResult.rows.map(mapRequestRow),
    outgoing: outgoingResult.rows.map(mapRequestRow),
  };
}

export interface PublicListRequestsResult {
  incoming: PublicOrbitRequestView[];
  outgoing: PublicOrbitRequestView[];
}

/**
 * The public-safe wrapper `src/orbitRegistry.ts`'s `GET /orbit/requests`
 * actually calls — batch-resolves every counterpart's public_id in two
 * queries total (not N+1) via `mapUserIdsToPublicIds`, then builds each
 * row's `PublicOrbitRequestView`. A row whose counterpart can't be
 * resolved (see `mapUserIdsToPublicIds`'s doc comment) is dropped from the
 * list entirely rather than surfaced with a fallback/placeholder identity.
 */
export async function listRequestsForClient(userId: string): Promise<PublicListRequestsResult> {
  const { incoming, outgoing } = await listRequests(userId);
  const counterpartUserIds = [
    ...new Set([...incoming.map((r) => r.fromUserId), ...outgoing.map((r) => r.toUserId)]),
  ];
  const profiles = counterpartUserIds.length
    ? (
        await pool.query<{ user_id: string; public_id: string; nickname: string; avatar: string | null }>(
          "SELECT user_id, public_id, nickname, avatar FROM orbit_profiles WHERE user_id = ANY($1::text[])",
          [counterpartUserIds],
        )
      ).rows
    : [];
  const profileByUserId = new Map(profiles.map((p) => [p.user_id, p]));

  const buildView = (row: OrbitRequestRow, counterpartUserId: string, direction: "incoming" | "outgoing"): PublicOrbitRequestView | undefined => {
    const p = profileByUserId.get(counterpartUserId);
    if (!p) return undefined;
    return {
      id: row.id,
      counterpartPublicId: p.public_id,
      counterpartNickname: p.nickname,
      counterpartAvatar: p.avatar,
      direction,
      type: row.type,
      status: row.status,
      createdAt: row.createdAt,
    };
  };

  return {
    incoming: incoming
      .map((r) => buildView(r, r.fromUserId, "incoming"))
      .filter((v): v is PublicOrbitRequestView => v !== undefined),
    outgoing: outgoing
      .map((r) => buildView(r, r.toUserId, "outgoing"))
      .filter((v): v is PublicOrbitRequestView => v !== undefined),
  };
}

export type RespondToRequestOutcome =
  | { outcome: "not_found" }
  | { outcome: "forbidden" }
  | { outcome: "conflict"; status: OrbitRequestStatus }
  | { outcome: "underage" }
  | { outcome: "success"; request: PublicOrbitRequestView };

/**
 * Accepts or declines a request — only actionable by the real recipient
 * (`to_user_id`), only while still 'sent'. Race-safe: the UPDATE's own
 * `WHERE status = 'sent'` guard means two concurrent accept/decline calls
 * for the same request can't both succeed — the loser sees `rowCount
 * === 0` after already having passed the pre-check, which is reported as
 * the same 'conflict' outcome a sequential double-response would get.
 *
 * The success response is translated via `toPublicRequestView` before
 * being returned — same identifier-boundary treatment as every other
 * client-facing request shape in this file.
 */
export async function respondToRequest(
  userId: string,
  requestId: string,
  newStatus: Extract<OrbitRequestStatus, "accepted" | "declined">,
): Promise<RespondToRequestOutcome> {
  const existing = await pool.query<{ id: string; to_user_id: string; status: OrbitRequestStatus }>(
    "SELECT id, to_user_id, status FROM orbit_requests WHERE id = $1",
    [requestId],
  );
  const row = existing.rows[0];
  if (!row) return { outcome: "not_found" };
  if (row.to_user_id !== userId) return { outcome: "forbidden" };
  // Medium round 6 (ORB-B07): an underage account can't accept.
  if (newStatus === "accepted" && (await isCallerUnderage(userId))) return { outcome: "underage" };
  // Fix round 2 (ORB-B04): no accepting a request from someone you're blocked with.
  if (newStatus === "accepted") {
    const from = (await pool.query<{ from_user_id: string }>("SELECT from_user_id FROM orbit_requests WHERE id = $1", [requestId])).rows[0];
    if (from && (await arePairBlocked(from.from_user_id, userId))) return { outcome: "forbidden" };
  }
  if (row.status !== "sent") return { outcome: "conflict", status: row.status };

  const result = await pool.query<OrbitRequestDbRow>(
    `UPDATE orbit_requests SET status = $1
     WHERE id = $2 AND status = 'sent'
     RETURNING id, from_user_id, to_user_id, type, status, created_at`,
    [newStatus, requestId],
  );
  if (result.rowCount === 0) {
    return { outcome: "conflict", status: "sent" };
  }
  const updatedRow = mapRequestRow(result.rows[0]);
  const view = await toPublicRequestView(updatedRow, userId);
  if (!view) return { outcome: "not_found" };
  if (newStatus === "accepted") {
    const me = await getProfile(userId);
    void notifyOrbitRequest(updatedRow.fromUserId, "orbit_icebreaker_accepted", { nickname: me?.nickname ?? "Someone", requestId: updatedRow.id });
  }
  return { outcome: "success", request: view };
}

// -----------------------------------------------------------------------------
// Reveal — the ONLY place a real user_id, belonging to someone other than
// the caller, is ever resolved and returned to a client. Gated strictly on
// mutual consent: the request must be 'accepted', and the caller must be
// one of its two real parties. This is the intentional, single point of
// identity disclosure the rest of this file's public_id boundary exists to
// funnel every other Orbit interaction away from.
// -----------------------------------------------------------------------------

export type RevealRequestOutcome =
  | { outcome: "not_found" }
  | { outcome: "forbidden" }
  | { outcome: "success"; revealedUserId: string; revealedUsername: string | null; request: PublicOrbitRequestView };

export async function revealRequest(userId: string, requestId: string): Promise<RevealRequestOutcome> {
  const result = await pool.query<OrbitRequestDbRow>(
    "SELECT id, from_user_id, to_user_id, type, status, created_at FROM orbit_requests WHERE id = $1",
    [requestId],
  );
  const dbRow = result.rows[0];
  if (!dbRow) return { outcome: "not_found" };

  const row = mapRequestRow(dbRow);
  const isParty = row.fromUserId === userId || row.toUserId === userId;
  if (!isParty || row.status !== "accepted") {
    return { outcome: "forbidden" };
  }
  // Medium round 6 (ORB-B07): no reveal for (or to) an underage account.
  if ((await isCallerUnderage(row.fromUserId)) || (await isCallerUnderage(row.toUserId))) return { outcome: "forbidden" };
  // Fix round 2 (ORB-B04): a block after matching hides the real identity again.
  if (await arePairBlocked(row.fromUserId, row.toUserId)) return { outcome: "forbidden" };

  const revealedUserId = row.fromUserId === userId ? row.toUserId : row.fromUserId;
  const view = await toPublicRequestView(row, userId);
  if (!view) return { outcome: "not_found" };
  // Medium round 12 (JRN-B25): both people agreed to reveal, so the username
  // comes too; the chat header can then open their profile.
  const u = await pool.query<{ username: string | null }>("SELECT username FROM users WHERE user_id = $1", [revealedUserId]);
  return { outcome: "success", revealedUserId, revealedUsername: u.rows[0]?.username ?? null, request: view };
}

// -----------------------------------------------------------------------------
// Compatibility scoring — ported from main-app's src/lib/orbitCompat.ts
// (`getCompatibility`), CONFIRMED by reading that file before writing this
// (it is not present in this repo — main-app is a separate repo — so it
// cannot be imported, only reproduced): `interestRatio * 0.75 + moodBonus`,
// clamped to [0.2, 0.98] then scaled to a 0-100 integer score.
// `MOOD_AFFINITY` below is copied verbatim from that file.
//
// DELIBERATE deviation: main-app's real formula also adds a
// `reputationBonus` term (avg of 4 reputation tags / 100 * 0.1). This pass
// explicitly excludes reputation scoring (see this task's own scope
// exclusions) — no reputation table/column exists anywhere in this schema
// — so that term is omitted entirely rather than faked with a placeholder
// value. The same [0.2, 0.98] clamp bounds are kept for consistency, even
// though the achievable maximum without the reputation term is slightly
// lower (0.75 + 0.15 = 0.90, still under the 0.98 cap).
// -----------------------------------------------------------------------------

const MOOD_AFFINITY: Record<OrbitMood, OrbitMood[]> = {
  want_to_chat: ["want_to_chat", "looking_for_friends"],
  looking_for_friends: ["looking_for_friends", "want_to_chat"],
  study_partner: ["study_partner"],
  busy: [],
  invisible: [],
};

export interface CompatibilityResult {
  score: number;
  sharedInterests: string[];
}

export function computeCompatibility(
  myInterests: string[],
  myMood: OrbitMood,
  other: { interests: string[]; mood: OrbitMood },
): CompatibilityResult {
  // Low round 7 (ORB-B16): the same score both ways. Interests are compared
  // as shared / all distinct interests of the two people (Jaccard), the mood
  // bonus counts when either mood suits the other, and there is no 20% floor.
  const norm = (x: string) => x.trim().toLowerCase();
  const mine = new Set(myInterests.map(norm).filter(Boolean));
  const theirs = new Set(other.interests.map(norm).filter(Boolean));
  const sharedInterests = other.interests.filter((i, idx, arr) => mine.has(norm(i)) && arr.findIndex((j) => norm(j) === norm(i)) === idx);
  const union = new Set([...mine, ...theirs]).size;
  const interestRatio = union > 0 ? sharedInterests.length / union : 0;
  const moodsFit = (MOOD_AFFINITY[myMood]?.includes(other.mood) ?? false) || (MOOD_AFFINITY[other.mood]?.includes(myMood) ?? false);
  const moodBonus = moodsFit ? 0.15 : 0;
  const raw = interestRatio * 0.85 + moodBonus;
  const score = Math.round(Math.min(0.98, Math.max(0, raw)) * 100);
  return { score, sharedInterests };
}

// -----------------------------------------------------------------------------
// Nearby matching — the real backend for GET /presence/orbit/users.
// -----------------------------------------------------------------------------

export type FindNearbyOutcome = { outcome: "no_presence" } | { outcome: "found"; candidates: OrbitCandidate[] };

export interface OrbitCandidate {
  /** Opaque per-profile identifier — see the "Identifier boundary" section above. NEVER the candidate's real user_id; this is the confirmed fix for the identity-exposure gap this endpoint used to have. */
  publicId: string;
  nickname: string;
  avatar: string | null;
  interests: string[];
  mood: OrbitMood;
  age: number;
  gender: OrbitGender;
  bio: string | null;
  verified: boolean;
  compatibilityScore: number;
  sharedInterests: string[];
  /** Coarse cell-adjacency signal only — never a raw distance/coordinate. "same_area" = same geohash cell as the requester; "nearby" = an adjacent cell. */
  proximity: "same_area" | "nearby";
  lastSeenAt: string;
}

interface CandidateDbRow {
  public_id: string;
  nickname: string;
  avatar: string | null;
  interests: string[];
  age: number;
  gender: OrbitGender;
  bio: string | null;
  verified: boolean;
  mood: OrbitMood;
  last_known_geohash_cell: string;
  last_seen_at: string;
}

/**
 * Server-side proximity + safety-mode + block filtering, all enforced in
 * the SQL WHERE clause itself (never a post-fetch app-side filter the
 * client could route around by calling the API directly) — per this
 * task's explicit "not a client filter" / "hard exclusion in the query
 * itself" requirements.
 *
 * - Proximity: `last_known_geohash_cell = ANY(candidateCells)`, where
 *   `candidateCells` is the requester's own cell plus every cell within a
 *   ring count driven by the requester's OWN `discovery_radius_km`
 *   preference (src/utils/geohash.ts's `geohashCellsWithinRadius` — see
 *   that function's doc comment for the full honest radius-vs-ring-count
 *   reasoning and its documented coverage cap) — cell-adjacency membership,
 *   never a distance calculation against stored coordinates (none exist to
 *   calculate against).
 * - Age filter: `($5::smallint IS NULL AND $6::smallint IS NULL) OR (u.date_of_birth
 *   IS NOT NULL AND real_age BETWEEN ...)` — the requester's OWN
 *   `age_filter_min`/`age_filter_max` preference, enforced against each
 *   candidate's REAL, server-verified age (`users.date_of_birth`, via a
 *   LEFT JOIN — never the candidate's self-reported, display-only
 *   `orbit_profiles.age`, which is untouched by this filter and still used
 *   as-is for `OrbitCandidate.age`'s display value). Feature: real Age
 *   Filter's documented, safer-default choice: when the requester HAS an
 *   active age filter (either bound set) but a candidate has NO
 *   `date_of_birth` on file, that candidate is EXCLUDED — their real age
 *   can't be verified, so they can't be confirmed to fall inside the
 *   requested range. When the requester has NO age filter active at all,
 *   every candidate is included regardless of whether they have a
 *   `date_of_birth` on file — unchanged, no behavior difference for anyone
 *   not using this feature.
 * - Safety mode: `$3 != 'women_only' OR gender = 'female'` / `$3 !=
 *   'verified_only' OR verified = true` — CONFIRMED against main-app's
 *   real client-side filter (useOrbit.ts's `visibleUsers` filter, before
 *   this pass existed to replace it server-side) as the correct filtering
 *   DIRECTION: the REQUESTER's own safety_mode filters what THEY see, not
 *   a mutual/symmetric visibility rule. 'nobody_first' has no filtering
 *   effect on matching VISIBILITY here — a nobody_first candidate still
 *   appears in results, they're just protected against being the target
 *   of an unsolicited FIRST request (enforced in createRequest, below,
 *   Phase 2 — see that function's doc comment). Feature: real Account
 *   Verification — `verified` itself is now Cognito-backed (see
 *   `upsertProfile`'s doc comment), so 'verified_only' now actually
 *   filters against a real signal instead of a permanently-false column.
 * - Blocks: `NOT EXISTS (... blocker/blocked in either direction ...)` —
 *   a block row from EITHER side of a pair excludes that pair from each
 *   other's results.
 * - `mood != 'invisible'` is also enforced here, matching main-app's own
 *   real client-side precedent (`visibleUsers` filters `u.mood !==
 *   'invisible'`) — a user in invisible mood is excluded from every OTHER
 *   user's candidate pool, server-side, not just hidden client-side.
 *
 * Compatibility scoring (computeCompatibility, above) runs app-side after
 * the SQL fetch — it's a ranking signal, not an authorization boundary, so
 * there's no correctness reason it needs to run inside the query itself.
 */
export async function findNearby(requesterId: string): Promise<FindNearbyOutcome> {
  const presenceResult = await pool.query<{
    last_known_geohash_cell: string;
    mood: OrbitMood;
    discovery_radius_km: number;
    age_filter_min: number | null;
    age_filter_max: number | null;
  }>(
    `SELECT last_known_geohash_cell, mood, discovery_radius_km, age_filter_min, age_filter_max
     FROM orbit_presence
     WHERE user_id = $1 AND (expires_at IS NULL OR expires_at > now())`,
    [requesterId],
  );
  const myPresence = presenceResult.rows[0];
  if (!myPresence) return { outcome: "no_presence" };

  const myProfile = await getProfile(requesterId);
  const myInterests = myProfile?.interests ?? [];
  const myMood = myPresence.mood;
  const myCell = myPresence.last_known_geohash_cell;

  const safetyMode = await getSafetyMode(requesterId);
  const candidateCells = geohashCellsWithinRadius(myCell, myPresence.discovery_radius_km);

  const result = await pool.query<CandidateDbRow>(
    `SELECT pr.public_id, pr.nickname, pr.avatar, pr.interests, pr.age, pr.gender, pr.bio, pr.verified,
            p.mood, p.last_known_geohash_cell, p.last_seen_at
     FROM orbit_presence p
     JOIN orbit_profiles pr ON pr.user_id = p.user_id
     LEFT JOIN users u ON u.user_id = p.user_id
     LEFT JOIN orbit_safety_flags sf ON sf.user_id = p.user_id
     WHERE p.user_id != $1
       AND p.last_known_geohash_cell = ANY($2::text[])
       AND (p.expires_at IS NULL OR p.expires_at > now())
       AND p.mood != 'invisible'
       AND NOT EXISTS (
         SELECT 1 FROM orbit_blocks b
         WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = p.user_id)
            OR (b.blocker_user_id = p.user_id AND b.blocked_user_id = $1)
       )
       -- Fix round 2 (ORB-B03): the app-wide block list counts here too.
       AND NOT EXISTS (
         SELECT 1 FROM blocked_users gb
         WHERE (gb.blocker_id = $1 AND gb.blocked_id = p.user_id)
            OR (gb.blocker_id = p.user_id AND gb.blocked_id = $1)
       )
       AND ($3 != 'women_only' OR pr.gender = 'female')
       -- "Women only" works both ways: a woman who turned it on is also
       -- hidden from everyone who isn't a woman.
       AND (COALESCE(sf.safety_mode, 'off') != 'women_only' OR $7 = 'female')
       AND ($3 != 'verified_only' OR pr.verified = true)
       -- Medium round 6 (ORB-B07): only people with a real 18+ date of
       -- birth on file are ever shown, filter or no filter.
       AND u.date_of_birth IS NOT NULL
       AND EXTRACT(YEAR FROM age(current_date, u.date_of_birth))::int >= 18
       AND (
         ($5::smallint IS NULL AND $6::smallint IS NULL)
         OR (
           u.date_of_birth IS NOT NULL
           AND EXTRACT(YEAR FROM age(current_date, u.date_of_birth))::int >= COALESCE($5::smallint, 18)
           AND EXTRACT(YEAR FROM age(current_date, u.date_of_birth))::int <= COALESCE($6::smallint, 120)
         )
       )
     ORDER BY p.last_seen_at DESC
     LIMIT $4`,
    [requesterId, candidateCells, safetyMode, MAX_NEARBY_RESULTS, myPresence.age_filter_min, myPresence.age_filter_max, myProfile?.gender ?? "other"],
  );

  const candidates: OrbitCandidate[] = result.rows.map((row) => {
    const { score, sharedInterests } = computeCompatibility(myInterests, myMood, {
      interests: row.interests ?? [],
      mood: row.mood,
    });
    return {
      publicId: row.public_id,
      nickname: row.nickname,
      avatar: row.avatar,
      interests: row.interests ?? [],
      mood: row.mood,
      age: row.age,
      gender: row.gender,
      bio: row.bio,
      verified: row.verified,
      compatibilityScore: score,
      sharedInterests,
      proximity: row.last_known_geohash_cell === myCell ? "same_area" : "nearby",
      lastSeenAt: row.last_seen_at,
    };
  });

  candidates.sort((a, b) => b.compatibilityScore - a.compatibilityScore);

  return { outcome: "found", candidates };
}
