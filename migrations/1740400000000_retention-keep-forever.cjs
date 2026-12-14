/* eslint-disable camelcase */
/**
 * Fix round 1 (SET-B19): data retention now has a "keep forever" choice,
 * stored as retention_days = 0, and it is the default. The daily sweep
 * only deletes in categories where the owner picked a real time limit.
 */
exports.up = (pgm) => {
  pgm.dropConstraint("data_retention_settings", "data_retention_settings_retention_days_check");
  pgm.addConstraint("data_retention_settings", "data_retention_settings_retention_days_check", {
    check: "retention_days IN (0, 1, 7, 14, 28, 56, 84, 182, 365)",
  });
};

exports.down = (pgm) => {
  pgm.sql("DELETE FROM data_retention_settings WHERE retention_days = 0");
  pgm.dropConstraint("data_retention_settings", "data_retention_settings_retention_days_check");
  pgm.addConstraint("data_retention_settings", "data_retention_settings_retention_days_check", {
    check: "retention_days IN (1, 7, 14, 28, 56, 84, 182, 365)",
  });
};
