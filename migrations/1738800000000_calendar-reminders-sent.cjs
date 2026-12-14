/**
 * Calendar fixes — one row per reminder actually sent (event, date of the
 * occurrence, kind "before" | "day"), so a reminder is sent once even when
 * the check runs again (restart, deploy, several servers).
 */
exports.up = (pgm) => {
  pgm.createTable("calendar_reminders_sent", {
    event_id: { type: "uuid", notNull: true, references: "calendar_events", onDelete: "CASCADE" },
    occurrence_date: { type: "date", notNull: true },
    kind: { type: "text", notNull: true },
    sent_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("calendar_reminders_sent", "calendar_reminders_sent_pkey", { primaryKey: ["event_id", "occurrence_date", "kind"] });
};

exports.down = (pgm) => {
  pgm.dropTable("calendar_reminders_sent");
};
