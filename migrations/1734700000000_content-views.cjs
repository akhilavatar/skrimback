/* eslint-disable camelcase */

/**
 * Creator Dashboard, Part 1 — real view tracking. Root cause: the Creator
 * Dashboard (main-app's CreatorDashboardScreen.tsx and its five tabs) is
 * 100% hardcoded mock data (monetizationMockData.ts's OVERVIEW_DATA/
 * CONTENT_DATA/AUDIENCE_DATA/LIVE_DATA/EARNINGS_DATA) — this repo has never
 * recorded a single content view anywhere before this migration. This is
 * the new source of truth src/services/contentViewsService.ts and
 * src/services/creatorAnalyticsService.ts both read/write.
 *
 * Deliberately content-agnostic/polymorphic, matching content_reactions'/
 * content_comments'/reposts' own no-FK, no-coupling-to-the-three-content-
 * tables convention — `content_type`/`content_id` here work exactly the
 * same way as those three tables.
 *
 * Dedup strategy (this task's own explicit "use your judgment" instruction):
 * Postgres-only, no Redis dependency — matches this repo's dominant
 * "atomic UPSERT, not read-then-write" convention (server.ts's poll-vote
 * CAST_VOTE_SCRIPT, coinsService.ts's creditCoins/debitCoins) rather than
 * introducing a second storage system just for a rolling TTL window.
 *
 * `content_view_dedup` is a small sidecar table tracking only the LAST
 * time a given viewer's view was actually COUNTED for a given content
 * item. `recordView` (contentViewsService.ts) does a single conditional
 * UPSERT — `INSERT ... ON CONFLICT (content_type, content_id,
 * viewer_user_id) DO UPDATE SET last_viewed_at = now() WHERE
 * content_view_dedup.last_viewed_at < now() - interval '24 hours'
 * RETURNING *` — which only "wins" (and only then inserts a real
 * content_views row) on a genuinely first-ever view OR one more than 24h
 * after the last counted view for that (content, viewer) pair. A viewer
 * refreshing the same post 50 times in an hour therefore inflates nothing
 * — the same atomicity guarantee this repo's Lua CAST_VOTE_SCRIPT gives
 * poll votes, just expressed as a plain conditional SQL UPDATE instead of
 * a Lua script, since this doesn't need cross-key atomicity the way a
 * single poll's multi-option vote-switch does (each (content, viewer) pair
 * here is independent).
 *
 * `content_views` itself, as a direct consequence of the dedup gate above,
 * is ALREADY a deduped view log (at most one row per (content, viewer)
 * pair per rolling 24h window) — not a raw, unbounded event log. This is
 * what makes `reach` (COUNT(DISTINCT viewer_user_id)) and `totalViews`
 * (COUNT(*)) two genuinely DIFFERENT, both-honest numbers over a range
 * longer than 24h: the same viewer returning on day 5 and day 12 of a
 * 30-day window contributes two rows to totalViews (two real, deduped
 * viewing sessions) but only one distinct viewer to reach.
 *
 * `viewer_user_id` is nullable per this task's own explicit schema request
 * ("allow anonymous-ish counting if this app ever has unauthenticated
 * viewers, otherwise always set") — but `POST
 * /content/:contentType/:contentId/view` (src/contentRegistry.ts) is
 * requireJwtAuth, so in practice every row this repo ever writes has a
 * real viewer_user_id; the nullable column is forward-compatibility only,
 * not a currently-exercised path. No FK on viewer_user_id — same
 * no-local-users-table-guarantee convention as every other user-keyed
 * column in this repo (room_members, group_chat_members, follows, etc.).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("content_views", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    content_type: { type: "text", notNull: true },
    content_id: { type: "text", notNull: true },
    viewer_user_id: { type: "text" },
    viewed_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("content_views", "content_views_content_type_check", {
    check: "content_type IN ('pulse_post', 'spark', 'vibe')",
  });
  // Powers every creatorAnalyticsService.ts aggregation query, all of which
  // join content_views to one of the three content tables on
  // (content_type, content_id) and filter by viewed_at >= a range start.
  pgm.createIndex("content_views", ["content_type", "content_id", "viewed_at"]);

  pgm.createTable("content_view_dedup", {
    content_type: { type: "text", notNull: true },
    content_id: { type: "text", notNull: true },
    viewer_user_id: { type: "text", notNull: true },
    last_viewed_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("content_view_dedup", "content_view_dedup_pkey", {
    primaryKey: ["content_type", "content_id", "viewer_user_id"],
  });
};

exports.down = (pgm) => {
  pgm.dropTable("content_view_dedup");
  pgm.dropTable("content_views");
};
