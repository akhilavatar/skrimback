/**
 * Gyana Kosha round 5 (Jan 2027): the library entries a person keeps
 * ("saved") and the temples they have been to ("visited"). Private: only ever
 * read back by the person who made them. The entries themselves live in the
 * app; this table only holds their ids.
 */
exports.up = (pgm) => {
  pgm.createTable("dharma_kosha_marks", {
    user_id: { type: "text", notNull: true },
    entry_id: { type: "varchar(80)", notNull: true },
    mark: { type: "varchar(10)", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("dharma_kosha_marks", "dharma_kosha_marks_pkey", { primaryKey: ["user_id", "mark", "entry_id"] });
  pgm.addConstraint("dharma_kosha_marks", "dharma_kosha_marks_kind", { check: "mark IN ('saved', 'visited')" });
};

exports.down = (pgm) => {
  pgm.dropTable("dharma_kosha_marks");
};
