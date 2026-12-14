/* eslint-disable camelcase */

/**
 * Phase 1 (Reactions) — real reaction backend for Phase 0b's three content
 * types (pulse_posts, sparks, vibes), replacing the hardcoded
 * `reactionCounts: {}` placeholder those tables' services have returned
 * since Phase 0b.
 *
 * Confirmed against main-app source (srkskrimv15-main-merged) before
 * writing this migration, per this task's own instruction: `mockData.ts`'s
 * `SKRIM_REACTIONS` is a fixed, closed list of 8 named types (pulse, blaze,
 * vibe, nova, slay, haunt, dead, wave) — not free-form — and
 * `PulseScreen.tsx`'s `handleReact` is a toggle/replace model, ONE
 * reaction slot per user per content item (tapping a new reaction replaces
 * any existing one from that user; tapping the same one again removes it),
 * not "multiple simultaneous reactions per user". The schema below is
 * built around that constraint.
 *
 * `content_type` uses the exact same three literal values
 * (`pulse_post`/`spark`/`vibe`) `src/contentRegistry.ts`/
 * `notificationsService.ts` calls already use as this repo's own
 * discriminator convention for these tables (confirmed by reading
 * `src/contentRegistry.ts` before picking these, not invented fresh).
 *
 * `content_id` is `text`, deliberately WITHOUT a foreign key — the three
 * content tables (pulse_posts, sparks, vibes) are separate tables, so a
 * single polymorphic FK isn't practical here. Same intentional trade-off
 * this repo's own `notifications.content_id` migration doc comment
 * already accepts for the identical reason.
 *
 * `user_id` is `text`, no FK — same no-local-`users`-table convention
 * every other user-keyed column in this repo uses.
 *
 * `reaction_type` is CHECK-constrained to the 8 known values (defense in
 * depth on top of the request-layer zod enum in
 * `src/validators/reactionSchemas.ts`, which is the primary validation
 * boundary).
 *
 * UNIQUE (content_type, content_id, user_id) is what makes "one reaction
 * slot per user per content item" an actual database-enforced guarantee,
 * not just a hopeful application-level convention — `setReaction`
 * (`src/services/reactionsService.ts`) depends on this constraint for its
 * single-statement `INSERT ... ON CONFLICT (...) DO UPDATE` upsert.
 *
 * `id` is a DB-generated `uuid` primary key (`gen_random_uuid()`, same
 * convention as `notifications.id` — there's no reason this id needs to
 * be known before the INSERT executes).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("content_reactions", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    content_type: {
      type: "text",
      notNull: true,
      check: "content_type IN ('pulse_post', 'spark', 'vibe')",
    },
    content_id: { type: "text", notNull: true },
    user_id: { type: "text", notNull: true },
    reaction_type: {
      type: "text",
      notNull: true,
      check: "reaction_type IN ('pulse', 'blaze', 'vibe', 'nova', 'slay', 'haunt', 'dead', 'wave')",
    },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });

  pgm.addConstraint("content_reactions", "content_reactions_one_per_user_unique", {
    unique: ["content_type", "content_id", "user_id"],
  });

  pgm.createIndex("content_reactions", ["content_type", "content_id"], {
    name: "content_reactions_content_idx",
  });
};

exports.down = (pgm) => {
  pgm.dropTable("content_reactions");
};
