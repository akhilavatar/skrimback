/* eslint-disable camelcase */

/**
 * Feature: real Spark "Who can see" + Close Friends. Root cause: Sparks'
 * "Who can see" selector (Everyone/Followers/Close Friends) already renders
 * in the composer but is entirely decorative — nothing server-side reads
 * it, and there is no Close Friends concept anywhere in this repo
 * (confirmed by grep before this migration: zero `close_friends`
 * references).
 *
 * `close_friends` — one-directional, matching `blocked_users`/
 * `muted_users`/`restricted_users`' own established shape (migration
 * 1735000000000's doc comment): `user_id` is whose list this is,
 * `friend_user_id` is who's ON that list. Deliberately one-directional,
 * no mutual-confirmation step — matches how a real close-friends-list
 * feature typically works (you choose who's on your own list; they aren't
 * notified or asked, and don't need to reciprocate for you to see their
 * close-friends-only content — being ON someone else's list doesn't put
 * them on yours). No FK to `users` — same no-local-users-table-guarantee
 * convention as every other user-keyed table in this repo. Composite PK
 * makes "already on the list" a database-enforced idempotency guarantee
 * (INSERT ... ON CONFLICT DO NOTHING), same as blocked_users/muted_users/
 * restricted_users/follows.
 *
 * `sparks.visibility` — a plain text enum-like column (CHECK constraint,
 * not a real Postgres ENUM type — matches this repo's existing
 * `collab_status`/`type` convention on the same table), default
 * `'everyone'` so every pre-existing spark (and any client that omits the
 * field going forward) keeps today's fully-open behavior unchanged.
 * Enforcement (src/services/sparksService.ts's listSparks/getSpark) checks
 * this ON TOP OF, never instead of, the existing Real Privacy & Safety
 * backend's block/mute/private-account checks (privacyService.ts) — a
 * visibility='everyone' spark from a blocked or muted author is still
 * correctly hidden by those pre-existing, unrelated mechanisms.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.addColumn("sparks", {
    visibility: { type: "text", notNull: true, default: "everyone" },
  });
  pgm.addConstraint("sparks", "sparks_visibility_check", {
    check: "visibility IN ('everyone', 'followers', 'close_friends')",
  });

  pgm.createTable("close_friends", {
    user_id: { type: "text", notNull: true },
    friend_user_id: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("close_friends", "close_friends_pkey", { primaryKey: ["user_id", "friend_user_id"] });
  pgm.addConstraint("close_friends", "close_friends_no_self_check", { check: "user_id <> friend_user_id" });
  pgm.createIndex("close_friends", "friend_user_id");
};

exports.down = (pgm) => {
  pgm.dropTable("close_friends");
  pgm.dropConstraint("sparks", "sparks_visibility_check");
  pgm.dropColumn("sparks", "visibility");
};
