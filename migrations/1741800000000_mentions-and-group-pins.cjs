/* eslint-disable camelcase */
// Improvements round 1:
//  - CON-I27: when someone @mentions you in a group, the server notes the time
//    (only the time and who was mentioned; the message itself stays end-to-end
//    encrypted). Your chat list shows an @ until you read the chat.
//  - CON-I28: a group can pin one announcement for everyone. Only the message
//    id is kept (the announcement text stays encrypted on members' phones).
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.addColumns("conversation_members", {
    mention_at: { type: "timestamptz", notNull: false },
  });
  pgm.addColumns("conversations", {
    pinned_announcement_id: { type: "text", notNull: false },
    pinned_announcement_by: { type: "text", notNull: false },
    pinned_announcement_at: { type: "timestamptz", notNull: false },
  });
};

exports.down = (pgm) => {
  pgm.dropColumns("conversations", ["pinned_announcement_id", "pinned_announcement_by", "pinned_announcement_at"]);
  pgm.dropColumns("conversation_members", ["mention_at"]);
};
