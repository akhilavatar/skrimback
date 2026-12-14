/* eslint-disable camelcase */

/**
 * Feature: real, server-authoritative multiplayer for Discover's "2 Player"
 * games (Tic Tac Toe, Snakes & Ladders, Quiz Battle). Root cause: these
 * three games had no real networking at all — confirmed in an earlier audit
 * as "SIMULATION MOCK." This is a genuinely new subsystem, deliberately
 * SEPARATE from the real solo-game score persistence built in migration
 * 1736200000000 (game_sessions/game_scores) — those two solo games (Snake,
 * Emoji Guess) are single-player with a server-verified score; these three
 * are real two-player rooms with server-validated moves, turn order, and
 * win detection. `game_challenges` (1735900000000) remains the invite/
 * accept SOCIAL layer for starting a match between two known users — see
 * multiplayer_rooms.source_challenge_id below for how the two connect.
 *
 * -----------------------------------------------------------------------
 * `multiplayer_rooms` — the one authoritative record of a real match
 * -----------------------------------------------------------------------
 * `state` (jsonb) is the FULL authoritative game state, shape varies by
 * game_type — documented per-game in src/services/multiplayer*Engine.ts,
 * not enforced by a jsonb schema here (same "jsonb payload validated at
 * the application layer" convention world_posts.content already
 * established for its own per-type-varying shape).
 *
 * `move_version` is the real optimistic-concurrency guard: every accepted
 * state change increments it by exactly one, and POST /multiplayer/rooms/
 * :roomId/move requires the caller's `moveVersion` to match the room's
 * CURRENT value before applying anything — a stale/out-of-order move is
 * rejected with a clear "refetch and retry" error rather than silently
 * corrupting state. This is the same "atomic, versioned, never
 * read-then-blind-write" discipline this repo already applies to poll-vote
 * counting (server.ts's CAST_VOTE_SCRIPT) and coin-wallet balance
 * mutations (coinsService.ts) — here expressed as a plain integer counter
 * guarded by a `SELECT ... FOR UPDATE` transaction (multiplayerGamesService.ts's
 * submitMove) rather than a Lua script, since this is a single-row
 * Postgres update, not a multi-key Redis operation.
 *
 * `turn_user_id` is meaningful only for the two TURN-BASED games
 * (tic_tac_toe, snakes_ladders) — always NULL for quiz_battle, which is a
 * simultaneous-rounds format with no single "whose turn" concept (both
 * players may answer the current question independently within its time
 * window). See quizBattleEngine.ts's module doc comment for the full
 * design, including how a round's time limit is enforced lazily (no
 * background sweep job — checked and, if due, resolved at the moment
 * either GET .../rooms/:roomId or POST .../move next touches the room,
 * matching this repo's existing lazy-expiry precedent for
 * game_challenges' own pending-request expiry).
 *
 * `source_challenge_id` is a REAL foreign key to `game_challenges(id)` —
 * unlike the no-FK convention for user-keyed columns (no local `users`
 * table guarantee), `game_challenges` IS a table this repo owns, so a real
 * FK is both possible and correct (same reasoning coin_transactions.
 * related_payment_id's FK to payment_orders already established). `ON
 * DELETE SET NULL` — nothing in this repo ever deletes a game_challenges
 * row, but a room's own history should not be destroyed if that ever
 * changes. A PARTIAL UNIQUE index (WHERE source_challenge_id IS NOT NULL)
 * makes "convert this challenge to a room" idempotent at the database
 * level — POST /multiplayer/from-challenge/:challengeId can safely be
 * retried without ever producing two rooms for the same challenge (caught
 * as a unique-violation, same convention as isOneHostPerRoomViolation/
 * groupChatService.ts's isUniqueViolation).
 *
 * `status`'s 'waiting' value is part of the real state machine this
 * table's CHECK constraint allows, but is NOT reached by any code path in
 * this initial pass — both real entry points (queue-matching,
 * from-challenge conversion) only ever create a room once TWO players are
 * already known and seated, so a room is always born 'active'. Kept in
 * the enum for a future matchmaking mode that might seat one player before
 * a second is found, rather than a schema change later — documented
 * honestly here rather than silently building unreachable code to "use"
 * it.
 *
 * No FK on `winner_user_id` — same no-local-`users`-table-guarantee
 * convention as every other user-keyed column in this repo. NULL winner
 * with status='completed' means a draw.
 *
 * -----------------------------------------------------------------------
 * `multiplayer_room_players` — the two real seats
 * -----------------------------------------------------------------------
 * Composite PK (room_id, user_id) — a real FK to multiplayer_rooms with
 * ON DELETE CASCADE (this repo already uses this exact pattern for
 * conversation_members -> conversations). A UNIQUE (room_id, seat)
 * constraint is the real guarantee that seats 0/1 are never double-booked
 * within one room. `forfeit` defaults false; `left_at` is set alongside it
 * on a real forfeit (src/services/multiplayerGamesService.ts's
 * forfeitRoom) — this table has no other "leave without forfeiting"
 * concept in this pass (a real match always ends in a win/draw/forfeit,
 * never a silent abandonment with no record).
 *
 * -----------------------------------------------------------------------
 * `multiplayer_matchmaking_queue` — the real matchmaking queue
 * -----------------------------------------------------------------------
 * Composite PK (user_id, game_type) — a user can be queued for more than
 * one game_type at once (e.g. Tic Tac Toe AND Snakes & Ladders
 * simultaneously), but only once per game_type, matching how a real
 * matchmaking button in each game's own screen would behave independently.
 * No FK on `user_id` (same convention as every other user-keyed column).
 * The `(game_type, queued_at)` index is the real match-search's hot path
 * (multiplayerGamesService.ts's attemptMatch: "the longest-waiting other
 * queued user for this game_type", `ORDER BY queued_at ASC LIMIT 1 FOR
 * UPDATE SKIP LOCKED` — see that function's own doc comment for the full
 * race-safety design under concurrent match attempts).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("multiplayer_rooms", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    game_type: { type: "text", notNull: true },
    status: { type: "text", notNull: true, default: "active" },
    state: { type: "jsonb", notNull: true, default: pgm.func("'{}'::jsonb") },
    turn_user_id: { type: "text" },
    move_version: { type: "integer", notNull: true, default: 0 },
    last_move_at: { type: "timestamptz" },
    winner_user_id: { type: "text" },
    source_challenge_id: {
      type: "uuid",
      references: "game_challenges(id)",
      onDelete: "SET NULL",
    },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    ended_at: { type: "timestamptz" },
  });
  pgm.addConstraint("multiplayer_rooms", "multiplayer_rooms_game_type_check", {
    check: "game_type IN ('tic_tac_toe', 'snakes_ladders', 'quiz_battle')",
  });
  pgm.addConstraint("multiplayer_rooms", "multiplayer_rooms_status_check", {
    check: "status IN ('waiting', 'active', 'completed', 'abandoned')",
  });
  pgm.createIndex("multiplayer_rooms", "source_challenge_id", {
    unique: true,
    where: "source_challenge_id IS NOT NULL",
    name: "multiplayer_rooms_source_challenge_id_unique_idx",
  });

  pgm.createTable("multiplayer_room_players", {
    room_id: {
      type: "uuid",
      notNull: true,
      references: "multiplayer_rooms(id)",
      onDelete: "CASCADE",
    },
    user_id: { type: "text", notNull: true },
    seat: { type: "smallint", notNull: true },
    joined_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    left_at: { type: "timestamptz" },
    forfeit: { type: "boolean", notNull: true, default: false },
  });
  pgm.addConstraint("multiplayer_room_players", "multiplayer_room_players_pkey", {
    primaryKey: ["room_id", "user_id"],
  });
  pgm.addConstraint("multiplayer_room_players", "multiplayer_room_players_seat_check", {
    check: "seat IN (0, 1)",
  });
  pgm.addConstraint("multiplayer_room_players", "multiplayer_room_players_room_seat_unique", {
    unique: ["room_id", "seat"],
  });
  pgm.createIndex("multiplayer_room_players", "user_id");

  pgm.createTable("multiplayer_matchmaking_queue", {
    user_id: { type: "text", notNull: true },
    game_type: { type: "text", notNull: true },
    queued_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("multiplayer_matchmaking_queue", "multiplayer_matchmaking_queue_pkey", {
    primaryKey: ["user_id", "game_type"],
  });
  pgm.addConstraint("multiplayer_matchmaking_queue", "multiplayer_matchmaking_queue_game_type_check", {
    check: "game_type IN ('tic_tac_toe', 'snakes_ladders', 'quiz_battle')",
  });
  pgm.createIndex("multiplayer_matchmaking_queue", ["game_type", "queued_at"]);
};

exports.down = (pgm) => {
  pgm.dropTable("multiplayer_matchmaking_queue");
  pgm.dropTable("multiplayer_room_players");
  pgm.dropTable("multiplayer_rooms");
};
