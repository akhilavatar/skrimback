/* eslint-disable camelcase */
/**
 * Creator game kinds (Jan 2027): the "Kind of game" list now matches
 * Discover's Games filters: indian, classic, social, puzzle, couples.
 *
 * Existing games move once:
 *   puzzle, word, quiz          -> puzzle
 *   couples                     -> couples (unchanged)
 *   every other kind            -> classic
 * Creators can pick another kind afterwards. New games default to classic,
 * and a check keeps the column to the five kinds.
 *
 * Down puts back the old default and drops the check. It can't tell which
 * old kind each game had, so games keep their new kind.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`UPDATE creator_games SET category = 'puzzle' WHERE category IN ('word', 'quiz')`);
  pgm.sql(`UPDATE creator_games SET category = 'classic' WHERE category NOT IN ('indian', 'classic', 'social', 'puzzle', 'couples')`);
  pgm.alterColumn("creator_games", "category", { default: "classic" });
  pgm.addConstraint("creator_games", "creator_games_category_check", { check: "category IN ('indian','classic','social','puzzle','couples')" });
};

exports.down = (pgm) => {
  pgm.dropConstraint("creator_games", "creator_games_category_check");
  pgm.alterColumn("creator_games", "category", { default: "casual" });
};
