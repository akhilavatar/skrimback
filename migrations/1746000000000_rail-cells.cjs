/* eslint-disable camelcase */
// Skrim Rail round 14: phone towers (cells) and where they are, from
// OpenCellID (CC BY-SA 4.0; credited on the About data page through
// rail_data_sources). Android phones in the app can send the tower they're on
// when GPS isn't available; the server turns it into a rough place (label
// "cell_based"). Only Indian towers are imported (MCC 404 and 405).
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("rail_cells", {
    radio: { type: "text", notNull: true },
    mcc: { type: "integer", notNull: true },
    mnc: { type: "integer", notNull: true },
    lac: { type: "integer", notNull: true },
    cid: { type: "bigint", notNull: true },
    lat: { type: "double precision", notNull: true },
    lon: { type: "double precision", notNull: true },
    range_m: { type: "integer", notNull: true },
    samples: { type: "integer", notNull: true, default: 0 },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("rail_cells", "rail_cells_pk", { primaryKey: ["mcc", "mnc", "lac", "cid", "radio"] });
};

exports.down = (pgm) => {
  pgm.dropTable("rail_cells");
};
