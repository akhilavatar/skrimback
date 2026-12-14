/* eslint-disable camelcase */

/**
 * Fixes a confirmed identity-exposure gap in Orbit v1 Phases 1/2: GET
 * /presence/orbit/users, GET /orbit/requests, and POST /orbit/requests all
 * exposed/required the real Cognito `user_id` (`sub`) directly, with no
 * pseudonym layer — meaning every candidate's real account identity was
 * disclosed to the client at MATCH time, before any icebreaker was even
 * sent, let alone accepted. This violates the original safety-design
 * requirement that identity stay structurally unknowable until mutual
 * consent (see src/orbitRegistry.ts's new "reveal" endpoint, added in the
 * same pass as this migration).
 *
 * `public_id`: a stable, per-profile opaque UUID, distinct from `user_id`.
 * Added directly to `orbit_profiles` rather than a separate mapping table —
 * `orbit_profiles` is already a strict 1:1-with-user_id table (user_id is
 * its PRIMARY KEY), so a second mapping table would just be indirection
 * over the same 1:1 relationship. This is what every candidate/request is
 * now keyed and returned by to any client — never `user_id`.
 *
 * App-generated (`node:crypto` `randomUUID()`, same convention as
 * `orbit_reports.id`/`orbit_requests.id`) on every NEW profile row, and
 * deliberately NEVER regenerated on a profile update (see
 * src/services/orbitService.ts's `upsertProfile`: `public_id` is excluded
 * from the `ON CONFLICT DO UPDATE SET` list, same treatment as `verified`)
 * — a user's public_id must stay stable across profile edits, since a
 * counterparty may already hold a reference to it (a pending request, a
 * block).
 *
 * Backfill: this table is not yet consumed by main-app (Orbit v1 Phase 1/2
 * are both signaling-side-only, per this repo's own history) so no
 * production rows are expected, but backfilling defensively anyway for any
 * rows created during manual/throwaway verification of earlier phases.
 * Uses Postgres's native `gen_random_uuid()` (built in since PG13, no
 * pgcrypto/uuid-ossp extension needed — this repo runs postgres:16) only
 * for this one-time backfill; every application code path generates ids in
 * JS via `node:crypto` `randomUUID()`, matching this repo's existing
 * convention everywhere else.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.addColumn("orbit_profiles", {
    public_id: { type: "text" },
  });
  pgm.sql("UPDATE orbit_profiles SET public_id = gen_random_uuid()::text WHERE public_id IS NULL");
  pgm.alterColumn("orbit_profiles", "public_id", { notNull: true });
  // A UNIQUE constraint already creates its own backing index — no
  // separate createIndex needed.
  pgm.addConstraint("orbit_profiles", "orbit_profiles_public_id_unique", {
    unique: ["public_id"],
  });
};

exports.down = (pgm) => {
  pgm.dropColumn("orbit_profiles", "public_id");
};
