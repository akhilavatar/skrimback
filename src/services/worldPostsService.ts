// -----------------------------------------------------------------------------
// src/services/worldPostsService.ts
//
// Phase 15 — Worlds v1 posts/channels + events/RSVP backend. Real
// data/authorization logic behind src/worldPostsRegistry.ts's REST routes
// (migration 1732600000000_world-posts-events.cjs: world_posts/
// world_poll_votes/world_events/world_event_rsvps). See that migration's
// doc comment for the schema design rationale.
//
// Replaces main-app's CommunityFeed.tsx localStorage-only
// `world_posts_<id>` blob — confirmed by reading that file in full before
// writing this service: zero apiClient/fetch calls exist anywhere in it,
// every post/poll-vote/RSVP action is 100% client-local state. There is
// therefore NO existing live wire contract to match byte-for-byte the way
// Phase 14's worldsService.ts had for useWorldMembership.ts (which already
// made real, failing API calls with a confirmed expected shape). This
// service's response field names are chosen to closely mirror
// CommunityFeed.tsx's own post object shape (id, type, pinned, content,
// question/options/totalVotes/votedId, eventTitle/eventDate/eventTime/
// eventLocation, subject/achievement) so a future main-app integration is
// a natural fit, but nothing here was verified against a real client call
// the way Phase 14's fixes were — flagging this plainly rather than
// overclaiming confirmation that doesn't exist.
//
// Sparks/comments (reactions/comment-threads on posts) are explicitly OUT
// OF SCOPE for this phase — not mentioned anywhere in this task's own
// endpoint list (post CRUD, poll voting, events/RSVP only), and building
// them would be unrequested scope creep.
//
// `userId` throughout is the Cognito `sub`, same convention as every other
// user-keyed table in this repo.
// -----------------------------------------------------------------------------

import { randomUUID } from "node:crypto";
import { pool } from "../db/pool.js";
import { getWorld, getMember, type WorldRole } from "./worldsService.js";
import { createNotification } from "./notificationsService.js";
import { logError } from "../logger.js";
import { deleteS3ObjectForMediaUrl } from "./s3Client.js";

/**
 * Roles allowed to create ANY post in an 'announcement'-mode world —
 * confirmed against main-app source (CommunityFeed.tsx line ~297) before
 * choosing this set: `world.channelMode === "announcement" && !isAdmin &&
 * userRole !== "moderator"` hides the compose bar entirely (replaced by a
 * "locked" notice) for anyone outside this set, for EVERY post type, not
 * just type='announcement' specifically. `isAdmin` is fed by
 * worldsService.ts's mapRoleToLevel, which maps both 'owner' and 'admin'
 * roles to level "admin" — so the real cutoff is exactly these three
 * roles, a plain 'member' is rejected regardless of what type of post
 * they're trying to create.
 */
const ROLES_THAT_CAN_POST_IN_ANNOUNCEMENT_MODE: readonly WorldRole[] = ["owner", "admin", "moderator"];
const ROLES_THAT_CAN_MODERATE: readonly WorldRole[] = ["owner", "admin", "moderator"];

/**
 * Notifications completeness pass — post types that fan out a notification
 * to the rest of the world's roster. Deliberately NOT every post type: a
 * regular 'text' post fanning out to potentially thousands of members would
 * be pure noise (this task's own explicit framing) — only 'event' and
 * 'announcement' are meaningfully "the whole world should know about this."
 */
const FAN_OUT_POST_TYPES: readonly PostType[] = ["event", "announcement"];

/**
 * Hard cap on how many members a single post-creation fans a notification
 * out to, applied as a plain SQL LIMIT (oldest-joined members first — an
 * arbitrary but stable, deterministic ordering, same `ORDER BY joined_at`
 * convention worldsService.ts's listMembers already uses). At this app's
 * current scale, a direct per-member createNotification call is the
 * right-sized solution — a real large-scale fan-out (tens/hundreds of
 * thousands of members) would need a proper queue (SQS or similar) feeding
 * a worker, not a synchronous loop inside one request's service call. This
 * cap exists so an unusually large world can't turn one post into an
 * unbounded burst of notification writes; it does NOT error or truncate
 * the post itself — the post is created regardless, only the notification
 * fan-out is capped.
 */
const MAX_FAN_OUT_RECIPIENTS = 5_000;

/**
 * Fire-and-forget by design (see createPost's call site) — this runs AFTER
 * the post's own transaction has already committed and the caller has
 * already gotten its response, exactly like worldsService.ts's
 * approveJoinRequest fires its notification after COMMIT: a notification
 * fan-out failing (or just taking a while for a large world) must never
 * roll back or delay the post that already exists. Every per-member
 * createNotification call is independently gated by that member's own
 * notification preferences (worldEventsEnabled) and independently
 * try/caught here so one failed row doesn't abort the rest of the fan-out.
 */
async function fanOutWorldPostNotification(worldId: string, worldName: string, postId: string, postType: PostType, authorUserId: string): Promise<void> {
  const notificationType = postType === "announcement" ? "world_announcement" : "world_event";

  let recipientIds: string[];
  try {
    const result = await pool.query<{ user_id: string }>(
      `SELECT user_id FROM world_members WHERE world_id = $1 AND user_id != $2 ORDER BY joined_at ASC LIMIT $3`,
      [worldId, authorUserId, MAX_FAN_OUT_RECIPIENTS],
    );
    recipientIds = result.rows.map((r) => r.user_id);
    // Members who turned this kind of World notification off are skipped.
    const settingKey = postType === "announcement" ? "announcements" : "events";
    const muted = await pool.query<{ user_id: string }>(
      `SELECT user_id FROM world_notification_settings
       WHERE world_id = $1 AND user_id = ANY($2)
         AND (settings->>'enabled' = 'false' OR settings->>$3 = 'false')`,
      [worldId, recipientIds, settingKey],
    );
    const mutedIds = new Set(muted.rows.map((r) => r.user_id));
    recipientIds = recipientIds.filter((id) => !mutedIds.has(id));
  } catch (err) {
    logError("Failed to load world members for post-notification fan-out", {
      worldId,
      postId,
      message: err instanceof Error ? err.message : String(err),
    });
    return;
  }

  await Promise.all(
    recipientIds.map((recipientUserId) =>
      createNotification({
        recipientUserId,
        actorUserId: authorUserId,
        type: notificationType,
        contentType: "world_post",
        contentId: postId,
        metadata: { worldId, worldName, postId },
      }).catch((err: unknown) => {
        logError("Failed to create world-post fan-out notification for one recipient", {
          worldId,
          postId,
          recipientUserId,
          message: err instanceof Error ? err.message : String(err),
        });
      }),
    ),
  );
}

export const POST_TYPES = ["text", "poll", "announcement", "event", "achievement"] as const;
export type PostType = (typeof POST_TYPES)[number];

const MAX_POST_POLL_OPTIONS = 10;

// -----------------------------------------------------------------------------
// Content shapes — stored in world_posts.content (jsonb), one shape per
// `type`. See the migration's doc comment for why this is jsonb rather
// than plain text.
// -----------------------------------------------------------------------------

interface TextContent {
  text: string;
  imageUrl?: string;
  videoUrl?: string;
  tag?: string;
}
interface PollContent {
  question: string;
  options: { id: string; text: string }[];
}
interface AchievementContent {
  subject: string;
  achievement: string;
}

export type CreatePostInput =
  | ({ type: "text" | "announcement" } & TextContent)
  | ({ type: "poll" } & { question: string; options: string[] })
  | ({ type: "achievement" } & AchievementContent)
  | { type: "event"; eventTitle: string; eventDate: string; eventTime?: string; eventStartsAt?: string; eventLocation?: string };

interface WorldPostDbRow {
  id: string;
  world_id: string;
  author_user_id: string;
  type: PostType;
  content: TextContent | PollContent | AchievementContent | Record<string, never>;
  pinned: boolean;
  created_at: string;
  scheduled_for: string | null;
  fanout_notified_at: string | null;
}

interface WorldEventDbRow {
  post_id: string;
  title: string;
  starts_at: string;
  location: string | null;
  has_time?: boolean;
}

export interface WorldPostView {
  id: string;
  worldId: string;
  authorUserId: string;
  type: PostType;
  pinned: boolean;
  createdAt: string;
  scheduledFor: string | null;
  // text / announcement
  content?: string;
  imageUrl?: string;
  videoUrl?: string;
  tag?: string;
  // poll
  question?: string;
  options?: { id: string; text: string; votes: number }[];
  totalVotes?: number;
  votedId?: string | null;
  // achievement
  subject?: string;
  achievement?: string;
  // event
  eventTitle?: string;
  eventDate?: string;
  eventTime?: string;
  /** Medium round 7 (WLD-B03): the exact start, so each viewer can show it in their own time. Only when a time was given. */
  eventStartsAt?: string;
  eventLocation?: string;
  attendeeCount?: number;
  rsvpd?: boolean;
  // Real likes ("sparks") and comments, plus the author's role in this World.
  sparkCount?: number;
  mySparked?: boolean;
  commentCount?: number;
  authorRole?: WorldRole | null;
}

function generatePostId(worldId: string): string {
  return `post-${worldId}-${Date.now()}-${randomUUID().slice(0, 8)}`;
}

/**
 * eventDate is a "YYYY-MM-DD" date-input value, eventTime an optional
 * "HH:MM" time-input value (both HTML <input type="date"/"time"> value
 * formats, matching Composer's own form fields) — combined into one real
 * timestamptz for storage/ordering/RSVP purposes. Parsed as UTC wall-clock
 * (explicit trailing "Z"), NOT the server host's local timezone —
 * deliberate, since `splitEventDateTime` below reads it back out via
 * `toISOString()` (also UTC): parsing as local time here while reading
 * back as UTC would silently shift the displayed eventTime by the host's
 * UTC offset (caught live by this phase's own throwaway test: a
 * round-trip of "20:00" came back as "14:30" on this IST-configured
 * dev machine before this fix). This server has no per-world timezone
 * concept, so UTC-in/UTC-out is the only representation that's
 * consistent regardless of where this process happens to be deployed.
 */
function combineEventDateTime(eventDate: string, eventTime: string | undefined): Date {
  const iso = `${eventDate}T${eventTime && eventTime.length > 0 ? eventTime : "00:00"}:00Z`;
  const parsed = new Date(iso);
  return parsed;
}

/** Splits starts_at back into eventDate/eventTime strings matching main-app's Composer/EventCard field shape (UTC-based, since this server stores/operates in UTC throughout — same convention as every other timestamptz in this repo). */
function splitEventDateTime(startsAt: string): { eventDate: string; eventTime: string } {
  const d = new Date(startsAt);
  const eventDate = d.toISOString().slice(0, 10);
  const eventTime = d.toISOString().slice(11, 16);
  return { eventDate, eventTime };
}

export type MembershipCheckOutcome = { outcome: "ok"; role: WorldRole } | { outcome: "world_not_found" } | { outcome: "not_a_member" };

async function requireMember(worldId: string, userId: string): Promise<MembershipCheckOutcome> {
  const world = await getWorld(worldId);
  if (!world) return { outcome: "world_not_found" };
  const member = await getMember(worldId, userId);
  if (!member) return { outcome: "not_a_member" };
  return { outcome: "ok", role: member.role };
}

// -----------------------------------------------------------------------------
// Create
// -----------------------------------------------------------------------------

export type CreatePostOutcome = { outcome: "created"; post: WorldPostView } | { outcome: "world_not_found" } | { outcome: "not_a_member" } | { outcome: "channel_locked" };

/**
 * Membership-gated (must already be a real world_members row — re-derived
 * from the database every call, never trusted from the client) and, for
 * an 'announcement'-mode world, additionally gated to
 * ROLES_THAT_CAN_POST_IN_ANNOUNCEMENT_MODE above, for EVERY post type —
 * see that constant's doc comment for why this isn't scoped to just
 * type='announcement'.
 *
 * `pinned` is derived, never client-supplied: true iff `type ===
 * 'announcement'`, mirroring Composer.tsx's own `pinned: postType ===
 * "announcement"` exactly. No endpoint in this phase accepts a `pinned`
 * field at all (see the migration's doc comment).
 */
export async function createPost(worldId: string, authorUserId: string, input: CreatePostInput, scheduledFor?: string): Promise<CreatePostOutcome> {
  const membership = await requireMember(worldId, authorUserId);
  if (membership.outcome === "world_not_found") return { outcome: "world_not_found" };
  if (membership.outcome === "not_a_member") return { outcome: "not_a_member" };

  const world = (await getWorld(worldId))!;
  if (world.channelMode === "announcement" && !ROLES_THAT_CAN_POST_IN_ANNOUNCEMENT_MODE.includes(membership.role)) {
    return { outcome: "channel_locked" };
  }

  const id = generatePostId(worldId);
  const pinned = input.type === "announcement";

  let content: TextContent | PollContent | AchievementContent | Record<string, never> = {};
  if (input.type === "text" || input.type === "announcement") {
    content = { text: input.text, imageUrl: input.imageUrl, videoUrl: input.videoUrl, tag: input.tag };
  } else if (input.type === "poll") {
    content = { question: input.question, options: input.options.slice(0, MAX_POST_POLL_OPTIONS).map((text, i) => ({ id: `o${i}`, text })) };
  } else if (input.type === "achievement") {
    content = { subject: input.subject, achievement: input.achievement };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Fix round 2 (WLD-B02): a post scheduled for later leaves
    // fanout_notified_at empty; notifyDueWorldPosts sends its notifications
    // once it goes live. Anything posted now is marked handled straight away.
    const postResult = await client.query<WorldPostDbRow>(
      `INSERT INTO world_posts (id, world_id, author_user_id, type, content, pinned, scheduled_for, fanout_notified_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, CASE WHEN $7::timestamptz > now() THEN NULL ELSE now() END)
       RETURNING *`,
      [id, worldId, authorUserId, input.type, JSON.stringify(content), pinned, scheduledFor ?? null],
    );

    let eventRow: WorldEventDbRow | undefined;
    if (input.type === "event") {
      // Medium round 7 (WLD-B03): prefer the exact moment the app sends.
      const hasTime = !!(input.eventTime && input.eventTime.length > 0);
      const startsAt = hasTime && input.eventStartsAt ? new Date(input.eventStartsAt) : combineEventDateTime(input.eventDate, input.eventTime);
      const eventResult = await client.query<WorldEventDbRow>(
        `INSERT INTO world_events (post_id, title, starts_at, location, has_time) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [id, input.eventTitle, startsAt.toISOString(), input.eventLocation ?? null, hasTime],
      );
      eventRow = eventResult.rows[0];
    }

    await client.query("COMMIT");
    const post = mapPost(postResult.rows[0], eventRow, { attendeeCount: 0, rsvpd: false }, { totalVotes: 0, votedId: null });

    // Notifications completeness pass: fire-and-forget, deliberately not
    // awaited — see fanOutWorldPostNotification's own doc comment for why
    // (a large world's fan-out must never delay this request's response,
    // and must never roll back a post that's already committed above).
    if (FAN_OUT_POST_TYPES.includes(input.type) && postResult.rows[0].fanout_notified_at !== null) {
      void fanOutWorldPostNotification(worldId, world.name, id, input.type, authorUserId).catch((err: unknown) => {
        logError("World-post notification fan-out failed", {
          worldId,
          postId: id,
          message: err instanceof Error ? err.message : String(err),
        });
      });
    }

    return { outcome: "created", post };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Fix round 2 (WLD-B02): runs every minute (server.ts). Scheduled posts
 * that have just gone live get their notifications now — before this, an
 * event or announcement scheduled for next week notified every member the
 * moment it was written. Each post is claimed with one UPDATE, so two
 * servers running the sweep at once never notify twice.
 */
export async function notifyDueWorldPosts(): Promise<void> {
  try {
    const due = await pool.query<{ id: string; world_id: string; type: PostType; author_user_id: string }>(
      `UPDATE world_posts SET fanout_notified_at = now()
        WHERE id IN (
          SELECT id FROM world_posts
           WHERE fanout_notified_at IS NULL AND scheduled_for <= now()
           ORDER BY scheduled_for
           LIMIT 200
           FOR UPDATE SKIP LOCKED
        )
        RETURNING id, world_id, type, author_user_id`,
    );
    for (const post of due.rows) {
      if (!FAN_OUT_POST_TYPES.includes(post.type)) continue;
      const world = await getWorld(post.world_id);
      if (!world) continue;
      await fanOutWorldPostNotification(post.world_id, world.name, post.id, post.type, post.author_user_id);
    }
  } catch (err) {
    logError("Scheduled World post notification sweep failed", { message: err instanceof Error ? err.message : String(err) });
  }
}

// -----------------------------------------------------------------------------
// Read
// -----------------------------------------------------------------------------

function mapPost(
  row: WorldPostDbRow,
  eventRow: WorldEventDbRow | undefined,
  eventStats: { attendeeCount: number; rsvpd: boolean } | undefined,
  pollStats: { totalVotes: number; votedId: string | null; votesByOption?: Record<string, number> } | undefined,
): WorldPostView {
  const base: WorldPostView = {
    id: row.id,
    worldId: row.world_id,
    authorUserId: row.author_user_id,
    type: row.type,
    pinned: row.pinned,
    createdAt: row.created_at,
    scheduledFor: row.scheduled_for,
  };

  if (row.type === "text" || row.type === "announcement") {
    const c = row.content as TextContent;
    base.content = c.text;
    base.imageUrl = c.imageUrl;
    base.videoUrl = c.videoUrl;
    base.tag = c.tag;
  } else if (row.type === "poll") {
    const c = row.content as PollContent;
    base.question = c.question;
    const votesByOption = pollStats?.votesByOption ?? {};
    base.options = c.options.map((o) => ({ id: o.id, text: o.text, votes: votesByOption[o.id] ?? 0 }));
    base.totalVotes = pollStats?.totalVotes ?? 0;
    base.votedId = pollStats?.votedId ?? null;
  } else if (row.type === "achievement") {
    const c = row.content as AchievementContent;
    base.subject = c.subject;
    base.achievement = c.achievement;
  } else if (row.type === "event" && eventRow) {
    const { eventDate, eventTime } = splitEventDateTime(eventRow.starts_at);
    base.eventTitle = eventRow.title;
    base.eventDate = eventDate;
    // No time was given when the event was created -> no time (not "00:00").
    base.eventTime = eventRow.has_time === false ? "" : eventTime;
    if (eventRow.has_time !== false) base.eventStartsAt = new Date(eventRow.starts_at).toISOString();
    base.eventLocation = eventRow.location ?? undefined;
    base.attendeeCount = eventStats?.attendeeCount ?? 0;
    base.rsvpd = eventStats?.rsvpd ?? false;
  }

  return base;
}

interface SocialStats {
  sparks: Map<string, number>;
  mine: Set<string>;
  comments: Map<string, number>;
  roles: Map<string, WorldRole>;
}

/** Real like/comment counts and author roles for a batch of posts. */
async function loadSocialStats(worldId: string, postIds: string[], authorIds: string[], callerUserId: string): Promise<SocialStats> {
  const [sparks, mine, comments, roles] = await Promise.all([
    pool.query<{ post_id: string; count: string }>(`SELECT post_id, COUNT(*) AS count FROM world_post_sparks WHERE post_id = ANY($1) GROUP BY post_id`, [postIds]),
    pool.query<{ post_id: string }>(`SELECT post_id FROM world_post_sparks WHERE post_id = ANY($1) AND user_id = $2`, [postIds, callerUserId]),
    pool.query<{ post_id: string; count: string }>(`SELECT post_id, COUNT(*) AS count FROM world_post_comments WHERE post_id = ANY($1) GROUP BY post_id`, [postIds]),
    pool.query<{ user_id: string; role: WorldRole }>(`SELECT user_id, role FROM world_members WHERE world_id = $1 AND user_id = ANY($2)`, [worldId, [...new Set(authorIds)]]),
  ]);
  return {
    sparks: new Map(sparks.rows.map((r) => [r.post_id, Number(r.count)])),
    mine: new Set(mine.rows.map((r) => r.post_id)),
    comments: new Map(comments.rows.map((r) => [r.post_id, Number(r.count)])),
    roles: new Map(roles.rows.map((r) => [r.user_id, r.role])),
  };
}

function applySocial(p: WorldPostView, s: SocialStats): WorldPostView {
  p.sparkCount = s.sparks.get(p.id) ?? 0;
  p.mySparked = s.mine.has(p.id);
  p.commentCount = s.comments.get(p.id) ?? 0;
  p.authorRole = s.roles.get(p.authorUserId) ?? null;
  return p;
}

export type ListPostsOutcome = { outcome: "listed"; posts: WorldPostView[] } | { outcome: "world_not_found" } | { outcome: "not_a_member" };

/**
 * Membership-gated read — same "can't see what you're not part of"
 * posture as GET /group-chats/:chatId/members and every world_members
 * read in worldsService.ts. Sort order matches CommunityFeed.tsx's own
 * sortedPosts: pinned posts first, then newest first.
 *
 * Fix round 2 (WLD-B02): a scheduled post (`scheduled_for` in the
 * future) is now only included for its author and the World's owner,
 * admins and moderators. The older note below is kept for history:
 *
 * A scheduled post (`scheduled_for` in the future) IS included here —
 * this service does not run a background "publish when due" job the way
 * main-app's own client-side setInterval poller does (`CommunityFeed.tsx`
 * checks scheduledPosts every 5s and moves due ones into the live feed).
 * Deliberately out of scope: this phase persists `scheduled_for` as
 * requested but does not build a scheduling/publish-delay concept of
 * its own — a future main-app integration would need to either filter
 * `scheduledFor > now` client-side (mirroring its own current logic) or
 * a later phase would need to add real due-post filtering here. Flagging
 * this rather than silently half-building it.
 */
export async function listPosts(worldId: string, callerUserId: string): Promise<ListPostsOutcome> {
  const membership = await requireMember(worldId, callerUserId);
  if (membership.outcome === "world_not_found") return { outcome: "world_not_found" };
  if (membership.outcome === "not_a_member") return { outcome: "not_a_member" };

  // Fix round 2 (WLD-B02): a post scheduled for later is only shown to its
  // author and the World's owner, admins and moderators until it goes live.
  const canSeeScheduled = ROLES_THAT_CAN_MODERATE.includes(membership.role);
  const postsResult = await pool.query<WorldPostDbRow>(
    `SELECT * FROM world_posts
      WHERE world_id = $1
        AND ($3::boolean OR scheduled_for IS NULL OR scheduled_for <= now() OR author_user_id = $2)
      ORDER BY pinned DESC, created_at DESC`,
    [worldId, callerUserId, canSeeScheduled],
  );
  const rows = postsResult.rows;
  if (rows.length === 0) return { outcome: "listed", posts: [] };

  const postIds = rows.map((r) => r.id);

  const eventRowsResult = await pool.query<WorldEventDbRow>(`SELECT * FROM world_events WHERE post_id = ANY($1)`, [postIds]);
  const eventRowsByPostId = new Map(eventRowsResult.rows.map((r) => [r.post_id, r]));

  const attendeeCountsResult = await pool.query<{ post_id: string; count: string }>(
    `SELECT post_id, COUNT(*) AS count FROM world_event_rsvps WHERE post_id = ANY($1) GROUP BY post_id`,
    [postIds],
  );
  const attendeeCountByPostId = new Map(attendeeCountsResult.rows.map((r) => [r.post_id, Number(r.count)]));

  const myRsvpsResult = await pool.query<{ post_id: string }>(
    `SELECT post_id FROM world_event_rsvps WHERE post_id = ANY($1) AND user_id = $2`,
    [postIds, callerUserId],
  );
  const myRsvpPostIds = new Set(myRsvpsResult.rows.map((r) => r.post_id));

  const voteCountsResult = await pool.query<{ post_id: string; option_id: string; count: string }>(
    `SELECT post_id, option_id, COUNT(*) AS count FROM world_poll_votes WHERE post_id = ANY($1) GROUP BY post_id, option_id`,
    [postIds],
  );
  const votesByPostId = new Map<string, Record<string, number>>();
  for (const r of voteCountsResult.rows) {
    const existing = votesByPostId.get(r.post_id) ?? {};
    existing[r.option_id] = Number(r.count);
    votesByPostId.set(r.post_id, existing);
  }

  const myVotesResult = await pool.query<{ post_id: string; option_id: string }>(
    `SELECT post_id, option_id FROM world_poll_votes WHERE post_id = ANY($1) AND user_id = $2`,
    [postIds, callerUserId],
  );
  const myVoteByPostId = new Map(myVotesResult.rows.map((r) => [r.post_id, r.option_id]));

  const social = await loadSocialStats(worldId, postIds, rows.map((r) => r.author_user_id), callerUserId);

  const posts = rows.map((row) => {
    const votesByOption = votesByPostId.get(row.id) ?? {};
    const totalVotes = Object.values(votesByOption).reduce((a, b) => a + b, 0);
    return mapPost(
      row,
      eventRowsByPostId.get(row.id),
      { attendeeCount: attendeeCountByPostId.get(row.id) ?? 0, rsvpd: myRsvpPostIds.has(row.id) },
      { totalVotes, votedId: myVoteByPostId.get(row.id) ?? null, votesByOption },
    );
  }).map((p) => applySocial(p, social));

  return { outcome: "listed", posts };
}

/** Fix round 2 (WLD-B02): a post that isn't live yet is only visible to its author and the World's owner, admins and moderators. */
function canSeePost(row: WorldPostDbRow, callerUserId: string, callerRole: WorldRole): boolean {
  if (!row.scheduled_for || new Date(row.scheduled_for).getTime() <= Date.now()) return true;
  return row.author_user_id === callerUserId || ROLES_THAT_CAN_MODERATE.includes(callerRole);
}

async function fetchPostRow(worldId: string, postId: string): Promise<WorldPostDbRow | undefined> {
  const result = await pool.query<WorldPostDbRow>(`SELECT * FROM world_posts WHERE id = $1 AND world_id = $2`, [postId, worldId]);
  return result.rows[0];
}

export type GetPostOutcome = { outcome: "found"; post: WorldPostView } | { outcome: "world_not_found" } | { outcome: "not_a_member" } | { outcome: "post_not_found" };

export async function getPost(worldId: string, postId: string, callerUserId: string): Promise<GetPostOutcome> {
  const membership = await requireMember(worldId, callerUserId);
  if (membership.outcome === "world_not_found") return { outcome: "world_not_found" };
  if (membership.outcome === "not_a_member") return { outcome: "not_a_member" };

  const row = await fetchPostRow(worldId, postId);
  if (!row) return { outcome: "post_not_found" };
  // Fix round 2 (WLD-B02): same rule as listPosts — not live yet means not found.
  if (!canSeePost(row, callerUserId, membership.role)) return { outcome: "post_not_found" };

  let eventRow: WorldEventDbRow | undefined;
  let eventStats = { attendeeCount: 0, rsvpd: false };
  let pollStats: { totalVotes: number; votedId: string | null; votesByOption: Record<string, number> } = { totalVotes: 0, votedId: null, votesByOption: {} };

  if (row.type === "event") {
    const eventResult = await pool.query<WorldEventDbRow>(`SELECT * FROM world_events WHERE post_id = $1`, [postId]);
    eventRow = eventResult.rows[0];
    const countResult = await pool.query<{ count: string }>(`SELECT COUNT(*) AS count FROM world_event_rsvps WHERE post_id = $1`, [postId]);
    const myRsvpResult = await pool.query(`SELECT 1 FROM world_event_rsvps WHERE post_id = $1 AND user_id = $2`, [postId, callerUserId]);
    eventStats = { attendeeCount: Number(countResult.rows[0].count), rsvpd: (myRsvpResult.rowCount ?? 0) > 0 };
  } else if (row.type === "poll") {
    const voteResult = await pool.query<{ option_id: string; count: string }>(
      `SELECT option_id, COUNT(*) AS count FROM world_poll_votes WHERE post_id = $1 GROUP BY option_id`,
      [postId],
    );
    const votesByOption: Record<string, number> = {};
    let totalVotes = 0;
    for (const r of voteResult.rows) {
      votesByOption[r.option_id] = Number(r.count);
      totalVotes += Number(r.count);
    }
    const myVoteResult = await pool.query<{ option_id: string }>(`SELECT option_id FROM world_poll_votes WHERE post_id = $1 AND user_id = $2`, [postId, callerUserId]);
    pollStats = { totalVotes, votedId: myVoteResult.rows[0]?.option_id ?? null, votesByOption };
  }

  const social = await loadSocialStats(worldId, [postId], [row.author_user_id], callerUserId);
  return { outcome: "found", post: applySocial(mapPost(row, eventRow, eventStats, pollStats), social) };
}

// -----------------------------------------------------------------------------
// Delete
// -----------------------------------------------------------------------------

export type DeletePostOutcome = { outcome: "deleted" } | { outcome: "world_not_found" } | { outcome: "not_a_member" } | { outcome: "post_not_found" } | { outcome: "forbidden" };

/**
 * Author-or-moderator gate — confirmed against main-app source
 * (CommunityFeed.tsx's post dropdown: `(isAdmin || userRole ===
 * "moderator" || post.author === "You")` is the exact condition gating
 * the "Delete Post"/"Remove Announcement" button). Re-derives both the
 * post's real author and the requester's real world role from the
 * database — never trusts a client-supplied "I am the author" claim.
 *
 * Fix: real S3 cleanup on hard-delete — a `text`/`announcement` post's
 * `content` jsonb can carry `imageUrl`/`videoUrl` (see TextContent above).
 * Same DB-delete-first, S3-cleanup-after ordering as
 * pulsePostsService.ts's deletePulsePost. `poll`/`achievement`/`event`
 * posts have no media fields at all — the type guard below makes both
 * calls plain no-ops for those, same as an unset field on any other
 * content type.
 */
export async function deletePost(worldId: string, postId: string, requesterId: string): Promise<DeletePostOutcome> {
  const membership = await requireMember(worldId, requesterId);
  if (membership.outcome === "world_not_found") return { outcome: "world_not_found" };
  if (membership.outcome === "not_a_member") return { outcome: "not_a_member" };

  const row = await fetchPostRow(worldId, postId);
  if (!row) return { outcome: "post_not_found" };

  const isAuthor = row.author_user_id === requesterId;
  const isModerator = ROLES_THAT_CAN_MODERATE.includes(membership.role);
  if (!isAuthor && !isModerator) return { outcome: "forbidden" };

  await pool.query(`DELETE FROM world_posts WHERE id = $1 AND world_id = $2`, [postId, worldId]);

  const content = row.content as Partial<TextContent>;
  await deleteS3ObjectForMediaUrl(content.imageUrl);
  await deleteS3ObjectForMediaUrl(content.videoUrl);

  return { outcome: "deleted" };
}

// -----------------------------------------------------------------------------
// Poll voting
// -----------------------------------------------------------------------------

export type CastVoteOutcome =
  | { outcome: "voted"; options: { id: string; text: string; votes: number }[]; totalVotes: number; votedId: string }
  | { outcome: "world_not_found" }
  | { outcome: "not_a_member" }
  | { outcome: "post_not_found" }
  | { outcome: "not_a_poll" }
  | { outcome: "invalid_option" };

/**
 * Race-safety: see the migration's doc comment for why
 * world_poll_votes' PRIMARY KEY is (post_id, user_id) rather than
 * including option_id — that constraint is what makes THIS single
 * statement atomic and correct under concurrent requests from the same
 * user, without needing a Lua script or an explicit transaction/lock the
 * way the Redis-backed chat-poll fix (CAST_VOTE_SCRIPT) needed. Two
 * concurrent castVote calls for the same (post_id, user_id) with
 * different option_ids serialize at the database level on this row's
 * unique index — exactly one write wins per statement, and the LAST one
 * to commit is what the user ends up voted for; at no point can both
 * rows exist simultaneously, so double-counting (the original chat-poll
 * bug) is structurally impossible here, not just guarded against.
 */
export async function castVote(worldId: string, postId: string, userId: string, optionId: string): Promise<CastVoteOutcome> {
  const membership = await requireMember(worldId, userId);
  if (membership.outcome === "world_not_found") return { outcome: "world_not_found" };
  if (membership.outcome === "not_a_member") return { outcome: "not_a_member" };

  const row = await fetchPostRow(worldId, postId);
  if (!row || !canSeePost(row, userId, membership.role)) return { outcome: "post_not_found" };
  if (row.type !== "poll") return { outcome: "not_a_poll" };

  const content = row.content as PollContent;
  const option = content.options.find((o) => o.id === optionId);
  if (!option) return { outcome: "invalid_option" };

  await pool.query(
    `INSERT INTO world_poll_votes (post_id, user_id, option_id) VALUES ($1, $2, $3)
     ON CONFLICT (post_id, user_id) DO UPDATE SET option_id = $3, voted_at = now()`,
    [postId, userId, optionId],
  );

  const voteResult = await pool.query<{ option_id: string; count: string }>(
    `SELECT option_id, COUNT(*) AS count FROM world_poll_votes WHERE post_id = $1 GROUP BY option_id`,
    [postId],
  );
  const votesByOption: Record<string, number> = {};
  let totalVotes = 0;
  for (const r of voteResult.rows) {
    votesByOption[r.option_id] = Number(r.count);
    totalVotes += Number(r.count);
  }
  const options = content.options.map((o) => ({ id: o.id, text: o.text, votes: votesByOption[o.id] ?? 0 }));

  return { outcome: "voted", options, totalVotes, votedId: optionId };
}

// -----------------------------------------------------------------------------
// Event RSVP
// -----------------------------------------------------------------------------

export type SetRsvpOutcome =
  | { outcome: "updated"; attendeeCount: number; rsvpd: boolean }
  | { outcome: "world_not_found" }
  | { outcome: "not_a_member" }
  | { outcome: "post_not_found" }
  | { outcome: "not_an_event" };

/**
 * Idempotent by construction, not by an extra application-level check:
 * `going=true` is `INSERT ... ON CONFLICT (post_id, user_id) DO UPDATE`
 * (repeating it just refreshes `responded_at`, never inserts a second
 * row — the composite PK makes a duplicate physically impossible),
 * `going=false` is a plain `DELETE` (repeating it against an
 * already-absent row is a normal no-op `DELETE`, not an error). See the
 * migration's doc comment for why there's no separate 'going'/'not_going'
 * status enum — row presence alone IS the RSVP state.
 */
export async function setRsvp(worldId: string, postId: string, userId: string, going: boolean): Promise<SetRsvpOutcome> {
  const membership = await requireMember(worldId, userId);
  if (membership.outcome === "world_not_found") return { outcome: "world_not_found" };
  if (membership.outcome === "not_a_member") return { outcome: "not_a_member" };

  const row = await fetchPostRow(worldId, postId);
  if (!row || !canSeePost(row, userId, membership.role)) return { outcome: "post_not_found" };
  if (row.type !== "event") return { outcome: "not_an_event" };

  if (going) {
    await pool.query(
      `INSERT INTO world_event_rsvps (post_id, user_id) VALUES ($1, $2)
       ON CONFLICT (post_id, user_id) DO UPDATE SET responded_at = now()`,
      [postId, userId],
    );
  } else {
    await pool.query(`DELETE FROM world_event_rsvps WHERE post_id = $1 AND user_id = $2`, [postId, userId]);
  }

  const countResult = await pool.query<{ count: string }>(`SELECT COUNT(*) AS count FROM world_event_rsvps WHERE post_id = $1`, [postId]);
  return { outcome: "updated", attendeeCount: Number(countResult.rows[0].count), rsvpd: going };
}
