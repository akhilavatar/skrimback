/* eslint-disable camelcase */

/**
 * Phase 15 — Worlds v1 posts/channels + events/RSVP backend.
 *
 * Replaces main-app's `CommunityFeed.tsx` localStorage-only
 * `world_posts_<id>` blob (confirmed by reading that file in full before
 * writing this migration: zero `apiClient`/`fetch` calls exist anywhere in
 * it — every post/poll-vote/RSVP action is 100% client-local state,
 * persisted only to `localStorage`). Four new tables, all standalone new
 * concepts layered on top of Phase 14's `worlds`/`world_members`.
 *
 * `world_posts.id` is server-generated only (unlike `worlds.world_id`/
 * `group_chats.chat_id`, which accept an optional client-supplied id) —
 * posts have no client-side identity to preserve the way a caller-chosen
 * room/world/chat id does, so there's no reason to accept one.
 *
 * `world_posts.content` is `jsonb`, not `text` — confirmed necessary by
 * reading `CommunityFeed.tsx`'s `Composer`/`PostCard` in full: a post's
 * body shape varies by `type` (plain text/announcement: `{content}`;
 * poll: `{question, options: [{id, text}]}` — vote COUNTS are never
 * stored here, they're always derived live from `world_poll_votes` below,
 * so this can't drift out of sync with the real vote rows; achievement:
 * `{subject, achievement}`). Event-type posts leave `content` empty
 * (`{}`) — their real fields live in `world_events` below, one-to-one via
 * `post_id`. See `src/services/worldPostsService.ts`'s doc comment for
 * the exact per-type shape contract.
 *
 * `pinned` is NOT independently settable via any endpoint in this phase —
 * confirmed by reading `CommunityFeed.tsx`'s post dropdown menu (only
 * "Remove Tag"/"Delete" exist, no "Pin" action) and its `Composer`
 * (`pinned: postType === "announcement"` is the ONLY place `pinned` is
 * ever set, always exactly mirroring `type === 'announcement'`). Building
 * a separate pin/unpin authorization path here would be speculative — no
 * confirmed caller needs it yet.
 *
 * `world_poll_votes` PRIMARY KEY is `(post_id, user_id)` — a deliberate
 * DEVIATION from this task's literal column list ("post_id, user_id,
 * option_id"), documented here rather than silently applied: a PK across
 * all three columns would allow the exact double-counting race this repo
 * already found and fixed once for chat polls (see CLAUDE.md's "Fix:
 * poll-vote race condition" — CAST_VOTE_SCRIPT). If two concurrent votes
 * for two DIFFERENT option_ids from the same user were both allowed to
 * insert, that user would be counted in both options simultaneously — the
 * identical bug, just in Postgres instead of Redis. Keying the PK on
 * `(post_id, user_id)` alone makes "one user, one vote per poll,
 * switchable" an atomic, database-enforced invariant via a single
 * `INSERT ... ON CONFLICT (post_id, user_id) DO UPDATE` — no Lua-script
 * or multi-statement-transaction trickery needed, because a relational
 * unique constraint gives the same atomicity guarantee natively. This is
 * the correct persisted-storage equivalent of that earlier fix's spirit,
 * not a reinterpretation of the schema's intent.
 *
 * `world_events` is keyed by `post_id` (not a separate serial `id`) —
 * confirmed against main-app's real `EventCard`/`Composer` usage in
 * `CommunityFeed.tsx` before choosing this: `EventCard` renders
 * `post.eventTitle`/`post.eventDate`/`post.eventTime`/`post.eventLocation`
 * directly off the SAME post object as every other post type, and
 * `WorldDetailScreen.tsx` has no separate "Events" tab or standalone event
 * entity anywhere — an event IS a `world_posts` row with `type = 'event'`,
 * not a distinct top-level thing. `world_events` is therefore a strict
 * 1:1 extension table (`post_id` is both its PK and its FK), not a
 * many-relationship. `starts_at` combines main-app's separate
 * `eventDate`/`eventTime` text-input strings into one real `timestamptz`
 * (the DB-correct representation an RSVP/reminder system actually needs)
 * — the read-side response layer (`worldPostsRegistry.ts`) splits it back
 * into `eventDate`/`eventTime` strings to match main-app's expected shape.
 *
 * `world_event_rsvps` uses "going" as a presence-only concept: a row
 * existing means "going", no row means "not going" — there's no
 * `status` enum column. This matches `EventCard.tsx`'s `handleRsvp`
 * exactly (a single boolean toggle, `rsvpd`), and makes the RSVP
 * create/withdraw endpoint idempotent for free via the composite PK
 * `(post_id, user_id)`: RSVP "going" is `INSERT ... ON CONFLICT DO
 * NOTHING`/`DO UPDATE`, RSVP "not going" is a plain `DELETE`, and
 * repeating either is always a safe no-op — no duplicate-row possibility
 * needs guarding against separately.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("world_posts", {
    id: { type: "text", primaryKey: true },
    world_id: {
      type: "text",
      notNull: true,
      references: "worlds",
      onDelete: "CASCADE",
    },
    author_user_id: { type: "text", notNull: true },
    type: { type: "text", notNull: true },
    content: { type: "jsonb", notNull: true, default: pgm.func("'{}'::jsonb") },
    pinned: { type: "boolean", notNull: true, default: false },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    scheduled_for: { type: "timestamptz" },
  });
  pgm.addConstraint("world_posts", "world_posts_type_check", {
    check: "type IN ('text', 'poll', 'announcement', 'event', 'achievement')",
  });
  pgm.createIndex("world_posts", ["world_id", "created_at"]);
  pgm.createIndex("world_posts", "world_id", { where: "pinned = true", name: "world_posts_pinned_idx" });

  pgm.createTable("world_poll_votes", {
    post_id: {
      type: "text",
      notNull: true,
      references: "world_posts",
      onDelete: "CASCADE",
    },
    user_id: { type: "text", notNull: true },
    option_id: { type: "text", notNull: true },
    voted_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("world_poll_votes", "world_poll_votes_pkey", {
    primaryKey: ["post_id", "user_id"],
  });
  pgm.createIndex("world_poll_votes", ["post_id", "option_id"]);

  pgm.createTable("world_events", {
    post_id: {
      type: "text",
      primaryKey: true,
      references: "world_posts",
      onDelete: "CASCADE",
    },
    title: { type: "text", notNull: true },
    starts_at: { type: "timestamptz", notNull: true },
    location: { type: "text" },
  });

  pgm.createTable("world_event_rsvps", {
    post_id: {
      type: "text",
      notNull: true,
      references: "world_events",
      onDelete: "CASCADE",
    },
    user_id: { type: "text", notNull: true },
    responded_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("world_event_rsvps", "world_event_rsvps_pkey", {
    primaryKey: ["post_id", "user_id"],
  });
};

exports.down = (pgm) => {
  pgm.dropTable("world_event_rsvps");
  pgm.dropTable("world_events");
  pgm.dropTable("world_poll_votes");
  pgm.dropTable("world_posts");
};
