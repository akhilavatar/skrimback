/* eslint-disable camelcase */
/**
 * Fix round 8 (CON-B18, IDN-B11): a person and a chat message can now be
 * reported, not only a Pulse post, Spark or Vibe.
 *
 * - content_type may now also be 'user' (content_id = that person's id) or
 *   'chat_message' (content_id = the message id).
 * - reported_user_id: whose account or message it is.
 * - conversation_id: the chat a reported message came from, when known.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.dropConstraint("content_reports", "content_reports_content_type_check");
  pgm.addConstraint("content_reports", "content_reports_content_type_check", {
    check: "content_type IN ('pulse_post', 'spark', 'vibe', 'user', 'chat_message')",
  });
  pgm.addColumns("content_reports", {
    reported_user_id: { type: "text" },
    conversation_id: { type: "text" },
  });
  pgm.createIndex("content_reports", "reported_user_id");
};

exports.down = (pgm) => {
  pgm.dropIndex("content_reports", "reported_user_id");
  pgm.dropColumns("content_reports", ["reported_user_id", "conversation_id"]);
  pgm.sql("DELETE FROM content_reports WHERE content_type IN ('user', 'chat_message')");
  pgm.dropConstraint("content_reports", "content_reports_content_type_check");
  pgm.addConstraint("content_reports", "content_reports_content_type_check", {
    check: "content_type IN ('pulse_post', 'spark', 'vibe')",
  });
};
