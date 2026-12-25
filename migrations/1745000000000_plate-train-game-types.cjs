/* eslint-disable camelcase */

/**
 * Shaadi Plate Stack and Local Train Rush: six new score types so game
 * sessions and scores can use them — a plate, the daily plate and the weekly
 * challenge; a station, the daily rush and the weekly challenge. Progress
 * needs no change: game_level_progress.game_type is free text (plate_w1 …
 * plate_w10, train_l1 … train_l10).
 */
const BEFORE = ["snake", "emoji_guess", "gilli", "kancha", "lagori", "kabaddi", "ludo", "snakesladders", "tictactoe", "quiz", "wordchain", "bluff", "bubble", "mafia", "truthdare", "awaaz_voice", "awaaz_touch", "awaaz_daily", "vanara_play", "vanara_daily", "vanara_speed", "mitti_play", "mitti_daily", "mitti_weekly", "mitti_soil", "teer_play", "teer_daily", "teer_weekly", "betaal_puzzle", "betaal_daily", "betaal_weekly", "vanik_play", "vanik_daily", "vanik_weekly", "scam_play", "scam_daily", "scam_weekly", "gully_play", "gully_daily", "gully_weekly", "dharma_play", "dharma_daily", "dharma_weekly", "dharma_chakra", "sanj_play", "sanj_daily", "sanj_weekly", "unbound_play", "unbound_daily", "unbound_weekly"];
const AFTER = [...BEFORE, "plate_play", "plate_daily", "plate_weekly", "train_play", "train_daily", "train_weekly"];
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
