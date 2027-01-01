/* eslint-disable camelcase */
/**
 * Couples games round 1: how many people a creator game is for.
 *
 * creator_games.two_player:
 *   none        — one player (every game made before this round)
 *   same_phone  — two people take turns on one phone
 *   online      — two people, each on their own phone (round 2 relays the moves)
 *   both        — either way
 *
 * The Couples category itself is just category = 'couples' (no new column).
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.addColumns("creator_games", {
    two_player: { type: "text", notNull: true, default: "none" },
  });
  pgm.addConstraint("creator_games", "creator_games_two_player_check", { check: "two_player IN ('none','same_phone','online','both')" });
  pgm.createIndex("creator_games", ["category", "status", "published_at"]);
};

exports.down = (pgm) => {
  pgm.dropIndex("creator_games", ["category", "status", "published_at"]);
  pgm.dropConstraint("creator_games", "creator_games_two_player_check");
  pgm.dropColumns("creator_games", ["two_player"]);
};
