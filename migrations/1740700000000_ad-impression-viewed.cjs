/* eslint-disable camelcase */
/**
 * Fix round 6 (PRO-B10): an ad impression now counts when the viewer
 * actually sees the ad, not when the server picks it.
 *
 * - ad_impressions.viewed_at: set by POST /ad-impressions/:id/viewed. The
 *   owner dashboard counts only rows with this set. Rows written before
 *   this change were already counted, so they keep counting.
 * - ad_impressions.dismissed_at: set by POST /ad-impressions/:id/dismiss;
 *   that viewer isn't shown the same campaign again for 7 days.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.addColumns("ad_impressions", {
    viewed_at: { type: "timestamptz" },
    dismissed_at: { type: "timestamptz" },
  });
  pgm.sql("UPDATE ad_impressions SET viewed_at = shown_at WHERE viewed_at IS NULL");
  pgm.createIndex("ad_impressions", ["viewer_user_id", "campaign_id"], {
    name: "ad_impressions_dismissed_idx",
    where: "dismissed_at IS NOT NULL",
  });
};

exports.down = (pgm) => {
  pgm.dropIndex("ad_impressions", ["viewer_user_id", "campaign_id"], { name: "ad_impressions_dismissed_idx" });
  pgm.dropColumns("ad_impressions", ["viewed_at", "dismissed_at"]);
};
