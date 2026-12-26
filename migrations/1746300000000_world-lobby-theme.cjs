/* eslint-disable camelcase */
// 3D round W3: the look of a World's 3D lobby, picked by its owner or admins.
// Null = the default plaza.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.addColumns("worlds", { lobby_theme: { type: "text" } });
  pgm.addConstraint("worlds", "worlds_lobby_theme_check", "CHECK (lobby_theme IS NULL OR lobby_theme IN ('plaza','garden','night'))");
};

exports.down = (pgm) => {
  pgm.dropConstraint("worlds", "worlds_lobby_theme_check");
  pgm.dropColumns("worlds", ["lobby_theme"]);
};
