/* eslint-disable camelcase */

/**
 * "Silent" inbox copies: reactions, edits, recalls, read receipts, poll
 * votes, history sync… are kept for offline devices like any copy, but are
 * not counted as new messages in the chat list's unread badge.
 */
exports.up = (pgm) => {
  pgm.addColumns("message_inbox", { silent: { type: "boolean", notNull: true, default: false } });
};

exports.down = (pgm) => {
  pgm.dropColumns("message_inbox", ["silent"]);
};
