/*
 * One report per person per item (SYS-B07 / SYS-B08). Older duplicate rows
 * are folded into the first one, then a unique index stops new duplicates.
 */
exports.up = (pgm) => {
  pgm.sql(`
    DELETE FROM content_reports a USING content_reports b
     WHERE a.reporter_user_id = b.reporter_user_id AND a.content_type = b.content_type AND a.content_id = b.content_id
       AND (a.created_at > b.created_at OR (a.created_at = b.created_at AND a.id > b.id))
  `);
  pgm.createIndex("content_reports", ["reporter_user_id", "content_type", "content_id"], { unique: true, name: "content_reports_one_per_reporter_idx" });
};
exports.down = (pgm) => {
  pgm.dropIndex("content_reports", [], { name: "content_reports_one_per_reporter_idx" });
};
