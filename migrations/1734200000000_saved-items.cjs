/* eslint-disable camelcase */

/**
 * Real Bookmarks/Saved backend. Today, main-app's `savedStore.ts`
 * (separate repo) already calls `GET /skrimchat-saved-items` and `POST
 * /skrimchat-saved-items/{save,unsave}` first, falling back to
 * localStorage only on failure — same "already tries a real endpoint
 * first" posture Phase 0b's `getPostsFromApi()`/etc. were in before that
 * phase built their backend — so this fills in real routes behind an
 * interface that already expects them.
 *
 * This table records only the POINTER (user_id, content_type, content_id)
 * — NOT a copy of the saved content itself. `savedStore.ts`'s
 * `savePost(postId, postObj?)` call does send a full `postObj` blob, but
 * that object is never trusted or stored here: the real content already
 * lives in `pulse_posts`/`sparks`/`vibes` (Phase 0b), so
 * `savedItemsService.ts`'s `listSavedItems` re-hydrates each saved pointer
 * from its real content table on every read instead — same "resolve
 * against the real source of truth, don't cache a client-supplied copy
 * that can drift stale" posture `repostsService.ts`'s own bare-pointer
 * design doc comment already establishes for reposts.
 *
 * `content_type`/`content_id`/`user_id` follow the exact same
 * CHECK-constrained 3-literal / no-FK conventions as `content_reactions`/
 * `content_comments`/`reposts` (see those migrations' own doc comments for
 * the shared reasoning: content_id can't carry a single FK across three
 * separate content tables, and user_id has no local `users` row
 * guaranteed to exist for every real Cognito account).
 *
 * UNIQUE (user_id, content_type, content_id) is what makes "saving the
 * same item twice is a no-op, not a duplicate row" a real database
 * guarantee — `saveItem` (`src/services/savedItemsService.ts`) depends on
 * this constraint for its single-statement `INSERT ... ON CONFLICT (...)
 * DO NOTHING` upsert, same pattern `content_reactions`'s own unique
 * constraint already established for this repo.
 *
 * `id` is a DB-generated `uuid` primary key (`gen_random_uuid()`), same
 * convention as `content_reactions.id`/`reposts.id`.
 *
 * Index on `(user_id, created_at)` — the hot path for
 * `GET /skrimchat-saved-items`'s per-user, newest-first list query.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("saved_items", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    user_id: { type: "text", notNull: true },
    content_type: {
      type: "text",
      notNull: true,
      check: "content_type IN ('pulse_post', 'spark', 'vibe')",
    },
    content_id: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });

  pgm.addConstraint("saved_items", "saved_items_unique_per_user_content", {
    unique: ["user_id", "content_type", "content_id"],
  });

  pgm.createIndex("saved_items", ["user_id", "created_at"], { name: "saved_items_user_created_at_idx" });
};

exports.down = (pgm) => {
  pgm.dropTable("saved_items");
};
