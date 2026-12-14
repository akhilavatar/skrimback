/* eslint-disable camelcase */

/**
 * Two things that used to be saved only on the author's own device:
 *  - per-post comment settings: comments off, and filtered words
 *    (pulse_posts.comments_disabled / comment_filter_words) — now enforced
 *    by the server when anyone comments;
 *  - pinned posts on a profile (users.pinned_post_ids, up to 3).
 */
exports.up = (pgm) => {
  pgm.addColumns("pulse_posts", {
    comments_disabled: { type: "boolean", notNull: true, default: false },
    comment_filter_words: { type: "text[]", notNull: true, default: "{}" },
  });
  pgm.addColumns("users", {
    pinned_post_ids: { type: "text[]", notNull: true, default: "{}" },
  });
};

exports.down = (pgm) => {
  pgm.dropColumns("users", ["pinned_post_ids"]);
  pgm.dropColumns("pulse_posts", ["comments_disabled", "comment_filter_words"]);
};
