/* eslint-disable camelcase */
// Skrim Rail round 10: "share my journey" links.
// A share names a train run (and the sharer's boarding and destination
// stations) and nothing else: whoever opens it sees where the TRAIN is, never
// the sharer's own phone location. The token is the only key; the link stops
// working once the run is over (expires_at) or the sharer turns it off
// (revoked_at).
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("rail_shares", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    token: { type: "text", notNull: true, unique: true },
    user_id: { type: "text", notNull: true },
    train_number: { type: "text", notNull: true, references: "rail_trains", onDelete: "CASCADE" },
    run_date: { type: "date", notNull: true },
    from_code: { type: "text" },
    to_code: { type: "text" },
    views: { type: "integer", notNull: true, default: 0 },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    expires_at: { type: "timestamptz", notNull: true },
    revoked_at: { type: "timestamptz" },
  });
  pgm.createIndex("rail_shares", ["user_id", "created_at"]);
  pgm.createIndex("rail_shares", ["expires_at"]);
};

exports.down = (pgm) => {
  pgm.dropTable("rail_shares");
};
