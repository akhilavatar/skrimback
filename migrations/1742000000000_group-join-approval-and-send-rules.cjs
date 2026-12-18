/* eslint-disable camelcase */
// Improvements round 4:
//  - CON-I32: an invite link can ask an admin to approve each person who
//    taps it. Those people wait in group_join_requests until an admin says
//    yes or no.
//  - CON-I34: big or announcement groups can let only admins send new
//    messages, or slow everyone down to one message every N seconds.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.addColumns("group_invite_links", {
    require_approval: { type: "boolean", notNull: true, default: false },
  });
  pgm.addColumns("conversations", {
    only_admins_send: { type: "boolean", notNull: true, default: false },
    slow_mode_seconds: { type: "integer", notNull: true, default: 0 },
  });
  pgm.createTable("group_join_requests", {
    conversation_id: { type: "text", notNull: true, references: "conversations(conversation_id)", onDelete: "CASCADE" },
    user_id: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("group_join_requests", "group_join_requests_pkey", { primaryKey: ["conversation_id", "user_id"] });
};

exports.down = (pgm) => {
  pgm.dropTable("group_join_requests");
  pgm.dropColumns("conversations", ["only_admins_send", "slow_mode_seconds"]);
  pgm.dropColumns("group_invite_links", ["require_approval"]);
};
