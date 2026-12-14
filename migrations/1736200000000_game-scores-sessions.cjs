/* eslint-disable camelcase */

/**
 * Feature: real score persistence + minimal server-side validation for
 * Discover's solo games (Snake, Emoji Guess). Root cause: both games run
 * entirely client-side today — a score is whatever the client claims it
 * is, including in Phase 15's Game Challenges, where `score_to_beat` is
 * "trusted as given from the challenger" by that migration's own explicit
 * design note (1735900000000_connect-real-features.cjs). This migration
 * is what gives this repo a real, persisted score record to check that
 * trust against for the first time.
 *
 * Deliberately scoped to exactly the two game types this task named
 * ('snake', 'emoji_guess') — NOT the full 5-value `game_challenges.
 * game_type` enum (which also includes tic_tac_toe/quiz_battle/
 * snakes_ladders, real multiplayer-shaped games this task did not ask to
 * build score persistence for). See gamesSchemas.ts's own doc comment for
 * how a Game Challenge for one of those OTHER three game types still
 * behaves once this migration lands (score_to_beat stays trusted-as-given
 * for them, unchanged from Phase 15 — there is no real backing data to
 * check it against).
 *
 * -----------------------------------------------------------------------
 * `game_sessions` — issued at POST /games/:gameType/start, consumed at
 * POST /games/:gameType/submit-score
 * -----------------------------------------------------------------------
 * A session is the anti-replay mechanism: a client must hold a real,
 * unexpired, not-yet-consumed session token before a score submission is
 * accepted at all, and that token can back exactly one submission ever
 * (`consumed` flips true the moment it's used — see gamesService.ts's
 * `submitScore`, which does this as a single guarded
 * `UPDATE ... WHERE consumed = false` rather than a read-then-write, same
 * "atomic, not read-then-write" discipline this repo already applies to
 * coin-wallet balance mutations and poll-vote counting).
 *
 * `expires_at` is a SHORT window (10 minutes by default — see
 * gamesService.ts's `GAME_SESSION_TTL_SECONDS`) — generous enough for a
 * real play session of either game, tight enough that a client can't
 * stockpile a large pool of unused, still-valid tokens to submit a batch
 * of fabricated scores later. `session_token` is a real, high-entropy
 * random value (`node:crypto`'s `randomBytes(32).toString("base64url")`,
 * the same generation convention as `qrPairing.ts`'s `pairingToken`) —
 * server-generated, never client-supplied, so a client can't simply
 * invent one and skip the "did you actually start a session" check.
 *
 * No FK on `user_id` — same no-local-`users`-table-guarantee convention
 * as every other user-keyed column in this repo.
 *
 * -----------------------------------------------------------------------
 * `game_scores` — the real, persisted score log
 * -----------------------------------------------------------------------
 * `session_token` is UNIQUE here too — deliberate defense-in-depth on top
 * of `game_sessions.consumed`, not a redundant duplicate check: even if
 * some future code path ever raced the "mark consumed" step, a second
 * INSERT for the same session_token would still be rejected outright by
 * this table's own unique constraint, so a session can never back more
 * than one score row, period. No FK to `game_sessions` — this row is a
 * permanent leaderboard/history record that should outlive its
 * originating session row's own relevance; nothing in this repo deletes
 * `game_sessions` rows today, but keeping the two tables independent
 * avoids coupling the leaderboard's own retention to session bookkeeping.
 *
 * Index on `(game_type, score DESC)` is the leaderboard query's own hot
 * path (`GET /games/:gameType/leaderboard`, ORDER BY score DESC). A
 * separate `(user_id, game_type)` index backs `GET /games/:gameType/
 * my-best`'s `MAX(score) WHERE user_id = $1 AND game_type = $2` lookup.
 *
 * -----------------------------------------------------------------------
 * `game_challenges.winner_user_id` — first real challenge-outcome
 * verification
 * -----------------------------------------------------------------------
 * Nullable, no FK (same convention as every other user-keyed column on
 * this table). Set by gamesService.ts's `submitScore` the moment a
 * genuine, real score submission for the SAME game type beats an
 * `accepted` challenge's `score_to_beat` in that challenge's own
 * conversation — the first piece of this repo's Game Challenge feature
 * that is actually verified against real gameplay data, rather than
 * trusted client-side self-reporting of "I won."
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("game_sessions", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    user_id: { type: "text", notNull: true },
    game_type: { type: "text", notNull: true },
    session_token: { type: "text", notNull: true, unique: true },
    started_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    expires_at: { type: "timestamptz", notNull: true },
    consumed: { type: "boolean", notNull: true, default: false },
  });
  pgm.addConstraint("game_sessions", "game_sessions_game_type_check", {
    check: "game_type IN ('snake', 'emoji_guess')",
  });
  pgm.createIndex("game_sessions", "user_id");

  pgm.createTable("game_scores", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    user_id: { type: "text", notNull: true },
    game_type: { type: "text", notNull: true },
    score: { type: "integer", notNull: true },
    session_token: { type: "text", notNull: true, unique: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("game_scores", "game_scores_game_type_check", {
    check: "game_type IN ('snake', 'emoji_guess')",
  });
  pgm.addConstraint("game_scores", "game_scores_score_check", {
    check: "score >= 0",
  });
  pgm.createIndex("game_scores", ["game_type", { name: "score", sort: "DESC" }]);
  pgm.createIndex("game_scores", ["user_id", "game_type"]);

  pgm.addColumns("game_challenges", {
    winner_user_id: { type: "text" },
  });
};

exports.down = (pgm) => {
  pgm.dropColumns("game_challenges", ["winner_user_id"]);
  pgm.dropTable("game_scores");
  pgm.dropTable("game_sessions");
};
