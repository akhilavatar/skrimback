/* eslint-disable camelcase */

/**
 * Phase 0b, Part 1 — Content persistence backend: Sparks.
 *
 * Confirmed against main-app source (srkskrimv15-main-merged) before
 * writing this migration: `mockData.ts`'s `mockSparks` is the shape
 * `getSparksFromApi()` (same file) falls back to on a failed/404 `GET
 * /sparks` call.
 *
 * `type` mirrors `SparkCreator.tsx`'s real, exhaustive set
 * ('text'/'image'/'video' — confirmed by grep, no other type is ever
 * constructed). `text_content`/`media_url`/`background_theme` are all
 * nullable and populated per-type by application code (`sparksService.ts`),
 * not enforced by a per-type CHECK constraint here — matches this repo's
 * existing `world_posts.content` jsonb precedent of trusting the service
 * layer to populate the right subset of fields for a given type, rather
 * than encoding that as SQL.
 *
 * `expires_at` is always `created_at + 24h`, computed and stored by
 * application code (`sparksService.ts`), not a DB trigger/generated
 * column — deliberately, so the 24h window is easy to find/change in one
 * place (a plain constant) rather than buried in migration SQL. This is
 * the one genuinely load-bearing piece of TTL logic in this phase:
 * `listSparks` filters `WHERE expires_at > now()`, so an expired spark
 * never appears in a list call even though its row is never actually
 * deleted by this phase (no sweep/cron job — an expired row is simply
 * excluded from reads, same "filter, don't delete" pattern this repo
 * already uses for ephemeral-but-persisted state elsewhere, e.g.
 * `payment_orders` rows are never deleted after their relevance window
 * closes either).
 *
 * Collab fields (`collab_partner_user_id`, `collab_status`) — confirmed
 * against `mockData.ts`'s `mockSparks[0]` (`isCollab`/`creator`/
 * `collabPartner`/`status`) and `SparkViewer.tsx`'s real accept/decline UI
 * before including these: collab accept/decline in the current app is
 * ENTIRELY a client-local `localStorage` status-field mutation (confirmed
 * by reading `SparkViewer.tsx`'s Accept/Decline button handlers in
 * full — both only read/write `localStorage.skrimchat_collab_invites`/
 * `skrimchat_sparks`, no API call, no separate invite entity with its own
 * id) — there is no separate request/response entity beyond a status
 * field, so persisting `collab_status` here (rather than a whole separate
 * `spark_collab_invites` table) is the correct scope match, not a
 * half-built version of a bigger feature. `sparksService.ts`'s
 * `respondToCollab` is the one real write path for this status field,
 * gated to the invited partner only.
 *
 * Delete convention: HARD delete, matching `pulse_posts`/`world_posts` —
 * see `1733300000000_pulse-posts.cjs`'s doc comment for the full
 * reasoning. No `deleted_at` column.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("sparks", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    author_user_id: { type: "text", notNull: true },
    type: { type: "text", notNull: true },
    text_content: { type: "text" },
    media_url: { type: "text" },
    background_theme: { type: "text" },
    mood: { type: "text" },
    collab_partner_user_id: { type: "text" },
    collab_status: { type: "text" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    expires_at: { type: "timestamptz", notNull: true },
  });

  pgm.addConstraint("sparks", "sparks_type_check", {
    check: "type IN ('text', 'image', 'video')",
  });
  pgm.addConstraint("sparks", "sparks_collab_status_check", {
    check: "collab_status IS NULL OR collab_status IN ('pending', 'accepted', 'declined')",
  });

  pgm.createIndex("sparks", ["author_user_id", "created_at"], { name: "sparks_author_created_at_idx" });
  pgm.createIndex("sparks", "created_at", { name: "sparks_created_at_idx" });
  pgm.createIndex("sparks", "expires_at", { name: "sparks_expires_at_idx" });
};

exports.down = (pgm) => {
  pgm.dropTable("sparks");
};
