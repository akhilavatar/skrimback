/**
 * Connect & Veil round 6 — photos in Veil. The photo file itself is
 * encrypted on the phone before upload (the key only travels inside the
 * E2E message). This table only remembers which uploaded files are Veil
 * photos and when each must be deleted from storage: when its disappear
 * timer ends, and never later than VEIL_PHOTO_MAX_DAYS (default 7).
 */
exports.up = (pgm) => {
  pgm.createTable("veil_photos", {
    s3_key: { type: "text", primaryKey: true },
    owner_user_id: { type: "text", notNull: true },
    delete_after: { type: "timestamptz", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("veil_photos", ["delete_after"]);
  pgm.createIndex("veil_photos", ["owner_user_id"]);
};

exports.down = (pgm) => {
  pgm.dropTable("veil_photos");
};
