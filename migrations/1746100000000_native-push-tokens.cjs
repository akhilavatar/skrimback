/* eslint-disable camelcase */
// Skrim Rail round 16: push tokens from the Android and iOS apps (Firebase
// Cloud Messaging). One row per token; a token moves to whoever registered it
// last (a shared phone). Tokens FCM reports as gone are deleted when sending.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("native_push_tokens", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    user_id: { type: "text", notNull: true },
    token: { type: "text", notNull: true, unique: true },
    platform: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    last_used_at: { type: "timestamptz" },
  });
  pgm.addConstraint("native_push_tokens", "native_push_tokens_platform_check", "CHECK (platform IN ('android','ios'))");
  pgm.createIndex("native_push_tokens", ["user_id"]);
};

exports.down = (pgm) => {
  pgm.dropTable("native_push_tokens");
};
