/* eslint-disable camelcase */

/**
 * Phase 0b, Part 1 — Content persistence backend: Vibes.
 *
 * Confirmed against main-app source (srkskrimv15-main-merged) before
 * writing this migration: `mockData.ts`'s `mockReels` is the shape this
 * task's own instructions point at for field selection. Note the fallback
 * array `getVibesFromApi()` (same file) actually returns on a failed/404
 * `GET /vibes` call has a slightly different, narrower shape than
 * `mockReels` (no `creatorCountry`/`creatorState`/`creatorCity`/
 * `language`) — this migration follows the broader `mockReels` shape per
 * this task's explicit instruction, since `creatorCountry`/`creatorCity`
 * are confirmed actively rendered on-screen (`DiscoverScreen.tsx`:
 * `{vibe.user} in {vibe.creatorCity}`), not merely present in unused mock
 * data.
 *
 * `video_url` is `NOT NULL` (a Vibe is fundamentally a video post,
 * confirmed by every mock entry and by `type: 'video'` in
 * `getVibesFromApi()`'s own fallback shape) — `thumbnail_url` is nullable
 * (a poster-frame convenience, not the content itself).
 * `creator_state`/`creator_language` are persisted for parity with
 * `mockReels` (and to avoid silently dropping data a future screen could
 * read) even though only `creator_country`/`creator_city` were confirmed
 * actively rendered by this task's own source check — flagged here rather
 * than silently assumed either way.
 *
 * Media handling is explicitly OUT OF SCOPE for this pass — same as
 * `pulse_posts`/`sparks` — `video_url`/`thumbnail_url` are plain text,
 * accepted as-is, no upload pipeline.
 *
 * Delete convention: HARD delete, matching `pulse_posts`/`sparks`/
 * `world_posts` — see `1733300000000_pulse-posts.cjs`'s doc comment for
 * the full reasoning. No `deleted_at` column.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("vibes", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    author_user_id: { type: "text", notNull: true },
    video_url: { type: "text", notNull: true },
    thumbnail_url: { type: "text" },
    caption: { type: "text", notNull: true, default: "" },
    audio_context: { type: "text" },
    mood: { type: "text" },
    creator_country: { type: "text" },
    creator_state: { type: "text" },
    creator_city: { type: "text" },
    creator_language: { type: "text" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });

  pgm.createIndex("vibes", ["author_user_id", "created_at"], { name: "vibes_author_created_at_idx" });
  pgm.createIndex("vibes", "created_at", { name: "vibes_created_at_idx" });
};

exports.down = (pgm) => {
  pgm.dropTable("vibes");
};
