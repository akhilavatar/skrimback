/* eslint-disable camelcase */
/**
 * Fix round 2 (WLD-B02): a scheduled World event or announcement now
 * notifies members when it goes live, not when it is written. This column
 * records when a post's "new post" notifications were sent (or skipped,
 * for post types that never notify). A per-minute sweep picks up scheduled
 * posts that are due and still have it unset. Every post that already
 * exists is marked as handled, so nothing old is sent again.
 */
exports.up = (pgm) => {
  pgm.addColumn("world_posts", {
    fanout_notified_at: { type: "timestamptz", notNull: false },
  });
  pgm.sql("UPDATE world_posts SET fanout_notified_at = now()");
  pgm.createIndex("world_posts", "scheduled_for", {
    name: "world_posts_fanout_pending_idx",
    where: "fanout_notified_at IS NULL",
  });
};

exports.down = (pgm) => {
  pgm.dropIndex("world_posts", "scheduled_for", { name: "world_posts_fanout_pending_idx" });
  pgm.dropColumn("world_posts", "fanout_notified_at");
};
