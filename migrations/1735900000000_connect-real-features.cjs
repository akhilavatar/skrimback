/* eslint-disable camelcase */

/**
 * Feature: Connect real-features pass — mood status, conversation streaks,
 * and Game Challenge delivery. Three previously fake/local-only Connect
 * features made real in one task: (1) mood status was localStorage-only on
 * the sender's device, and the OTHER person's shown mood was randomly
 * simulated client-side — never a real value from the actual person; (2)
 * the streak/"bond" counter was localStorage plus hardcoded seed data, not
 * derived from any real activity; (3) Game Challenge had a fully local-only
 * UI with no delivery to the actual recipient at all.
 *
 * -----------------------------------------------------------------------
 * Part 1 — mood status: `users.current_mood`/`mood_updated_at`
 * -----------------------------------------------------------------------
 * Added directly to the existing `users` table (migration
 * 1734000000000_user-profiles-follows.cjs), not to the ephemeral Redis
 * presence record (src/redis/presence.ts). Checked before deciding, per
 * this task's own instruction to reuse an existing presence structure if a
 * suitable one exists: Redis presence is deliberately TTL-bound (a couple
 * of heartbeat cycles — see that file's own doc comment) and disappears
 * the moment a connection drops, which is the wrong lifetime for "how
 * someone said they're feeling today" — a mood should still be visible
 * hours later even while the person is offline, the same way their bio or
 * display name is. `orbit_presence` (Orbit dating feature) is a different,
 * unrelated table for a different, unrelated feature — conflating the two
 * would couple Connect chat mood to Orbit dating state for no reason. Both
 * columns are nullable — a user who has never set a mood has neither.
 *
 * -----------------------------------------------------------------------
 * Part 2 — conversation streaks: `conversation_streaks` +
 * `conversation_activity_log`
 * -----------------------------------------------------------------------
 * `conversation_streaks` (one row per 1:1 conversation — see
 * conversationStreakService.ts's module doc comment for why this is
 * deliberately 1:1-only, not extended to group conversations)
 * `conversation_id` is the PRIMARY KEY, a strict 1:1 extension of
 * `conversations` (migration 1734100000000), same convention this repo
 * already uses for `world_wiki_pages`/`veil_security_settings`. FK with
 * `ON DELETE CASCADE` — a streak has no meaning once its conversation is
 * gone (conversations are never actually deleted anywhere in this repo
 * today, but the FK is still correct to have).
 *
 * `conversation_activity_log` is the "small per-day-per-conversation
 * activity marker" this task's own instructions asked for — one row per
 * (conversation, user, day) that a real message was sent. PRIMARY KEY is
 * `(conversation_id, activity_date, user_id)` — deliberately NOT
 * `(conversation_id, user_id, activity_date)` (the literal column order
 * this task's own field list implies) — because the hot query this table
 * exists to serve is "how many DISTINCT users were active in this
 * conversation on this date" (`WHERE conversation_id = $1 AND
 * activity_date = $2`, `COUNT(DISTINCT user_id)`), and putting
 * `activity_date` before `user_id` in the key lets that query use the PK
 * index directly as a contiguous range scan instead of an index skip scan
 * across every date for the conversation. FK with `ON DELETE CASCADE`,
 * same reasoning as `conversation_streaks` above.
 *
 * -----------------------------------------------------------------------
 * Part 3 — Game Challenge: `game_challenges`
 * -----------------------------------------------------------------------
 * `conversation_id` (FK, `ON DELETE CASCADE`) is REQUIRED to be a real,
 * existing 1:1 conversation — same scope boundary as conversation streaks
 * above (a "recipient" is only unambiguous for a 1:1; see
 * gameChallengesService.ts's module doc comment). There is deliberately NO
 * `recipient_user_id` column, even though this task's own framing implies
 * one is needed for accept/decline enforcement and push delivery — for a
 * 1:1 conversation, "the recipient" is always exactly "the OTHER member of
 * `conversation_members` for this conversation_id, whoever that is,"
 * which this repo can already answer with the existing
 * `conversation_members` table with no denormalization needed. Keeping
 * this table to exactly this task's own literal field list (id,
 * conversation_id, challenger_user_id, game_type, challenge_message,
 * score_to_beat, status, expires_at, created_at) plus `responded_at`
 * (needed to mirror this repo's own `message_requests`/`follow_requests`/
 * `veil_invites` precedent of recording when a pending request was
 * resolved) avoids a second, redundant source of truth for who the
 * recipient is that could theoretically drift from `conversation_members`
 * itself (e.g. if a member ever left a 1:1 conversation in some future
 * change this repo doesn't have today).
 *
 * `game_type` is a real, bounded CHECK enum matching main-app's existing
 * Discover games list (snake, emoji_guess, tic_tac_toe, quiz_battle,
 * snakes_ladders) — not an open string, since this repo has a real,
 * confirmed, finite set to validate against, unlike e.g. payments'
 * deliberately-open `purchaseType`.
 *
 * `score_to_beat` is nullable and, per this task's own explicit honest
 * scoping note, TRUSTED AS GIVEN from the challenger — this repo has no
 * real multiplayer game backend or score-verification mechanism (Discover
 * games are local-only single-player, confirmed by grep before this task
 * — no scores table, no game session table, anywhere). This migration
 * does not change that; it only makes the CHALLENGE SOCIAL LAYER
 * (sending/accepting/declining/expiring) real.
 *
 * `status` transitions: pending -> accepted | declined | expired.
 * `expired` is applied LAZILY (no background sweep job) — the same
 * "compute/patch at read/write time, not via a scheduled scan" posture
 * userStatsService.ts's isAtRisk/blaze-run-days already established for
 * this repo, rather than adding a new scheduled job for a low-stakes,
 * self-cleaning state.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  // Part 1 — mood status
  pgm.addColumns("users", {
    current_mood: { type: "text" },
    mood_updated_at: { type: "timestamptz" },
  });

  // Part 2 — conversation streaks
  pgm.createTable("conversation_streaks", {
    conversation_id: {
      type: "text",
      primaryKey: true,
      notNull: true,
      references: "conversations",
      onDelete: "CASCADE",
    },
    current_streak_days: { type: "integer", notNull: true, default: 0 },
    last_activity_date: { type: "date" },
    best_streak_days: { type: "integer", notNull: true, default: 0 },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });

  pgm.createTable("conversation_activity_log", {
    conversation_id: {
      type: "text",
      notNull: true,
      references: "conversations",
      onDelete: "CASCADE",
    },
    activity_date: { type: "date", notNull: true },
    user_id: { type: "text", notNull: true },
  });
  pgm.addConstraint("conversation_activity_log", "conversation_activity_log_pkey", {
    primaryKey: ["conversation_id", "activity_date", "user_id"],
  });

  // Part 3 — Game Challenge
  pgm.createTable("game_challenges", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    conversation_id: {
      type: "text",
      notNull: true,
      references: "conversations",
      onDelete: "CASCADE",
    },
    challenger_user_id: { type: "text", notNull: true },
    game_type: { type: "text", notNull: true },
    challenge_message: { type: "text" },
    score_to_beat: { type: "integer" },
    status: { type: "text", notNull: true, default: "pending" },
    expires_at: { type: "timestamptz", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    responded_at: { type: "timestamptz" },
  });
  pgm.addConstraint("game_challenges", "game_challenges_game_type_check", {
    check: "game_type IN ('snake', 'emoji_guess', 'tic_tac_toe', 'quiz_battle', 'snakes_ladders')",
  });
  pgm.addConstraint("game_challenges", "game_challenges_status_check", {
    check: "status IN ('pending', 'accepted', 'declined', 'expired')",
  });
  pgm.createIndex("game_challenges", "conversation_id");
};

exports.down = (pgm) => {
  pgm.dropTable("game_challenges");
  pgm.dropTable("conversation_activity_log");
  pgm.dropTable("conversation_streaks");
  pgm.dropColumns("users", ["current_mood", "mood_updated_at"]);
};
