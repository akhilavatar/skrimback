/* eslint-disable camelcase */
/**
 * Fix round 4 (TRM-B01): logging out, and revoking a device, now really
 * end that login on the server.
 *
 * - revoked_sessions: one row per ended login. `session_key` is the
 *   Cognito access token's `origin_jti` (shared by every token refreshed
 *   from the same sign-in), or its `jti` when there is none. Rows expire
 *   after the longest a refresh token can live, then a daily job deletes
 *   them.
 * - devices.session_key: the login a device last used, so revoking a
 *   device can end that login too.
 */
exports.up = (pgm) => {
  pgm.createTable("revoked_sessions", {
    session_key: { type: "text", primaryKey: true },
    user_id: { type: "text", notNull: true },
    reason: { type: "text", notNull: true },
    revoked_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    expires_at: { type: "timestamptz", notNull: true },
  });
  pgm.createIndex("revoked_sessions", "expires_at", { name: "revoked_sessions_expires_idx" });
  pgm.addColumn("devices", { session_key: { type: "text", notNull: false } });
};

exports.down = (pgm) => {
  pgm.dropColumn("devices", "session_key");
  pgm.dropTable("revoked_sessions");
};
