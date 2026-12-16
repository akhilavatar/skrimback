/* eslint-disable camelcase */
// Low round 6 (PUL-B31): "Hide this post" is kept per account on the server,
// so a hidden post stays hidden after a reload, on every device, and its
// repost copies are hidden too.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("hidden_items", {
    user_id: { type: "text", notNull: true },
    content_type: { type: "text", notNull: true },
    content_id: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("hidden_items", "hidden_items_pkey", { primaryKey: ["user_id", "content_type", "content_id"] });
};

exports.down = (pgm) => {
  pgm.dropTable("hidden_items");
};
