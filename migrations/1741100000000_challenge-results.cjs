/*
 * Game challenge results, shared with both players (fix round 10, CON-B38).
 * completed_at is set once, when the result is recorded; the scores and
 * forfeited_by are filled from the server's own records where it has them.
 */
exports.up = (pgm) => {
  pgm.addColumns("game_challenges", {
    completed_at: { type: "timestamptz" },
    challenger_score: { type: "integer" },
    opponent_score: { type: "integer" },
    forfeited_by: { type: "text" },
  });
};
exports.down = (pgm) => {
  pgm.dropColumns("game_challenges", ["completed_at", "challenger_score", "opponent_score", "forfeited_by"]);
};
