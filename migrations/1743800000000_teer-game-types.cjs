/* eslint-disable camelcase */

/**
 * Swayamvar Teer (the archery game): three new score types so game sessions
 * and scores can use them — a level, the daily shot, and the weekly arena
 * challenge. Level progress needs no change: game_level_progress.game_type is
 * free text (one row per arena, teer_a1 … teer_a10).
 */
const BEFORE = ["snake", "emoji_guess", "gilli", "kancha", "lagori", "kabaddi", "ludo", "snakesladders", "tictactoe", "quiz", "wordchain", "bluff", "bubble", "mafia", "truthdare", "awaaz_voice", "awaaz_touch", "awaaz_daily", "vanara_play", "vanara_daily", "vanara_speed", "mitti_play", "mitti_daily", "mitti_weekly", "mitti_soil"];
const AFTER = [...BEFORE, "teer_play", "teer_daily", "teer_weekly"];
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
