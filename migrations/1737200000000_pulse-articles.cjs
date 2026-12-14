/* eslint-disable camelcase */

/**
 * Articles. The Write Article composer used to be saved as a plain text
 * post (title and "article" type lost). Adds:
 *   kind   'post' | 'article'
 *   title  article title (articles only)
 *   cover  jsonb {theme?: string, imageUrl?: string} — article cover
 */
exports.up = (pgm) => {
  pgm.addColumns("pulse_posts", {
    kind: { type: "text", notNull: true, default: "post" },
    title: { type: "text" },
    cover: { type: "jsonb" },
  });
  pgm.addConstraint("pulse_posts", "pulse_posts_kind_check", { check: "kind IN ('post', 'article')" });
  pgm.addConstraint("pulse_posts", "pulse_posts_article_title_check", {
    check: "kind <> 'article' OR (title IS NOT NULL AND length(btrim(title)) > 0)",
  });
};

exports.down = (pgm) => {
  pgm.dropConstraint("pulse_posts", "pulse_posts_article_title_check");
  pgm.dropConstraint("pulse_posts", "pulse_posts_kind_check");
  pgm.dropColumns("pulse_posts", ["kind", "title", "cover"]);
};
