/*
 * Group details and safer invite links (Medium round 2).
 *  - conversations: description, rules and private/public type for groups (CON-B02).
 *  - group_invite_links: on/off, expiry, max uses and a use count (CON-B103).
 *  - group_bans: people an admin removed. They can't rejoin by link until an
 *    admin adds them back (CON-B103).
 */
exports.up = (pgm) => {
  pgm.addColumns("conversations", {
    description: { type: "text" },
    rules: { type: "text" },
    visibility: { type: "text", notNull: true, default: "private" },
  });
  pgm.addColumns("group_invite_links", {
    enabled: { type: "boolean", notNull: true, default: true },
    expires_at: { type: "timestamptz" },
    max_uses: { type: "integer" },
    uses: { type: "integer", notNull: true, default: 0 },
  });
  pgm.createTable("group_bans", {
    conversation_id: { type: "text", notNull: true, references: "conversations(conversation_id)", onDelete: "CASCADE" },
    user_id: { type: "text", notNull: true },
    banned_by: { type: "text" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("group_bans", "group_bans_pkey", { primaryKey: ["conversation_id", "user_id"] });
};
exports.down = (pgm) => {
  pgm.dropTable("group_bans");
  pgm.dropColumns("group_invite_links", ["enabled", "expires_at", "max_uses", "uses"]);
  pgm.dropColumns("conversations", ["description", "rules", "visibility"]);
};
