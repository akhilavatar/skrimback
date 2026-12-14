/* eslint-disable camelcase */

/**
 * Phase 2 (Comments) — real comment backend for Phase 0b's three content
 * types (pulse_posts, sparks, vibes), replacing the hardcoded
 * `commentCount: 0` placeholder those tables' services have returned since
 * Phase 0b (Phase 1's own doc comments already flagged this as the next
 * placeholder to fill in).
 *
 * Confirmed against main-app source (srkskrimv15-main-merged) before
 * writing this migration, per this task's own instruction: `pulseComments.ts`'s
 * `getPostComments`/`addPostComment` hit a dead `/skrimchat-comments/posts/:id`
 * endpoint and fall back to deterministic fake-seeded comments (same dead-
 * third-backend pattern this repo's other content phases already found and
 * fixed). `generateComments`' own `parentRoot` logic confirms this repo's
 * comment UI only ever supports ONE level of nesting — a reply's
 * `replyToId` always points at the thread's ROOT top-level comment, never
 * at another reply. Also confirmed (not assumed): Sparks has no comment UI
 * at all (only an unrelated "reply sends a chat message" feature, out of
 * this phase's scope by the task's own instruction); Vibes DOES have a
 * comment UI (VibesScreen.tsx), but it is entirely local — no apiClient
 * call anywhere, flat (no reply threading at all), a genuinely different,
 * disconnected implementation from Pulse's dead-endpoint-with-fallback
 * pattern. This migration still builds the generic 3-content-type schema
 * (matching content_reactions' own convention) since main-app's own
 * per-content-type UI status doesn't change what this repo's data layer
 * should look like — see this phase's own summary for the full note.
 *
 * `content_type`/`content_id`/`author_user_id` mirror content_reactions'
 * exact schema conventions (same migration file this repo already has for
 * Phase 1): `content_type` is the same three literal values, CHECK-
 * constrained; `content_id`/`author_user_id` are `text`, deliberately
 * WITHOUT a foreign key — same polymorphic-target / no-local-users-table
 * trade-offs content_reactions' own doc comment already documents.
 *
 * `text` length is capped at the request layer (src/validators/commentSchemas.ts,
 * max 4000 chars) to match this repo's own established "user-authored free
 * text body" cap — the SAME 4000-char limit `pulse_posts.caption` and
 * world posts' `text` post-body field already use (confirmed by reading
 * both before picking this, not invented fresh) — deliberately NOT
 * world-wiki's much larger 50,000-char cap, since a wiki page and a single
 * comment are not the same kind of content.
 *
 * `reply_to_id` is nullable and DELIBERATELY HAS NO FOREIGN KEY, even
 * though it's a same-table self-reference (unlike content_id/
 * author_user_id, where no-FK is forced by the polymorphic-target
 * problem). This is a decision, not an oversight — a real FK with the
 * default RESTRICT behavior would BLOCK deleting a root comment that
 * already has replies, which directly conflicts with this phase's own
 * HARD-DELETE decision (see commentsService.ts's module doc comment for
 * the full soft-vs-hard-delete reasoning). Omitting the FK entirely is
 * more honest than `ON DELETE SET NULL` (which would silently turn a
 * reply into a new top-level comment) or `ON DELETE CASCADE` (which would
 * delete OTHER users' replies without their consent, just because the
 * root they replied to was removed) — a hard-deleted root simply leaves
 * its replies' `reply_to_id` pointing at a row that no longer exists,
 * harmless at the database level (no FK to violate), with the accepted
 * cost that the UI loses the "replying to X" preview text for those
 * orphaned replies. Threading validity (a `replyToId` must point at an
 * existing ROOT comment, never another reply) is enforced at the request
 * layer instead (`commentsService.ts`'s `createComment`), same posture as
 * `content_reactions.content_id`'s validity being enforced by
 * `src/reactionsRegistry.ts`'s `resolveContentAuthor`, not a DB
 * constraint.
 *
 * `id` is a DB-generated `uuid` primary key (`gen_random_uuid()`), same
 * convention as `content_reactions.id`/`notifications.id`.
 *
 * Index on `(content_type, content_id, created_at)` — the hot path for
 * `listComments`' newest-first, per-content-item query.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("content_comments", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    content_type: {
      type: "text",
      notNull: true,
      check: "content_type IN ('pulse_post', 'spark', 'vibe')",
    },
    content_id: { type: "text", notNull: true },
    author_user_id: { type: "text", notNull: true },
    text: { type: "text", notNull: true },
    reply_to_id: { type: "uuid" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });

  pgm.createIndex("content_comments", ["content_type", "content_id", "created_at"], {
    name: "content_comments_content_idx",
  });
};

exports.down = (pgm) => {
  pgm.dropTable("content_comments");
};
