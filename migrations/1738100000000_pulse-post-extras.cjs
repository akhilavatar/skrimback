/* eslint-disable camelcase */

/**
 * Pulse fixes (Nov 2026) — features that used to live only on the poster's
 * device now live on the server, so everyone sees the same thing:
 *   - unlock_at: Time Capsule. Until then, only the author gets the content.
 *   - poll + pulse_poll_votes: real polls (options + one vote per person).
 *   - tagged_user_ids: people tagged "with" in a post.
 *   - mentions_notified_at: @mentions/tags are notified once, when the post
 *     actually goes live (a scheduled post's created_at is its publish time).
 */
exports.up = (pgm) => {
  pgm.addColumns("pulse_posts", {
    unlock_at: { type: "timestamptz" },
    poll: { type: "jsonb" },
    tagged_user_ids: { type: "text[]", notNull: true, default: pgm.func("'{}'::text[]") },
    mentions_notified_at: { type: "timestamptz" },
  });
  // Existing posts are already live and were never going to notify anyone.
  pgm.sql("UPDATE pulse_posts SET mentions_notified_at = created_at WHERE mentions_notified_at IS NULL");
  pgm.createIndex("pulse_posts", ["created_at"], { name: "pulse_posts_pending_mentions_idx", where: "mentions_notified_at IS NULL" });

  pgm.createTable("pulse_poll_votes", {
    post_id: { type: "uuid", notNull: true, references: "pulse_posts(id)", onDelete: "CASCADE" },
    user_id: { type: "text", notNull: true },
    option_id: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("pulse_poll_votes", "pulse_poll_votes_pkey", { primaryKey: ["post_id", "user_id"] });
};

exports.down = (pgm) => {
  pgm.dropTable("pulse_poll_votes");
  pgm.dropIndex("pulse_posts", ["created_at"], { name: "pulse_posts_pending_mentions_idx" });
  pgm.dropColumns("pulse_posts", ["unlock_at", "poll", "tagged_user_ids", "mentions_notified_at"]);
};
