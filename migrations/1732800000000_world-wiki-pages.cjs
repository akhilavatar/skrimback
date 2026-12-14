/* eslint-disable camelcase */

/**
 * Phase 17a — Worlds v1 wiki backend.
 *
 * `world.wikiText` (WorldDetailScreen.tsx's AboutTab, main-app) has never
 * been populated by anything, anywhere — confirmed by grep before this
 * task (zero writers, zero mock data) during the Phase 17 scoping pass.
 * This is a genuinely new build, not an extension of a partial one.
 *
 * Minimal last-write-wins schema, confirmed sufficient by that same
 * scoping pass: no concurrent-editing UX exists anywhere in the app, so
 * no CRDT/versioning/revision-history is warranted — one row per world,
 * overwritten in place on every edit.
 *
 * `world_id` is the PRIMARY KEY (not a separate serial id) — this table
 * is a strict 1:1 extension of `worlds`, same "keyed by the parent's own
 * id, not a synthetic one" convention `world_events` (Phase 15) already
 * established for its own 1:1-with-a-post relationship. A world with no
 * wiki content yet simply has no row here — GET returns an empty default
 * rather than requiring a row to exist first (mirrors world_posts'
 * listPosts returning `[]` for a world with no posts, not a 404).
 *
 * `last_edited_by`/`last_edited_at` are only ever set together, by the
 * same UPSERT that sets `content` — there is no "row exists but was never
 * edited" state, so both are NOT NULL (the row itself doesn't exist until
 * the first real edit).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("world_wiki_pages", {
    world_id: {
      type: "text",
      primaryKey: true,
      references: "worlds",
      onDelete: "CASCADE",
    },
    content: { type: "text", notNull: true },
    last_edited_by: { type: "text", notNull: true },
    last_edited_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
};

exports.down = (pgm) => {
  pgm.dropTable("world_wiki_pages");
};
