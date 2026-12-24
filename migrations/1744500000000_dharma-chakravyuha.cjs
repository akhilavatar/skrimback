/* eslint-disable camelcase */

/**
 * Dharmakshetra round 8, Chakravyuha (daily formation, checked on the server):
 *  - a new score type, dharma_chakra, written only by the server when it has
 *    replayed a player's moves and seen them reach the middle;
 *  - dharma_chakra_daily: each player's fewest moves for each India day.
 */
const BEFORE = ["snake", "emoji_guess", "gilli", "kancha", "lagori", "kabaddi", "ludo", "snakesladders", "tictactoe", "quiz", "wordchain", "bluff", "bubble", "mafia", "truthdare", "awaaz_voice", "awaaz_touch", "awaaz_daily", "vanara_play", "vanara_daily", "vanara_speed", "mitti_play", "mitti_daily", "mitti_weekly", "mitti_soil", "teer_play", "teer_daily", "teer_weekly", "betaal_puzzle", "betaal_daily", "betaal_weekly", "vanik_play", "vanik_daily", "vanik_weekly", "scam_play", "scam_daily", "scam_weekly", "gully_play", "gully_daily", "gully_weekly", "dharma_play", "dharma_daily", "dharma_weekly"];
const AFTER = [...BEFORE, "dharma_chakra"];
const list = (xs) => xs.map((x) => `'${x}'`).join(", ");

exports.up = (pgm) => {
  for (const t of ["game_sessions", "game_scores"]) {
    pgm.dropConstraint(t, `${t}_game_type_check`);
    pgm.addConstraint(t, `${t}_game_type_check`, { check: `game_type IN (${list(AFTER)})` });
  }
  pgm.createTable("dharma_chakra_daily", {
    user_id: { type: "text", notNull: true },
    day: { type: "date", notNull: true },
    // fewest moves so far today, and the moves themselves (one letter a move)
    moves: { type: "smallint", notNull: true },
    path: { type: "text", notNull: true },
    tries: { type: "integer", notNull: true, default: 1 },
    first_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    best_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("dharma_chakra_daily", "dharma_chakra_daily_pkey", { primaryKey: ["user_id", "day"] });
  pgm.addConstraint("dharma_chakra_daily", "dharma_chakra_daily_moves_check", { check: "moves BETWEEN 1 AND 200" });
  pgm.createIndex("dharma_chakra_daily", ["day", "moves"]);
};

exports.down = (pgm) => {
  pgm.dropTable("dharma_chakra_daily");
  for (const t of ["game_scores", "game_sessions"]) {
    pgm.sql(`DELETE FROM ${t} WHERE game_type NOT IN (${list(BEFORE)})`);
    pgm.dropConstraint(t, `${t}_game_type_check`);
    pgm.addConstraint(t, `${t}_game_type_check`, { check: `game_type IN (${list(BEFORE)})` });
  }
};
