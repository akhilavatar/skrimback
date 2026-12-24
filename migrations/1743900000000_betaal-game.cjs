/* eslint-disable camelcase */

/**
 * Vikram aur Betaal (daily riddle and puzzle path):
 *  - three new score types: a puzzle path level, the daily riddle streak and
 *    the weekly riddle (the last two are written only by the server);
 *  - betaal_daily_answers: one answer per player per India day, so the daily
 *    riddle has one try and the streak can be worked out on the server;
 *  - betaal_weekly_answers: one answer per player per week for the weekly riddle.
 * Puzzle path progress needs no change: one game_level_progress row per tree
 * (betaal_t1 … betaal_t10).
 */
const BEFORE = ["snake", "emoji_guess", "gilli", "kancha", "lagori", "kabaddi", "ludo", "snakesladders", "tictactoe", "quiz", "wordchain", "bluff", "bubble", "mafia", "truthdare", "awaaz_voice", "awaaz_touch", "awaaz_daily", "vanara_play", "vanara_daily", "vanara_speed", "mitti_play", "mitti_daily", "mitti_weekly", "mitti_soil", "teer_play", "teer_daily", "teer_weekly"];
const AFTER = [...BEFORE, "betaal_puzzle", "betaal_daily", "betaal_weekly"];
const list = (xs) => xs.map((x) => `'${x}'`).join(", ");

exports.up = (pgm) => {
  for (const t of ["game_sessions", "game_scores"]) {
    pgm.dropConstraint(t, `${t}_game_type_check`);
    pgm.addConstraint(t, `${t}_game_type_check`, { check: `game_type IN (${list(AFTER)})` });
  }
  pgm.createTable("betaal_daily_answers", {
    user_id: { type: "text", notNull: true },
    day: { type: "date", notNull: true },
    riddle_no: { type: "integer", notNull: true },
    choice: { type: "smallint", notNull: true },
    correct: { type: "boolean", notNull: true },
    // a wrong answer that used the week's one free second chance, so the streak goes on
    saved: { type: "boolean", notNull: true, default: false },
    answered_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("betaal_daily_answers", "betaal_daily_answers_pkey", { primaryKey: ["user_id", "day"] });
  pgm.addConstraint("betaal_daily_answers", "betaal_daily_answers_choice_check", { check: "choice BETWEEN 0 AND 3" });
  pgm.createTable("betaal_weekly_answers", {
    user_id: { type: "text", notNull: true },
    week: { type: "date", notNull: true },
    riddle_no: { type: "integer", notNull: true },
    choice: { type: "smallint", notNull: true },
    correct: { type: "boolean", notNull: true },
    seconds: { type: "integer", notNull: true },
    answered_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("betaal_weekly_answers", "betaal_weekly_answers_pkey", { primaryKey: ["user_id", "week"] });
  pgm.addConstraint("betaal_weekly_answers", "betaal_weekly_answers_choice_check", { check: "choice BETWEEN 0 AND 3" });
};

exports.down = (pgm) => {
  pgm.dropTable("betaal_weekly_answers");
  pgm.dropTable("betaal_daily_answers");
  for (const t of ["game_scores", "game_sessions"]) {
    pgm.sql(`DELETE FROM ${t} WHERE game_type NOT IN (${list(BEFORE)})`);
    pgm.dropConstraint(t, `${t}_game_type_check`);
    pgm.addConstraint(t, `${t}_game_type_check`, { check: `game_type IN (${list(BEFORE)})` });
  }
};
