/* eslint-disable camelcase */
// Skrim Rail round 2: one route line per train.
// points: [[lon, lat], ...] along the tracks (OpenStreetMap) or straight
// between stations where tracks are missing (kind says which).
// stop_km: km along the line for each stop, in stop order (null = no place).
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("rail_routes", {
    train_number: { type: "text", primaryKey: true, references: "rail_trains", onDelete: "CASCADE" },
    points: { type: "jsonb", notNull: true },
    stop_km: { type: "jsonb", notNull: true },
    length_km: { type: "double precision", notNull: true },
    kind: { type: "text", notNull: true },
    source_id: { type: "text", references: "rail_data_sources", onDelete: "SET NULL" },
    built_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("rail_routes", "rail_routes_kind_check", "CHECK (kind IN ('tracks','mixed','straight'))");
};

exports.down = (pgm) => {
  pgm.dropTable("rail_routes");
};
