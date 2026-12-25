/* eslint-disable camelcase */

/**
 * Nine more games: Bullet Train Sprint, Ghat Road Rider, Auto Wala, Gaadi
 * Park Karo, Chai Tapri Tycoon, Indus Seal Decoder, Gaganyaan Docking,
 * Chandrayaan Rover Run and Bharat 2047 City Builder. Each gets three score
 * types: a level, the daily level (written by the server after it replays the
 * run) and the weekly challenge. Progress needs no change:
 * game_level_progress.game_type is free text (bullet_l1 … city_r10).
 */
const BEFORE = ["snake", "emoji_guess", "gilli", "kancha", "lagori", "kabaddi", "ludo", "snakesladders", "tictactoe", "quiz", "wordchain", "bluff", "bubble", "mafia", "truthdare", "awaaz_voice", "awaaz_touch", "awaaz_daily", "vanara_play", "vanara_daily", "vanara_speed", "mitti_play", "mitti_daily", "mitti_weekly", "mitti_soil", "teer_play", "teer_daily", "teer_weekly", "betaal_puzzle", "betaal_daily", "betaal_weekly", "vanik_play", "vanik_daily", "vanik_weekly", "scam_play", "scam_daily", "scam_weekly", "gully_play", "gully_daily", "gully_weekly", "dharma_play", "dharma_daily", "dharma_weekly", "dharma_chakra", "sanj_play", "sanj_daily", "sanj_weekly", "unbound_play", "unbound_daily", "unbound_weekly", "plate_play", "plate_daily", "plate_weekly", "train_play", "train_daily", "train_weekly"];
const AFTER = [...BEFORE, "bullet_play", "bullet_daily", "bullet_weekly", "ride_play", "ride_daily", "ride_weekly", "auto_play", "auto_daily", "auto_weekly", "park_play", "park_daily", "park_weekly", "chai_play", "chai_daily", "chai_weekly", "indus_play", "indus_daily", "indus_weekly", "dock_play", "dock_daily", "dock_weekly", "rover_play", "rover_daily", "rover_weekly", "city_play", "city_daily", "city_weekly"];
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
