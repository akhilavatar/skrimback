/* eslint-disable camelcase */

/**
 * Engagement stats backend — Pulse Score, Blaze Run streak, badges, Daily
 * Missions. Root cause: all of this was 100% fake, computed and stored in
 * main-app's src/lib/mock/achievementEngine.ts localStorage, unrelated to
 * any real user activity (a `Math.random() > 0.6` progress simulator for
 * challenges, a 10s-interval fake tick for missions/badges). This migration
 * is the real, server-persisted store src/services/userStatsService.ts and
 * src/userStatsRegistry.ts read/write, tied to genuine actions that already
 * happen via existing real endpoints (content create, reaction received,
 * comment created).
 *
 * `user_stats` — one row per user, lazily created on first
 * awardPulseScore/recordDailyActivity call (no row yet == an implicit
 * all-zeros/never-active state, same "absence is a valid empty state"
 * posture as coin_balances/GET /skrimchat-coins/balance). `user_id` has no
 * FK — same no-local-users-table-guarantee convention as every other
 * user-keyed column in this repo.
 *
 * `blaze_run_last_active_date` is a plain `date` (no time-of-day/timezone
 * component) — every read/write of this column goes through explicit
 * `TO_CHAR(..., 'YYYY-MM-DD')`/UTC-string parameters in userStatsService.ts,
 * never relying on `pg`'s default DATE->JS-Date parsing (which constructs
 * the Date in the Node process's LOCAL timezone) — the exact class of bug
 * worldPostsService.ts's combineEventDateTime hit once already (see that
 * file's doc comment) and calendarService.ts's startOfUtcDay/
 * safeUtcDateForYear were built specifically to avoid. `blaze_run_days`
 * only increments when a NEW day's activity is recorded (see
 * recordDailyActivity's atomic UPSERT — CASE'd off whether the stored last-
 * active date is yesterday/today/older), never a raw counter a client could
 * inflate.
 *
 * `vibe_rating_sum`/`vibe_rating_count` are persisted per this task's own
 * requested schema, but — confirmed by reading main-app's source before
 * this task (App.tsx, IdentityScreen.tsx, OtherUserProfileScreen.tsx,
 * mockBadges.ts) — there is NO "rate a user" action anywhere in this app;
 * Vibe Rating is a static, never-rated, seeded number (`skrimchat_vibe_
 * rating`, default 9.1) with zero real interaction backing it. This phase
 * does NOT invent an unrequested rating mechanism to populate these columns
 * (same "omit rather than fabricate" posture Phase 0b/17b already document
 * for a field with no real backing) — they stay at their default 0 until a
 * future phase adds a real "rate a creator" trigger. The 'loved' badge
 * threshold below is wired against them anyway (so it activates
 * automatically once a real trigger exists) but will never fire in this
 * phase's actual scope.
 *
 * `profile_views` is likewise persisted per the requested schema but has no
 * real increment trigger wired in THIS task — the task's own "wire real
 * triggers" section named exactly three hooks (content create, reaction
 * received, comment created), none of which is "someone viewed my profile."
 * Left at its default 0 rather than guessed at.
 *
 * `daily_mission_progress` — one row per (user, calendar day, mission),
 * PK'd on all three so "today's missions" is a natural, race-safe
 * `ON CONFLICT DO NOTHING` bulk-seed (see userStatsService.ts's
 * getTodayMissions) and progress bumps are a single atomic UPSERT (see
 * awardPulseScore) — never a read-then-write, matching this repo's
 * existing poll-vote-race-condition-fix discipline (server.ts's
 * CAST_VOTE_SCRIPT) and Coin Wallet's atomic creditCoins/debitCoins.
 * `mission_date` is likewise a plain `date`, read/written the same
 * UTC-string-only way as `blaze_run_last_active_date` above. `completed`
 * and `claimed` are deliberately separate booleans (completing a mission
 * and claiming its coin reward are separate steps) — matching this repo's
 * existing "collab accepted" vs. "reward paid" precedent
 * (sparksService.ts's respondToCollab) and Phase 17b's earnings-vs-payout
 * separation.
 *
 * `user_badges` — one row per (user, badge) ever unlocked, PK'd on both so
 * a badge can only unlock once (`ON CONFLICT DO NOTHING`, same convention
 * `content_reactions`/`saved_items` already use for their own
 * "this combination happens at most once" invariant). `badge_key` is
 * DELIBERATELY a small, fixed 5-value set (not the full ~20-badge roster
 * main-app's mockBadges.ts defines) — this phase's own explicit "keep the
 * badge rule set intentionally small" instruction — chosen as the subset
 * with the clearest, most directly-measurable real-data mapping:
 * `flame_creator`/`blaze_creator` (real pulse_score thresholds, 2,000/5,000
 * — matched from mockBadges.ts's own real thresholds, not invented),
 * `week_warrior` (real blaze_run_days >= 7, same source), `10k_squad`
 * (a REAL follower count via the existing `follows` table — migration
 * 1734000000000 — not the fake per-account hash mockBadges.ts's
 * generateMockStatsForBadge used to compute it), and `loved` (average vibe
 * rating >= 9.0 — see the vibe_rating_sum/count note above for why this one
 * is wired but currently unreachable).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("user_stats", {
    user_id: { type: "text", primaryKey: true },
    pulse_score: { type: "bigint", notNull: true, default: 0 },
    blaze_run_days: { type: "integer", notNull: true, default: 0 },
    blaze_run_last_active_date: { type: "date" },
    profile_views: { type: "bigint", notNull: true, default: 0 },
    vibe_rating_sum: { type: "bigint", notNull: true, default: 0 },
    vibe_rating_count: { type: "bigint", notNull: true, default: 0 },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("user_stats", "user_stats_pulse_score_nonnegative_check", {
    check: "pulse_score >= 0",
  });
  pgm.addConstraint("user_stats", "user_stats_blaze_run_days_nonnegative_check", {
    check: "blaze_run_days >= 0",
  });

  pgm.createTable("daily_mission_progress", {
    user_id: { type: "text", notNull: true },
    mission_date: { type: "date", notNull: true },
    mission_key: { type: "text", notNull: true },
    progress: { type: "integer", notNull: true, default: 0 },
    target: { type: "integer", notNull: true },
    completed: { type: "boolean", notNull: true, default: false },
    claimed: { type: "boolean", notNull: true, default: false },
  });
  pgm.addConstraint("daily_mission_progress", "daily_mission_progress_pkey", {
    primaryKey: ["user_id", "mission_date", "mission_key"],
  });
  pgm.addConstraint("daily_mission_progress", "daily_mission_progress_mission_key_check", {
    check: "mission_key IN ('post_content', 'get_10_reactions', 'comment_5_times', 'share_a_vibe')",
  });
  pgm.addConstraint("daily_mission_progress", "daily_mission_progress_progress_nonnegative_check", {
    check: "progress >= 0",
  });

  pgm.createTable("user_badges", {
    user_id: { type: "text", notNull: true },
    badge_key: { type: "text", notNull: true },
    unlocked_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("user_badges", "user_badges_pkey", {
    primaryKey: ["user_id", "badge_key"],
  });
  pgm.addConstraint("user_badges", "user_badges_badge_key_check", {
    check: "badge_key IN ('week_warrior', 'loved', '10k_squad', 'flame_creator', 'blaze_creator')",
  });

  // Powers checkAndUnlockBadges' + GET /user-stats/me's own reads (both
  // filter/order by user_id only — no other index needed at this scale).
  pgm.createIndex("user_badges", "user_id");
};

exports.down = (pgm) => {
  pgm.dropTable("user_badges");
  pgm.dropTable("daily_mission_progress");
  pgm.dropTable("user_stats");
};
