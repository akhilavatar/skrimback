/* eslint-disable camelcase */

/**
 * SkrimChat Books: a book is a titled collection of article chapters.
 *   books           — title, description, cover, status (ongoing/completed)
 *   pulse_posts     — + book_id, chapter_number (articles only)
 * Deleting a book keeps its chapters as standalone articles.
 */
exports.up = (pgm) => {
  pgm.createTable("books", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    author_user_id: { type: "text", notNull: true },
    title: { type: "text", notNull: true },
    description: { type: "text" },
    cover: { type: "jsonb" },
    status: { type: "text", notNull: true, default: "ongoing" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("books", "books_status_check", { check: "status IN ('ongoing', 'completed')" });
  pgm.addConstraint("books", "books_title_check", { check: "length(btrim(title)) BETWEEN 1 AND 200" });
  pgm.createIndex("books", ["author_user_id", "updated_at"], { name: "books_author_idx" });

  pgm.addColumns("pulse_posts", {
    book_id: { type: "uuid", references: "books", onDelete: "SET NULL" },
    chapter_number: { type: "integer" },
  });
  pgm.addConstraint("pulse_posts", "pulse_posts_chapter_check", {
    check: "(book_id IS NULL AND chapter_number IS NULL) OR (book_id IS NOT NULL AND chapter_number >= 1 AND kind = 'article')",
  });
  pgm.sql(`CREATE UNIQUE INDEX pulse_posts_book_chapter_uniq ON pulse_posts (book_id, chapter_number) WHERE book_id IS NOT NULL`);
};

exports.down = (pgm) => {
  pgm.sql(`DROP INDEX IF EXISTS pulse_posts_book_chapter_uniq`);
  pgm.dropConstraint("pulse_posts", "pulse_posts_chapter_check");
  pgm.dropColumns("pulse_posts", ["book_id", "chapter_number"]);
  pgm.dropTable("books");
};
