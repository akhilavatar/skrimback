/* eslint-disable camelcase */

/**
 * User profile + follow graph backend.
 *
 * `users` is profile METADATA ONLY, keyed by the same Cognito `sub` every
 * other user-keyed table in this repo already uses (room_members,
 * group_chat_members, world_members, orbit_profiles) — Cognito owns auth
 * entirely; no password/credential material is ever stored here, or
 * anywhere in this table. A row is created lazily, only on the caller's
 * first `PATCH /users/me` save (see userProfileService.ts's
 * `upsertProfile`) — `GET /users/me` returns a sensible default shape
 * without persisting anything for a user who hasn't saved yet (this
 * task's own explicit instruction). One practical consequence of that,
 * flagged rather than silently assumed: a real Cognito user who has never
 * saved a profile has no `users` row yet, so `POST /follows/:userId`'s
 * "target exists" check (which reads this table, not Cognito — there is
 * no cheap way to check "does this sub exist in Cognito" without the
 * Admin API's username-only `AdminGetUser`, and this route is never given
 * a username, only a sub) will 404 for them until they do.
 *
 * `username` is nullable (no username chosen yet is a valid, expected
 * state — e.g. right after first login) but UNIQUE when set. Lowercased
 * at the zod validation layer (userProfileSchemas.ts) before it ever
 * reaches this column, so a single plain unique index is enough here — no
 * separate `lower(username)` functional index needed to prevent an
 * "alice" vs "Alice" collision.
 *
 * `links` is a jsonb array of `{label, url}` objects (social/website links
 * on a profile) — a small, free-form, never-individually-queried list, so
 * a separate child table would be pure overhead. Same "jsonb for a small
 * free-form structure" choice this repo already makes for
 * `world_posts.content`.
 *
 * `follows` has NO foreign keys to `users` — deliberate, not an
 * oversight. Every other user-keyed table in this repo (room_members,
 * group_chat_members, world_members) stores a raw Cognito sub with no FK
 * to a users table, because none existed before this migration. Now that
 * one does, adding a hard FK here would additionally require BOTH the
 * follower and the followee to have already saved a profile via
 * `PATCH /users/me` before a follow relationship could exist at all —
 * which would incorrectly block the extremely common real case of a user
 * following someone before ever touching their own bio/avatar.
 * Target-existence enforcement (`POST /follows/:userId`'s 404) is instead
 * a plain application-layer `SELECT` against `users`
 * (userProfileService.ts's `createFollow`), not a DB constraint.
 *
 * Composite PK (follower_id, followee_id) makes "already following" a
 * database-enforced idempotency guarantee (`INSERT ... ON CONFLICT DO
 * NOTHING`) rather than a pre-check-then-insert race. A dedicated index on
 * `followee_id` is added for the followers-list query
 * (`WHERE followee_id = $1`); `follower_id` needs no separate index for
 * the following-list query (`WHERE follower_id = $1`) since it's already
 * the composite PK's LEADING column, and Postgres can use that index's
 * leftmost prefix directly for an equality lookup on it alone.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("users", {
    user_id: { type: "text", primaryKey: true },
    display_name: { type: "text" },
    username: { type: "text" },
    bio: { type: "text" },
    avatar_url: { type: "text" },
    cover_url: { type: "text" },
    location: { type: "text" },
    links: { type: "jsonb", notNull: true, default: pgm.func("'[]'::jsonb") },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("users", "users_username_unique", {
    unique: ["username"],
  });

  pgm.createTable("follows", {
    follower_id: { type: "text", notNull: true },
    followee_id: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("follows", "follows_pkey", {
    primaryKey: ["follower_id", "followee_id"],
  });
  pgm.addConstraint("follows", "follows_no_self_follow_check", {
    check: "follower_id <> followee_id",
  });
  pgm.createIndex("follows", "followee_id");
};

exports.down = (pgm) => {
  pgm.dropTable("follows");
  pgm.dropTable("users");
};
