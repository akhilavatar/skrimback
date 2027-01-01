/* eslint-disable camelcase */
/**
 * Couples games round 2: play with your partner online.
 *
 * couples_sessions — one game between two people who share a 1:1 chat.
 *   game_ref: a creator game's id (Couples category, online or both), or
 *             "skrim:<id>" for a Couples game made by Skrim (knowme, drawguess).
 *   status:   invited  — waiting for the partner (expires_at)
 *             playing  — both are in
 *             ended    — someone left or the game finished
 *             declined — the partner said no
 *   host is seat 0, guest is seat 1.
 * couples_session_moves — the moves the server passes between the two phones,
 *   in order (seq). Stored as json (not jsonb) so a move comes back exactly as
 *   the game sent it. Deleted when the session ends.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("couples_sessions", {
    session_id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    game_ref: { type: "text", notNull: true },
    conversation_id: { type: "text", notNull: true },
    host_user_id: { type: "text", notNull: true },
    guest_user_id: { type: "text", notNull: true },
    status: { type: "text", notNull: true, default: "invited" },
    move_count: { type: "integer", notNull: true, default: 0 },
    expires_at: { type: "timestamptz", notNull: true },
    ended_at: { type: "timestamptz" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("couples_sessions", "couples_sessions_status_check", { check: "status IN ('invited','playing','ended','declined')" });
  pgm.createIndex("couples_sessions", ["guest_user_id", "status"]);
  pgm.createIndex("couples_sessions", ["host_user_id", "status"]);

  pgm.createTable("couples_session_moves", {
    session_id: { type: "uuid", notNull: true, references: "couples_sessions", onDelete: "CASCADE" },
    seq: { type: "integer", notNull: true },
    from_user_id: { type: "text", notNull: true },
    move: { type: "json", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("couples_session_moves", "couples_session_moves_pkey", { primaryKey: ["session_id", "seq"] });
};

exports.down = (pgm) => {
  pgm.dropTable("couples_session_moves");
  pgm.dropTable("couples_sessions");
};
