/* eslint-disable camelcase */

/**
 * Feature: real Discovery Radius + Age Filter (Orbit), and real Account
 * Verification (via Cognito email/phone status) — closes three previously
 * decorative/mock Orbit settings. CONFIRMED against main-app source
 * (srkskrimv15-main-merged) before writing this: `OrbitSettingsSheet.tsx`'s
 * `RADIUS_OPTIONS` (1/5/10/25/50 km) and `AGE_OPTIONS`
 * ('all'/'18-25'/'25-35'/'35-45') are real UI controls, but
 * `useOrbit.ts`'s `visibleUsers` filters BOTH client-side only, over
 * candidates the server already returned — `updateOrbitPresence()`
 * (orbitApi.ts) never sends radius or age anywhere; a client calling
 * GET /presence/orbit/users directly bypasses both filters entirely. This
 * migration adds the columns needed to enforce both server-side.
 *
 * `orbit_presence.discovery_radius_km`: added here (not a new table) since
 * this is a presence-time matching preference, naturally paired with the
 * existing `mood`/`expires_at` columns this row already carries — see
 * `src/orbitRegistry.ts`'s POST /presence/orbit/update and the new
 * POST /presence/orbit/preferences route. Default 10 matches main-app's
 * own `DEFAULT_SETTINGS.radiusKm` (useOrbit.ts) exactly, so an existing
 * presence row that predates this migration (backfilled to 10 by the
 * column default) behaves identically to what that client already assumes
 * as its own local default.
 *
 * `orbit_presence.age_filter_min`/`age_filter_max`: nullable — NULL means
 * "no age filter applied," matching main-app's own `ageFilter: 'all'`
 * default. See `src/services/orbitService.ts`'s `findNearby` doc comment
 * for exactly how these are enforced (and how a candidate with no
 * verified `date_of_birth` on file is treated once a filter IS active).
 *
 * `users.date_of_birth`: a genuinely NEW field on the existing Phase 1
 * `users` table (migration 1734000000000), added here rather than in a new
 * table since it's a strict 1:1 profile-metadata extension, same
 * convention as that table's other nullable columns. Deliberately
 * NULLABLE — this repo has never collected a birthdate at signup, so a
 * pre-existing account has none until it's set via the new optional
 * `dateOfBirth` field on `PATCH /users/me`.
 *
 * SENSITIVE FIELD, KEPT OUT OF EVERY READ PATH: `date_of_birth` is never
 * added to `UserProfile` (`src/services/userProfileService.ts`) or
 * returned by `GET /users/me`, `GET /users/:username`, or any
 * followers/following list — see that service's `upsertProfile` doc
 * comment for the exact write-only treatment. It exists purely as
 * internal-only ground truth for (a) Orbit's server-computed age-range
 * filter and (b) the safety-critical 18+ hard gate on Orbit presence
 * updates (`orbitService.ts`'s `updatePresence`) — never for display, and
 * never trusted from a client-supplied `age` number the way
 * `orbit_profiles.age` (self-reported, display-only) already is.
 *
 * CHECK bounds: `date_of_birth` must be in the past and not absurdly old
 * (120 years — matches `orbit_profiles.age`'s own existing 120 upper
 * bound) — a defense-in-depth bound underneath the zod validation layer
 * (`src/validators/userProfileSchemas.ts`), same "DB CHECK backs the zod
 * check" convention used throughout this repo (e.g. `orbit_profiles_age_check`).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.addColumn("orbit_presence", {
    discovery_radius_km: { type: "integer", notNull: true, default: 10 },
    age_filter_min: { type: "smallint" },
    age_filter_max: { type: "smallint" },
  });
  pgm.addConstraint("orbit_presence", "orbit_presence_discovery_radius_km_check", {
    check: "discovery_radius_km >= 1 AND discovery_radius_km <= 100",
  });
  pgm.addConstraint("orbit_presence", "orbit_presence_age_filter_bounds_check", {
    check: "(age_filter_min IS NULL OR (age_filter_min >= 18 AND age_filter_min <= 120)) AND (age_filter_max IS NULL OR (age_filter_max >= 18 AND age_filter_max <= 120))",
  });
  pgm.addConstraint("orbit_presence", "orbit_presence_age_filter_order_check", {
    check: "age_filter_min IS NULL OR age_filter_max IS NULL OR age_filter_min <= age_filter_max",
  });

  pgm.addColumn("users", {
    date_of_birth: { type: "date" },
  });
  pgm.addConstraint("users", "users_date_of_birth_check", {
    check: "date_of_birth IS NULL OR (date_of_birth <= current_date AND date_of_birth >= current_date - interval '120 years')",
  });
};

exports.down = (pgm) => {
  pgm.dropConstraint("users", "users_date_of_birth_check");
  pgm.dropColumn("users", ["date_of_birth"]);

  pgm.dropConstraint("orbit_presence", "orbit_presence_age_filter_order_check");
  pgm.dropConstraint("orbit_presence", "orbit_presence_age_filter_bounds_check");
  pgm.dropConstraint("orbit_presence", "orbit_presence_discovery_radius_km_check");
  pgm.dropColumn("orbit_presence", ["discovery_radius_km", "age_filter_min", "age_filter_max"]);
};
