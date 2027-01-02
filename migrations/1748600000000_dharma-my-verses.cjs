/**
 * Speaking Krishna round 5 (Jan 2027): "My verses" and a private reflection line.
 * - dharma_saved_verses: Gita verses a person keeps to hear again.
 * - dharma_reflections: one short private line per chapter, seen only by its writer.
 */
exports.up = (pgm) => {
  pgm.createTable("dharma_saved_verses", {
    user_id: { type: "text", notNull: true },
    chapter: { type: "smallint", notNull: true },
    verse: { type: "smallint", notNull: true },
    saved_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("dharma_saved_verses", "dharma_saved_verses_pkey", { primaryKey: ["user_id", "chapter", "verse"] });
  pgm.addConstraint("dharma_saved_verses", "dharma_saved_verses_place", { check: "chapter BETWEEN 1 AND 18 AND verse BETWEEN 1 AND 78" });

  pgm.createTable("dharma_reflections", {
    user_id: { type: "text", notNull: true },
    chapter: { type: "smallint", notNull: true },
    body: { type: "varchar(280)", notNull: true },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("dharma_reflections", "dharma_reflections_pkey", { primaryKey: ["user_id", "chapter"] });
  pgm.addConstraint("dharma_reflections", "dharma_reflections_chapter", { check: "chapter BETWEEN 1 AND 18" });
};

exports.down = (pgm) => {
  pgm.dropTable("dharma_reflections");
  pgm.dropTable("dharma_saved_verses");
};
