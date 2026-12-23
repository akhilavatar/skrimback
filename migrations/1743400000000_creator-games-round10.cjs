/* eslint-disable camelcase */
/**
 * Creator round 10: game covers. A creator puts cover.png or cover.jpg at
 * the top of their zip; it becomes the game's picture in Discover once that
 * version is live. cover_file is its path inside the version (null = none).
 * The old creator_games.cover_url (a web link) is no longer shown, because a
 * picture from another site isn't covered by the automatic check.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.addColumns("creator_game_versions", { cover_file: { type: "text" } });
};

exports.down = (pgm) => {
  pgm.dropColumns("creator_game_versions", ["cover_file"]);
};
