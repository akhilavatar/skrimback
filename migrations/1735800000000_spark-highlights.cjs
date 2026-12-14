/* eslint-disable camelcase */

/**
 * Feature: real "Add to Highlights" for Sparks. Root cause: Sparks already
 * auto-expire 24h after creation (`sparks.expires_at`, filtered — never
 * deleted — by `listSparks`/`getSpark`'s `WHERE expires_at > now()`, see
 * migration 1733400000000's doc comment), and "Add to Highlights" has no
 * backing table anywhere in this repo — a real no-op button.
 *
 * `spark_id` is the PRIMARY KEY, not a synthetic id — a highlight is a
 * strict 1:1 extension of a spark ("is this spark rescued from expiry, or
 * not"), same convention this repo already uses for `world_wiki_pages`
 * (world_id PK) and `veil_security_settings` (user_id PK). This also makes
 * "already highlighted" a real DB idempotency guarantee via a single
 * `INSERT ... ON CONFLICT (spark_id) DO NOTHING`. No FK to `sparks` —
 * deliberately: `sparksService.ts`'s `deleteSpark` hard-deletes the sparks
 * row directly (no ON DELETE CASCADE anywhere in this repo's content
 * tables — see `content_reactions`'/`content_comments`' own no-FK
 * precedent), so a real FK here would either block a highlighted spark's
 * deletion or require an explicit CASCADE this repo has no other
 * precedent for on a content table; the service layer
 * (`sparksService.ts`'s `deleteSpark`) is responsible for leaving no
 * orphaned reference to worry about in practice (an author deleting their
 * own spark removes any interest in it being highlighted too).
 *
 * `user_id` is stored redundantly alongside `spark_id` (rather than
 * joining `sparks` for it on every read) purely so `GET
 * /users/:userId/highlights` (src/contentRegistry.ts) can list a user's
 * highlights with one indexed lookup instead of a join keyed off a text
 * column with no index guarantee — it is always equal to the highlighted
 * spark's own `author_user_id` (enforced in application code,
 * `sparksService.ts`'s `addHighlight` — only a spark's own author may ever
 * highlight it), never a second, independent value.
 *
 * KEY INTERACTION WITH SPARK EXPIRY (documented explicitly since it's easy
 * to miss): this repo's Sparks expiry is "filter, don't delete" — there is
 * no daily deletion job for sparks the way there is for Pulse posts/Vibes
 * (`src/jobs/dataRetentionJob.ts`), only the `WHERE expires_at > now()`
 * filter baked into every read. Making a highlighted spark survive past
 * 24h therefore does NOT require skipping a job at all — it means
 * `listSparks`/`getSpark`'s WHERE clause must additionally treat a spark
 * as non-expired whenever a `spark_highlights` row exists for it:
 * `(expires_at > now() OR EXISTS (SELECT 1 FROM spark_highlights sh WHERE
 * sh.spark_id = id))` — see `sparksService.ts`'s own doc comment for the
 * exact SQL. Un-highlighting removes that exemption; the spark's original
 * `expires_at` (never modified by highlighting/un-highlighting) then
 * governs again immediately — if it's already in the past at the moment of
 * un-highlighting, the spark disappears from reads right away, with no
 * separate grace period.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("spark_highlights", {
    spark_id: { type: "uuid", primaryKey: true },
    user_id: { type: "text", notNull: true },
    added_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("spark_highlights", ["user_id", "added_at"]);
};

exports.down = (pgm) => {
  pgm.dropTable("spark_highlights");
};
