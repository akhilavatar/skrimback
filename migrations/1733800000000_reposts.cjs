/* eslint-disable camelcase */

/**
 * Phase 3 — Reshare, mechanism #1: REPOST (pure pointer).
 *
 * Per the prior scoping session (report only, no code — treated as ground
 * truth for this phase, not re-derived here): "reshare" is actually two
 * structurally different mechanisms. A repost of a Pulse post or Vibe
 * within its own feed is a PURE POINTER — it never becomes its own content
 * row, and every reaction/comment on a repost resolves to the ORIGINAL
 * content's real reactions/comments (this table carries no reaction/
 * comment relationship of its own). The other mechanism (resharing AS a
 * new Spark/Vibe) is real content duplication and lives on `sparks`/
 * `vibes` directly — see migration 1733900000000_reshare-from-columns.cjs,
 * not this table.
 *
 * `reposter_user_id`/`original_content_id` are plain `text`, no FK — same
 * polymorphic-target/no-local-users-table trade-off `content_reactions`/
 * `content_comments` already document. `original_content_type` is the
 * same 3-literal CHECK convention as those two tables.
 *
 * `quote_text` is nullable `text`, capped at the REQUEST layer (see
 * src/validators/repostSchemas.ts) at 4000 chars — matched from
 * `content_comments.text`'s own cap (the closest existing precedent for a
 * short, user-authored free-text field), per this phase's own instruction
 * to check and match an existing cap rather than invent a new one. Lives
 * on this pointer row, not promoted into a full content-row model — quote
 * text is confirmed not independently interactive in the current UI (no
 * reactions/comments/edits target a quote specifically).
 *
 * UNIQUE (reposter_user_id, original_content_type, original_content_id) —
 * main-app's existing client-side "already reposted" dedupe check implies
 * one repost per user per piece of content; this makes that a real DB
 * guarantee, same pattern as `content_reactions`' own one-reaction-slot
 * uniqueness (migration 1733600000000_content-reactions.cjs).
 *
 * `id` is a DB-generated `uuid` primary key (`gen_random_uuid()`), same
 * convention as `content_reactions.id`/`notifications.id`/
 * `content_comments.id`.
 *
 * Index on (reposter_user_id, created_at) — the hot path for the Reposts
 * tab's per-user, newest-first list query (repostsService.ts's
 * listReposts).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("reposts", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    reposter_user_id: { type: "text", notNull: true },
    original_content_type: {
      type: "text",
      notNull: true,
      check: "original_content_type IN ('pulse_post', 'spark', 'vibe')",
    },
    original_content_id: { type: "text", notNull: true },
    quote_text: { type: "text" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });

  pgm.addConstraint("reposts", "reposts_unique_per_user_content", {
    unique: ["reposter_user_id", "original_content_type", "original_content_id"],
  });

  pgm.createIndex("reposts", ["reposter_user_id", "created_at"], { name: "reposts_reposter_created_at_idx" });
};

exports.down = (pgm) => {
  pgm.dropTable("reposts");
};
