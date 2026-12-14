/* eslint-disable camelcase */

/**
 * Group messages, Part 2: a small log of who joined / left / was removed,
 * role changes and renames, so every member's chat shows the same
 * "Priya added Ravi" notices — even members who were offline when it
 * happened. Membership facts only; never message content.
 */
exports.up = (pgm) => {
  pgm.createTable("group_events", {
    id: "bigserial primary key",
    conversation_id: { type: "text", notNull: true, references: "conversations(conversation_id)", onDelete: "CASCADE" },
    kind: { type: "text", notNull: true },
    actor_user_id: { type: "text" },
    target_user_id: { type: "text" },
    detail: { type: "jsonb", notNull: true, default: pgm.func("'{}'::jsonb") },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("group_events", "group_events_kind_check", {
    check: "kind IN ('created', 'added', 'removed', 'left', 'role', 'owner', 'renamed', 'photo')",
  });
  pgm.createIndex("group_events", ["conversation_id", "id"]);
};

exports.down = (pgm) => {
  pgm.dropTable("group_events");
};
