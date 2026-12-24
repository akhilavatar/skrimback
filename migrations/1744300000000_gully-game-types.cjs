/* eslint-disable camelcase */

/**
 * Gully Cricket Super Over (one-tap batting): three new score types so game
 * sessions and scores can use them — an over, the daily super over, and the weekly
 * group challenge. Level progress needs no change: game_level_progress.game_type
 * is free text (one row per gully, gully_g1 … gully_g10).
 */
const BEFORE = ["snake", "emoji_guess", "gilli", "kancha", "lagori", "kabaddi", "ludo", "snakesladders", "tictactoe", "quiz", "wordchain", "bluff", "bubble", "mafia", "truthdare", "awaaz_voice", "awaaz_touch", "awaaz_daily", "vanara_play", "vanara_daily", "vanara_speed", "mitti_play", "mitti_daily", "mitti_weekly", "mitti_soil", "teer_play", "teer_daily", "teer_weekly", "betaal_puzzle", "betaal_daily", "betaal_weekly", "vanik_play", "vanik_daily", "vanik_weekly", "scam_play", "scam_daily", "scam_weekly"];
const AFTER = [...BEFORE, "gully_play", "gully_daily", "gully_weekly"];
const list = (xs) => xs.map((x) => `'${x}'`).join(", ");

exports.up = (pgm) => {
  for (const t of ["game_sessions", "game_scores"]) {
    pgm.dropConstraint(t, `${t}_game_type_check`);
    pgm.addConstraint(t, `${t}_game_type_check`, { check: `game_type IN (${list(AFTER)})` });
  }
};

exports.down = (pgm) => {
  for (const t of ["game_scores", "game_sessions"]) {
    pgm.sql(`DELETE FROM ${t} WHERE game_type NOT IN (${list(BEFORE)})`);
    pgm.dropConstraint(t, `${t}_game_type_check`);
    pgm.addConstraint(t, `${t}_game_type_check`, { check: `game_type IN (${list(BEFORE)})` });
  }
};
