/* eslint-disable camelcase */

/**
 * Real group chats: roles (owner / admin / member), a group photo and who
 * created it. Existing groups get their creator (encoded in the id,
 * "gconv-<creator>-<time>-<hex>") as owner.
 */
exports.up = (pgm) => {
  pgm.addColumns("conversation_members", {
    role: { type: "text", notNull: true, default: "member" },
  });
  pgm.addConstraint("conversation_members", "conversation_members_role_check", { check: "role IN ('owner', 'admin', 'member')" });
  pgm.addColumns("conversations", {
    avatar_url: { type: "text" },
    created_by: { type: "text" },
  });
  pgm.sql(`
    UPDATE conversations SET created_by = substring(conversation_id from '^gconv-(.+)-[0-9]+-[0-9a-f]{8}$')
     WHERE is_group AND created_by IS NULL`);
  pgm.sql(`
    UPDATE conversation_members cm SET role = 'owner'
      FROM conversations c
     WHERE c.conversation_id = cm.conversation_id AND c.is_group AND c.created_by = cm.user_id`);
};

exports.down = (pgm) => {
  pgm.dropColumns("conversations", ["avatar_url", "created_by"]);
  pgm.dropConstraint("conversation_members", "conversation_members_role_check");
  pgm.dropColumns("conversation_members", ["role"]);
};
