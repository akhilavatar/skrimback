/* eslint-disable camelcase */

/**
 * Awaaz Uchhal "Lambi Daud": an endless run (one course for everyone each day,
 * as long as you last). It gets its own score type, awaaz_endless, so its
 * board stays apart from the level boards. No new table: the run has no level
 * progress.
 */
const BEFORE = ["snake", "emoji_guess", "gilli", "kancha", "lagori", "kabaddi", "ludo", "snakesladders", "tictactoe", "quiz", "wordchain", "bluff", "bubble", "mafia", "truthdare", "awaaz_voice", "awaaz_touch", "awaaz_daily", "vanara_play", "vanara_daily", "vanara_speed", "mitti_play", "mitti_daily", "mitti_weekly", "mitti_soil", "teer_play", "teer_daily", "teer_weekly", "betaal_puzzle", "betaal_daily", "betaal_weekly", "vanik_play", "vanik_daily", "vanik_weekly", "scam_play", "scam_daily", "scam_weekly", "gully_play", "gully_daily", "gully_weekly", "dharma_play", "dharma_daily", "dharma_weekly", "dharma_chakra", "sanj_play", "sanj_daily", "sanj_weekly", "unbound_play", "unbound_daily", "unbound_weekly", "plate_play", "plate_daily", "plate_weekly", "train_play", "train_daily", "train_weekly", "bullet_play", "bullet_daily", "bullet_weekly", "ride_play", "ride_daily", "ride_weekly", "auto_play", "auto_daily", "auto_weekly", "park_play", "park_daily", "park_weekly", "chai_play", "chai_daily", "chai_weekly", "indus_play", "indus_daily", "indus_weekly", "dock_play", "dock_daily", "dock_weekly", "rover_play", "rover_daily", "rover_weekly", "city_play", "city_daily", "city_weekly"];
const AFTER = [...BEFORE, "awaaz_endless"];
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
