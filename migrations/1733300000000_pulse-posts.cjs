/* eslint-disable camelcase */

/**
 * Phase 0b, Part 1 — Content persistence backend: Pulse posts.
 *
 * Confirmed against main-app source (srkskrimv15-main-merged) before
 * writing this migration: `mockData.ts`'s `mockPosts` is the shape
 * `getPostsFromApi()` (same file) falls back to on a failed/404 `GET
 * /posts` call — that function already tries the real endpoint first, so
 * this migration/table is filling in a route behind an interface that
 * already expects it, not designing a new contract from scratch.
 * `PulseScreen.tsx` additionally confirms a `mood` field is real (rendered
 * at `post.mood`, set via `draft.mood` at post-creation time) even though
 * `mockPosts` itself doesn't happen to include one — included here on
 * that stronger, screen-level confirmation rather than the mock array
 * alone.
 *
 * Columns NOT persisted here, and why: `user`/`handle`/`avatar` (the
 * author's display name/avatar) are deliberately never denormalized into
 * any user-authored-content table in this repo — same precedent as
 * `GET /users/resolve` (never returns a display name) and group chat's
 * membership roster (`group_chat_members`, tracks only userId+role).
 * Main-app resolves a userId against its own user-profile store
 * separately; `author_user_id` is enough for that. `likes`/`comments`/
 * `shares` (raw numeric counters) and the per-viewer `isLiked`/`isSaved`
 * flags are superseded by the `reactionCounts`/`commentCount` PLACEHOLDER
 * fields this phase's response layer adds (see
 * `src/services/pulsePostsService.ts`) — Phase 1/2 of this same
 * interaction-layer effort will make those real; this phase only needs
 * them present and honestly zero, not a second, redundant raw-counter
 * column that would just drift out of sync with them later. `time`
 * (a pre-formatted relative-time string, e.g. "3h ago") is a pure
 * presentation concern derived from `created_at` — main-app already
 * computes this kind of string client-side elsewhere (see
 * `worldPostsService.ts`'s own precedent of not persisting derived
 * display strings).
 *
 * Media handling is explicitly OUT OF SCOPE for this pass — there is no
 * S3/presigned-upload infrastructure anywhere in this repo today, and
 * building one is a separate, much larger task. `media_url` is plain
 * text, exactly the way `world_posts.content`'s `imageUrl`/`videoUrl`
 * fields already are — whatever URL the client already has (even a
 * picsum/placeholder URL during this pass) is accepted as-is.
 *
 * Delete convention: HARD delete, not soft delete via a `deleted_at`
 * column. Checked against this repo's one real precedent for a
 * user-authored-content entity with its own delete endpoint,
 * `worldPostsService.ts`'s `deletePost` (Phase 15), before deciding this
 * — it does a real `DELETE FROM world_posts WHERE id = $1 AND world_id =
 * $2`, no soft-delete flag anywhere. No other table in this repo
 * (`group_chats`, `world_wiki_pages`, etc.) uses a `deleted_at` column
 * either. Matching that real, existing convention rather than
 * introducing a new, inconsistent one for this phase alone — applied the
 * same way across all three of this phase's new tables (pulse_posts,
 * sparks, vibes), not just this one.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("pulse_posts", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    author_user_id: { type: "text", notNull: true },
    caption: { type: "text", notNull: true, default: "" },
    media_url: { type: "text" },
    media_kind: { type: "text" },
    audio_context: { type: "text" },
    mood: { type: "text" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });

  pgm.addConstraint("pulse_posts", "pulse_posts_media_kind_check", {
    check: "media_kind IS NULL OR media_kind IN ('image', 'video')",
  });

  pgm.createIndex("pulse_posts", ["author_user_id", "created_at"], { name: "pulse_posts_author_created_at_idx" });
  pgm.createIndex("pulse_posts", "created_at", { name: "pulse_posts_created_at_idx" });
};

exports.down = (pgm) => {
  pgm.dropTable("pulse_posts");
};
