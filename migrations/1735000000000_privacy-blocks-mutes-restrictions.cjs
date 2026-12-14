/* eslint-disable camelcase */

/**
 * Real Privacy & Safety backend: Private Account, Block, Mute, Restrict.
 * Today none of these four are enforced anywhere — going private does
 * nothing (every profile/content route already ignores it, since
 * `users.is_private` doesn't exist yet), and blocking/muting/restricting
 * someone has no backing table at all. This migration adds the state;
 * src/privacySettingsRegistry.ts and the enforcement wired into
 * userProfileRegistry.ts/contentRegistry.ts/commentsRegistry.ts/
 * conversationsRegistry.ts/veilInvitesRegistry.ts/server.ts make it real —
 * see privacySettingsRegistry.ts's module doc comment for the full design.
 *
 * `is_private` lives directly on `users` (Phase 1's profile table) rather
 * than a separate settings table — there's really only one new column
 * here, so a second table would be pure overhead.
 *
 * blocked_users / muted_users / restricted_users are three independent,
 * one-directional relationship tables, deliberately NOT a single
 * `user_relationships(type, ...)` table — same "separate concepts get
 * separate tables" precedent this repo already established for
 * group_members (E3 key distribution) vs group_chat_members (chat
 * roles), or orbit_blocks vs orbit_reports: each of these three has a
 * genuinely different enforcement meaning (see below), and folding them
 * into one polymorphic table would only make every query need an extra
 * `type = 'block'` filter for no real benefit.
 *
 * No FK to `users` on any of the three — same convention as `follows`
 * (migration 1734000000000's doc comment): requiring a `users` row to
 * already exist before you could block/mute/restrict someone would
 * incorrectly block the common case of acting on a real Cognito user who
 * has never saved a profile.
 *
 * Composite PK on all three makes "already blocked/muted/restricted" a
 * database-enforced idempotency guarantee (INSERT ... ON CONFLICT DO
 * NOTHING), same as `follows`' own composite PK.
 *
 * -----------------------------------------------------------------------
 * What each of the three actually means in this app (documented here so
 * the definition lives with the schema, not just in a registry file's doc
 * comment — a deliberate, picked definition, not a loose guess):
 * -----------------------------------------------------------------------
 *
 * BLOCK (bidirectional enforcement, even though the row itself is
 * directional — "A blocked B" — the block's EFFECT is checked in BOTH
 * directions everywhere it's enforced): the two users can no longer see
 * each other's content, can't follow each other (an existing follow in
 * EITHER direction is removed the moment a block is created), can't
 * create a new 1:1 conversation or Veil invite with each other, and can't
 * send a NEW message into an already-open conversation between them. The
 * strongest of the three.
 *
 * MUTE (one-directional: only the muter's own view is affected): the
 * muted user's content disappears from the muter's own general/
 * unfiltered content feed (GET /posts, /sparks, /vibes with no author
 * filter) — but the muted user can still follow/message the muter
 * normally, and the muter can still see the muted user's content by
 * visiting their profile directly (an author-filtered query). No
 * relationship (follow, etc.) is touched by muting.
 *
 * RESTRICT (one-directional: only the restrictor's own content is
 * affected): a restricted user's comments on the RESTRICTOR's own
 * content are only visible to the restrictor and the comment's own
 * author — nobody else viewing that content sees the restricted user's
 * comment at all. Unlike a block, a restricted user CAN still technically
 * follow or message the restrictor — restriction is specifically about
 * comment visibility on the restrictor's own content, not a general
 * interaction block (mirrors Instagram's real "Restrict" feature, which
 * this app's Privacy & Safety UI copy is itself modeled on).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.addColumn("users", {
    is_private: { type: "boolean", notNull: true, default: false },
  });

  pgm.createTable("blocked_users", {
    blocker_id: { type: "text", notNull: true },
    blocked_id: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("blocked_users", "blocked_users_pkey", { primaryKey: ["blocker_id", "blocked_id"] });
  pgm.addConstraint("blocked_users", "blocked_users_no_self_block_check", { check: "blocker_id <> blocked_id" });
  pgm.createIndex("blocked_users", "blocked_id");

  pgm.createTable("muted_users", {
    muter_id: { type: "text", notNull: true },
    muted_id: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("muted_users", "muted_users_pkey", { primaryKey: ["muter_id", "muted_id"] });
  pgm.addConstraint("muted_users", "muted_users_no_self_mute_check", { check: "muter_id <> muted_id" });
  pgm.createIndex("muted_users", "muted_id");

  pgm.createTable("restricted_users", {
    restrictor_id: { type: "text", notNull: true },
    restricted_id: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("restricted_users", "restricted_users_pkey", { primaryKey: ["restrictor_id", "restricted_id"] });
  pgm.addConstraint("restricted_users", "restricted_users_no_self_restrict_check", { check: "restrictor_id <> restricted_id" });
  pgm.createIndex("restricted_users", "restricted_id");
};

exports.down = (pgm) => {
  pgm.dropTable("restricted_users");
  pgm.dropTable("muted_users");
  pgm.dropTable("blocked_users");
  pgm.dropColumn("users", "is_private");
};
