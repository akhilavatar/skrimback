/* eslint-disable camelcase */

/**
 * Phase 17B — real ad delivery: impressions, clicks, real per-user
 * frequency capping. Phase 17A (migration 1736400000000) made campaign
 * creation/targeting/payment real; nothing before this task ever actually
 * showed an ad to anyone or recorded that it happened. `ad_impressions` is
 * the ONLY record of "this campaign was shown to this viewer" — see
 * src/services/promoteService.ts's `selectAdForUser` doc comment for why a
 * row is written at SELECTION time (the server already knows it's about to
 * hand this ad to the client) rather than requiring a separate client
 * confirmation call.
 *
 * `campaign_id` is a REAL foreign key to `ad_campaigns(id)` (this repo owns
 * that table — same precedent `ad_campaign_payments.campaign_id` already
 * established in the prior migration), `ON DELETE CASCADE` since an
 * impression/click record has no meaning once its campaign is gone. No FK
 * on `viewer_user_id` — same no-local-users-table-guarantee convention
 * every other user-keyed column in this repo uses.
 *
 * Index `(campaign_id, viewer_user_id, shown_at)` on `ad_impressions` is
 * the ONE index this feature's real-time hot path needs: `selectAdForUser`
 * runs `... WHERE campaign_id = $1 AND viewer_user_id = $2 AND shown_at >
 * now() - interval '24 hours'` once PER CANDIDATE CAMPAIGN on every feed
 * request that has any eligible campaign at all — this is the actual,
 * real-time frequency-cap enforcement this task asked for, not a
 * decorative column. The same leading-column prefix also serves
 * `GET /ad-campaigns/:id/dashboard`'s aggregate `COUNT(*) WHERE
 * campaign_id = $1` for free (a query on just the leading column of a
 * composite index is still an efficient index range scan).
 *
 * `ad_clicks` has no unique constraint — a real click today, and a real
 * click again next week, are both genuine engagement and both count.
 * Spam-click dedup is a short ROLLING WINDOW check
 * (`config.adClickDedupWindowMs`, default 1h) done in application code at
 * write time (`promoteService.ts`'s `recordAdClick`), not a DB constraint —
 * a `UNIQUE` constraint can't express "at most one per rolling hour,"
 * unlike a true "at most one ever" invariant this repo uses UNIQUE for
 * elsewhere (e.g. `saved_items`). Index `(campaign_id, viewer_user_id,
 * clicked_at)` supports that same dedup check; a plain index on
 * `campaign_id` alone would already be implied by that composite index's
 * leading column, so no second index is added.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("ad_impressions", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    campaign_id: {
      type: "uuid",
      notNull: true,
      references: "ad_campaigns(id)",
      onDelete: "CASCADE",
    },
    viewer_user_id: { type: "text", notNull: true },
    shown_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    // Which feed/format context this impression appeared in — see
    // promoteService.ts's PLACEMENT_TO_FORMATS doc comment for the real,
    // confirmed set of values ('pulse_feed', 'spark_stories').
    placement: { type: "text", notNull: true },
  });
  pgm.createIndex("ad_impressions", ["campaign_id", "viewer_user_id", "shown_at"]);

  pgm.createTable("ad_clicks", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    campaign_id: {
      type: "uuid",
      notNull: true,
      references: "ad_campaigns(id)",
      onDelete: "CASCADE",
    },
    viewer_user_id: { type: "text", notNull: true },
    clicked_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("ad_clicks", ["campaign_id", "viewer_user_id", "clicked_at"]);
};

exports.down = (pgm) => {
  pgm.dropTable("ad_clicks");
  pgm.dropTable("ad_impressions");
};
