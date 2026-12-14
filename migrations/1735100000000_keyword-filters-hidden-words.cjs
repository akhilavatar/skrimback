/* eslint-disable camelcase */

/**
 * Keyword Filters + Hidden Words — real backend for two Privacy & Safety
 * UI entries that were previously localStorage-only with zero server-side
 * enforcement (main-app's `PrivacySettingsSheet.tsx` already tries a real
 * backend first — `GET/POST /skrimchat-social-graph/keywords` and
 * `GET/POST /skrimchat-social-graph/hidden-words`, `mockSocialGraph.ts` —
 * and only falls back to `localStorage` on failure, same dead-endpoint
 * pattern this repo has already found and fixed for Saved Items/Coin
 * Wallet/etc.).
 *
 * -----------------------------------------------------------------------
 * CONFIRMED, NOT GUESSED: Keyword Filters and Hidden Words are two
 * genuinely DIFFERENT features, not the same feature built twice under
 * different names. Read directly from main-app's real UI copy
 * (`PrivacySettingsSheet.tsx`) and its mock backend's own section comment
 * (`mockSocialGraph.ts`) before writing this migration:
 *
 *   - KEYWORD FILTERS: UI copy is "Block comments with custom words";
 *     `mockSocialGraph.ts` groups these under a `// KEYWORD FILTERS
 *     (comments & DMs)` section header. This is the caller's personal
 *     filter over COMMENTS directed at them (and, in principle, DMs — but
 *     this server has no way to filter DM content since 1:1 chat is E2EE
 *     opaque envelopes it never decrypts; see keywordFilterService.ts's
 *     module doc comment for the enforcement scope this repo can actually
 *     provide). Enforced server-side in commentsService.ts's listComments.
 *
 *   - HIDDEN WORDS: UI copy is "Sensitive filter & custom post-hiding
 *     words" (paired in the same screen with a "Sensitive Content Filter"
 *     toggle). This is the caller's personal filter over their OWN FEED
 *     content (Pulse posts / Sparks / Vibes) — words that, if present in
 *     something the caller would otherwise see in their feed, hide that
 *     item from them. Enforced server-side in pulsePostsService.ts/
 *     sparksService.ts/vibesService.ts's list functions.
 *
 * Same shape (`user_id`, a lowercased word, `created_at`), deliberately
 * kept as two separate tables rather than one polymorphic
 * `content_filters(scope, word)` table — same "separate concepts, separate
 * tables" precedent this repo already established for blocked_users vs
 * muted_users vs restricted_users (migration 1735000000000's doc comment):
 * each has a genuinely different enforcement surface, and folding them
 * together would only add a `scope` filter to every query for no benefit.
 *
 * Composite PK on both makes "already filtered/hidden" a database-enforced
 * idempotency guarantee (`INSERT ... ON CONFLICT DO NOTHING`), same as
 * `follows`/`blocked_users`. No FK to `users` — same convention as every
 * other user-keyed table in this repo (no local `users`-row guarantee).
 * Lowercased at insert (application layer, keywordFilterService.ts) so
 * matching against lowercased content text is a plain substring check with
 * no per-comparison case-folding needed.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("keyword_filters", {
    user_id: { type: "text", notNull: true },
    keyword: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("keyword_filters", "keyword_filters_pkey", { primaryKey: ["user_id", "keyword"] });

  pgm.createTable("hidden_words", {
    user_id: { type: "text", notNull: true },
    word: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("hidden_words", "hidden_words_pkey", { primaryKey: ["user_id", "word"] });
};

exports.down = (pgm) => {
  pgm.dropTable("hidden_words");
  pgm.dropTable("keyword_filters");
};
