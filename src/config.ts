// -----------------------------------------------------------------------------
// Centralized, env-derived, SCHEMA-VALIDATED configuration.
//
// This module is read once at startup. Every other module should import
// `config` from here instead of reading `process.env` directly, so all
// environment-derived values live in one place.
//
// Phase 1 (security) change: configuration is now validated with a zod
// schema at startup. If any required variable is missing or malformed, the
// process fails fast with a clear error instead of limping along with
// silently-defaulted/undefined values (e.g. a missing JWT public key).
//
// NOTE: `dotenv/config` must be imported before this module (it is, at the
// top of server.ts) so that values from a local `.env` file are already in
// `process.env` by the time this module runs.
// -----------------------------------------------------------------------------

import { z } from "zod";

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

const csv = (raw: string | undefined): string[] =>
  (raw ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter((v) => v.length > 0);

/** Creator games: "s3" or "local" from CREATOR_GAMES_STORAGE; otherwise s3 when S3 is set up. */
const creatorGamesStorageFromEnv = (raw: string | undefined, s3Configured: boolean): "s3" | "local" =>
  raw === "s3" || raw === "local" ? raw : s3Configured ? "s3" : "local";

/** An https:// URL from env, or null when empty or not https (http:// is allowed for localhost only). */
const httpsUrlOrNull = (raw: string | undefined): string | null => {
  const v = (raw ?? "").trim();
  if (!v) return null;
  if (/^https:\/\//i.test(v) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(v)) return v;
  return null;
};

/** Skrim Rail 3D round R5: how a ground-height (raster-dem) file stores heights. */
const terrainEncodingFromEnv = (raw: string | undefined): "mapbox" | "terrarium" =>
  (raw ?? "").trim().toLowerCase() === "terrarium" ? "terrarium" : "mapbox";

/** A number from env inside [min, max], or the fallback. */
const boundedFloatFromEnv = (raw: string | undefined, fallback: number, min: number, max: number): number => {
  const v = Number((raw ?? "").trim());
  return raw !== undefined && raw.trim() !== "" && Number.isFinite(v) && v >= min && v <= max ? v : fallback;
};

const boolFromEnv = (raw: string | undefined, fallback: boolean): boolean => {
  if (raw === undefined) return fallback;
  return raw.toLowerCase() === "true" || raw === "1";
};

// -----------------------------------------------------------------------------
// Per-message-type WebSocket rate limit config
// -----------------------------------------------------------------------------

export interface RateLimitRule {
  max: number;
  windowMs: number;
}

const rateLimitRuleSchema = z.object({
  max: z.number().int().positive(),
  windowMs: z.number().int().positive(),
});

function rateLimitRuleFromEnv(prefix: string, defaultMax: number, defaultWindowMs: number): RateLimitRule {
  const max = Number(process.env[`${prefix}_MAX`] ?? defaultMax);
  const windowMs = Number(process.env[`${prefix}_WINDOW_MS`] ?? defaultWindowMs);
  return rateLimitRuleSchema.parse({
    max: Number.isFinite(max) ? max : defaultMax,
    windowMs: Number.isFinite(windowMs) ? windowMs : defaultWindowMs,
  });
}

export interface WsRateLimitConfig {
  /** Per signed-in user (Medium round 6, ORB-B32). */
  connect: RateLimitRule;
  /** Per IP, checked before sign-in; loose, so an office or campus sharing one IP isn't locked out. */
  connectIp: RateLimitRule;
  join: RateLimitRule;
  offer: RateLimitRule;
  answer: RateLimitRule;
  candidate: RateLimitRule;
  /**
   * Fix round 11 (CALL-B07): every encrypted chat send is one frame per
   * target device (the peer's devices plus the sender's other devices), so
   * the old 30/min allowed only about 10 real messages a minute. Raised.
   */
  chat: RateLimitRule;
  /** Fix round 11 (CALL-B07): read receipts get their own bucket so opening a chat never uses up the chat bucket. */
  receipt: RateLimitRule;
  reaction: RateLimitRule;
  heartbeat: RateLimitRule;
  /**
   * Verification-pass finding: task-create/task-toggle/task-delete
   * (Phase 12's shared per-room task list) had no rate-limit bucket at all.
   * These are create/delete-style actions that each do a Redis write AND
   * fan out a broadcast to the whole room (same persistence-and-fanout
   * profile as a chat message — see "chat" above), so this bucket is sized
   * the same order of magnitude as "chat" rather than reused from the much
   * looser "reaction" bucket (which is for a fire-and-forget ephemeral
   * animation, not persisted room state).
   */
  task: RateLimitRule;
  /**
   * Verification-pass finding: "presence-update" had no rate-limit bucket.
   * Unlike task-*, this doesn't broadcast to a room (just a per-user Redis
   * write + a direct ack — see server.ts's handlePresenceUpdate), but it's
   * still a discrete, user-initiated state change legitimately invoked only
   * a handful of times per session (going busy/away), not a continuous
   * stream — so it's bucketed close to "join"'s magnitude rather than
   * "reaction"'s, as a dedicated bucket rather than reusing either.
   */
  presence: RateLimitRule;
  /** Group messages Part 2: "group-envelopes" frames (one per group message, a few for big groups). */
  group: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Backup-code redeem / QR-pairing HTTP rate limits.
//
// Both routers are PUBLIC (no requireJwtAuth — see backupCodeRegistry.ts's
// and qrPairingRegistry.ts's module doc comments) and are, by nature,
// online-guessing targets, so each uses its own dedicated IP + per-key
// bucket pair rather than the shared config.rateLimitMaxRequests/
// rateLimitWindowMs used by the already-authenticated key/group-key/stream
// registries. Previously hardcoded directly in those two route files;
// pulled into env-tunable config (same rateLimitRuleFromEnv pattern as the
// WS per-message-type limits above) so ops can tighten these under an
// active brute-force incident without a redeploy.
// -----------------------------------------------------------------------------

export interface BackupCodeRateLimitConfig {
  redeemIp: RateLimitRule;
  redeemUsername: RateLimitRule;
}

export interface QrPairingRateLimitConfig {
  claimIp: RateLimitRule;
  claimKey: RateLimitRule;
  statusIp: RateLimitRule;
  statusKey: RateLimitRule;
  completeIp: RateLimitRule;
  completeKey: RateLimitRule;
}

// -----------------------------------------------------------------------------
// GET /users/resolve (src/userResolveRegistry.ts) — unlike backup-code
// redeem/QR-pairing above, this route DOES require requireJwtAuth (only a
// real, already-signed-in account can call it), so the bar for abuse is
// already higher. Still gets its own dedicated dual-bucket pair rather than
// reusing the shared "http-keyregistry" limiter, since this specific route's
// abuse profile is different: it's a targeted username-existence oracle,
// where the meaningful abuse dimension is "how many distinct usernames can
// ONE caller probe", not raw request volume. IP bucket guards the
// coarser "one IP hammering the endpoint" case (e.g. many accounts behind
// one NAT/proxy still share it, so it's kept looser than the per-user one).
export interface UserResolveRateLimitConfig {
  ip: RateLimitRule;
  user: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Payments: POST /payments/create-order / POST /payments/verify
// (src/paymentsRegistry.ts). Both routes require requireJwtAuth (a real,
// already-signed-in account), so — same reasoning as UserResolveRateLimitConfig
// above — each bucket is keyed by the authenticated requester's userId, not
// IP; no separate IP bucket exists here since these aren't public,
// no-auth-required routes the way backup-code redeem/QR-pairing are.
export interface PaymentsRateLimitConfig {
  createOrder: RateLimitRule;
  verify: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Group-chat membership: POST /group-chats, POST/DELETE/GET
// /group-chats/:chatId/members (src/groupChatRegistry.ts). All four routes
// require requireJwtAuth, so — same reasoning as
// UserResolveRateLimitConfig/PaymentsRateLimitConfig above — buckets are
// keyed by the authenticated requester's userId, no separate IP bucket.
// `create` covers POST /group-chats only; `manage` is shared across all
// three /members routes (add/remove/get) — they have the same abuse
// profile (infrequent, human-paced group-management actions), so one
// bucket per requester is enough rather than three separate ones.
export interface GroupChatRateLimitConfig {
  create: RateLimitRule;
  manage: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Worlds (Phase 14): POST /worlds, POST /skrimchat-world-members/join,
// /leave, /:worldId/approve, /:worldId/deny, /:worldId/branding,
// /:worldId/role, DELETE /skrimchat-world-members/:worldId
// (src/worldsRegistry.ts). All routes require requireJwtAuth — same
// reasoning as GroupChatRateLimitConfig above, buckets keyed by the
// authenticated requester's userId, no separate IP bucket. `create`
// covers POST /worlds only; `manage` is shared across every membership
// action (join/leave/approve/deny/branding/delete/role) — same "same
// abuse profile, one bucket is enough" reasoning as GroupChatRateLimitConfig's
// own `manage` bucket, not one dedicated bucket per action.
export interface WorldsRateLimitConfig {
  create: RateLimitRule;
  manage: RateLimitRule;
  /** Read-only "am I a member?" checks — every World card asks, so this is much higher than `manage`. */
  status: RateLimitRule;
}

// -----------------------------------------------------------------------------
// World posts/events/RSVP (Phase 15): POST/GET/DELETE
// /worlds/:worldId/posts[/:postId], POST /world-posts/:postId/vote, POST
// /world-posts/:postId/rsvp (src/worldPostsRegistry.ts). Same
// requesterId-keyed-bucket reasoning as GroupChatRateLimitConfig/
// WorldsRateLimitConfig above. `create` covers post creation only (a
// slightly higher default than worlds/group-chat `create` — posting is a
// more frequent, human-paced action than creating a whole world/group).
// `interact` is shared across vote/RSVP/delete/list/get — same "one
// bucket for same-abuse-profile actions" reasoning as those configs' own
// `manage` bucket.
export interface WorldPostsRateLimitConfig {
  create: RateLimitRule;
  interact: RateLimitRule;
}

// -----------------------------------------------------------------------------
// World wiki (Phase 17a): GET/PUT /worlds/:worldId/wiki
// (src/worldWikiRegistry.ts). Same requesterId-keyed-bucket reasoning as
// WorldsRateLimitConfig/WorldPostsRateLimitConfig above. `read` covers the
// membership-gated GET (any member, page-view frequency — same magnitude
// as WorldPostsRateLimitConfig's own `interact`). `write` covers the
// owner/admin-only PUT (an infrequent content-management action — same
// magnitude as WorldsRateLimitConfig's own `manage`, which already covers
// this table's closest sibling, branding updates).
export interface WorldWikiRateLimitConfig {
  read: RateLimitRule;
  write: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Phase 0a — notifications backend: GET /notifications, GET
// /notifications/unread-count, PATCH /notifications/:notificationId/read,
// POST /notifications/read-all (src/notificationsRegistry.ts). Same
// requesterId-keyed-bucket reasoning as WorldWikiRateLimitConfig above.
// `read` covers the two GET routes (page-view/badge-poll frequency — same
// magnitude as WorldWikiRateLimitConfig's own `read`). `write` covers the
// two mutating routes (an infrequent, human-paced action — same magnitude
// as WorldWikiRateLimitConfig's own `write`).
//
// Notifications completeness pass: GET/PATCH /notifications/preferences
// deliberately reuse these SAME two buckets rather than a dedicated
// PreferencesRateLimitConfig — same resource domain (this file),
// same infrequent human-paced-settings abuse profile as the routes above.
export interface NotificationRateLimitConfig {
  read: RateLimitRule;
  write: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Orbit v1, Phase 1 (safety-critical backend): POST/GET
// /presence/orbit/profile, POST /presence/orbit/update, GET
// /presence/orbit/users, POST/GET /presence/orbit/safety-mode, POST/DELETE
// /presence/orbit/block[/:publicId], POST /presence/orbit/report
// (src/orbitRegistry.ts). Every client-facing identifier on these routes
// is an opaque public_id, never a real user_id — see
// src/services/orbitService.ts's "Identifier boundary" section. All
// routes require requireJwtAuth — same
// requesterId-keyed-bucket reasoning as GroupChatRateLimitConfig/
// WorldsRateLimitConfig above, no separate IP bucket. `report` is
// deliberately the tightest bucket here (5/60s, well below every other
// bucket in this config) — this task's own explicit instruction ("Add...
// any Orbit write endpoint... Rate-limit to prevent report spam") calls
// out report spam specifically as the abuse case to guard against, and a
// false-abuse report is higher-consequence than a routine write (it can
// trigger real moderation action against another user).
export interface OrbitRateLimitConfig {
  profile: RateLimitRule;
  presenceUpdate: RateLimitRule;
  nearby: RateLimitRule;
  safetyMode: RateLimitRule;
  block: RateLimitRule;
  report: RateLimitRule;
  /**
   * Orbit v1, Phase 2: POST /orbit/requests. Keyed per (fromUserId,
   * toPublicId) PAIR, not per-requester like every other bucket above — a
   * deliberately different keying shape, since this task's own explicit
   * concern is harassment-by-repeated-request TO THE SAME TARGET, not
   * request volume in general (toPublicId, not a real user_id, as of the
   * identity-exposure gap fix — still uniquely identifies one target). A
   * tight, LONGER window than this file's usual 60s (15 minutes) — a 60s
   * reset would still let sustained per-minute harassment through
   * indefinitely; a longer window actually bounds it. Deliberately
   * tighter than every per-user bucket above (3/900s vs. e.g. block's
   * 20/60s) for the same "higher real-world consequence than a routine
   * write" reasoning `report`'s doc comment above already states.
   */
  requestCreate: RateLimitRule;
  /** Orbit v1, Phase 2: GET /orbit/requests + POST /orbit/requests/:id/{accept,decline,reveal} — per-requester, same 30/60s magnitude as worldPostsRateLimits.interact (a page-view/status-change-frequency action). */
  requestManage: RateLimitRule;
  /**
   * Feature: real Discovery Radius + Age Filter — GET/POST
   * /presence/orbit/preferences (src/orbitRegistry.ts). Per-requester,
   * same 20/60s magnitude as `presenceUpdate` above — a settings-page
   * action (adjusting a radius/age pill), not a rapid-tap UI interaction.
   */
  preferences: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Phase 0b, Part 1 — content persistence backend: pulse posts, sparks,
// vibes (src/contentRegistry.ts). One shared bucket pair covering all
// three content types and all their routes (create/list/get/delete/
// collab-respond) — same "one bucket per requester is enough for the same
// abuse profile" reasoning as WorldPostsRateLimitConfig's own `interact`
// bucket, extended here across content TYPES too since the CRUD shape
// (and abuse profile) is genuinely identical across all three. `read`
// covers list/get — a HIGHER ceiling (60/60s) than every other `read`
// bucket in this file, since a content feed is scrolled/paginated more
// frequently than a single membership-gated page view (e.g.
// WorldWikiRateLimitConfig's 30/60s). `write` covers create/delete/
// collab-respond (a human-paced authoring/moderation action) — 20/60s,
// the same magnitude as worldPostsRateLimits.create.
export interface ContentRateLimitConfig {
  read: RateLimitRule;
  write: RateLimitRule;
  /**
   * Creator Dashboard, Part 1: POST /content/:contentType/:contentId/view.
   * Deliberately the most generous bucket in this config (well above
   * `read`'s 60/60s) — this task's own explicit instruction is "rate-limited
   * generously (this fires often)": a view-tracking ping fires on every
   * real content render a client does, not on a discrete user action the
   * way create/delete/list are. Sized close to config.wsRateLimits.candidate's
   * 120/60s magnitude (this repo's own precedent for "a high-frequency,
   * low-consequence, fire-and-forget signal").
   */
  view: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Feature: real Spark seen-by/highlights + real content Report. GET
// /sparks/:id/viewers, POST/DELETE /sparks/:id/highlight, GET
// /users/:userId/highlights (src/contentRegistry.ts) all deliberately ride
// along on the EXISTING ContentRateLimitConfig read/write buckets above —
// same "one bucket per requester for the same abuse profile" reasoning
// that bucket's own doc comment already gives for folding
// create/list/get/delete/collab-respond together across all three content
// types. Only the genuinely new, higher-consequence action —
// POST /content-reports (src/contentReportsRegistry.ts) — gets its OWN,
// dedicated, deliberately TIGHTEST bucket in this file (5/60s, matching
// OrbitRateLimitConfig's own `report` bucket and
// VeilWebauthnRateLimitConfig's own `authenticateVerify` bucket): per this
// feature's own explicit instruction, a report can trigger real moderation
// action against another user, so this must not be spammable.
// -----------------------------------------------------------------------------
export interface ContentReportsRateLimitConfig {
  create: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Phase 1 (Reactions): PUT/DELETE /reactions/:contentType/:contentId
// (src/reactionsRegistry.ts). Reads of reactionCounts/myReaction ride
// along with the existing contentRateLimits.read bucket (list/get on
// pulse posts/sparks/vibes) — there's no separate GET route here to rate
// limit. `write` (set/remove a reaction) is deliberately more generous
// than ContentRateLimitConfig.write's 20/60s: this is a rapid-tap UI
// interaction (users double/triple-tapping to switch reactions), not a
// "create a post" action, so it's sized closer to the WS "reaction"
// bucket's own 60/60s magnitude (config.wsRateLimits.reaction) instead.
// -----------------------------------------------------------------------------
export interface ReactionRateLimitConfig {
  write: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Phase 2 (Comments): POST/GET/DELETE /comments/:contentType/:contentId,
// GET /comments/:contentType/:contentId/count (src/commentsRegistry.ts).
// `create` (comment creation) is a more deliberate action than a reaction
// tap (typing text first) but still needs headroom above
// ContentRateLimitConfig.write's 20/60s — a real conversation legitimately
// involves posting several comments in a row, unlike "create a post" — so
// this sits BETWEEN ContentRateLimitConfig.write (20/60s) and
// ReactionRateLimitConfig.write (60/60s): 40/60s. `interact` (list/count/
// delete) reuses the 30/60s magnitude already established for
// WorldPostsRateLimitConfig.interact/GroupChatRateLimitConfig.manage — the
// same "one bucket per requester for a page-view/management-frequency
// profile" reasoning as those.
// -----------------------------------------------------------------------------
export interface CommentRateLimitConfig {
  create: RateLimitRule;
  interact: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Phase 3 (Reshare), mechanism #1: POST/GET/DELETE /reposts[/me/:id]
// (src/repostsRegistry.ts). `create` (repost a piece of content) is
// deliberately close to ReactionRateLimitConfig.write's 60/60s magnitude
// per this phase's own instruction ("a deliberate but simple tap, closer
// to reactions than to composing a post") — a repost is usually a single
// tap, occasionally with a short quote attached, not a from-scratch
// compose action the way ContentRateLimitConfig.write's 20/60s is sized
// for. `interact` (list/delete) reuses the 30/60s magnitude already
// established for CommentRateLimitConfig.interact/
// WorldPostsRateLimitConfig.interact — same "one bucket per requester for
// a page-view/management-frequency profile" reasoning as those.
// -----------------------------------------------------------------------------
export interface RepostRateLimitConfig {
  create: RateLimitRule;
  interact: RateLimitRule;
}

// -----------------------------------------------------------------------------
// User profile backend: GET /users/me, PATCH /users/me, GET /users/:username
// (src/userProfileRegistry.ts). Same requesterId-keyed-bucket reasoning as
// WorldWikiRateLimitConfig/NotificationRateLimitConfig above. `read` covers
// the two GET routes (page-view frequency — same magnitude as
// WorldWikiRateLimitConfig's own `read`). `write` covers the PATCH route
// only — an infrequent, human-paced profile edit, sized close to
// WorldsRateLimitConfig's own `create` magnitude (10/60s) rather than the
// looser 30/60s management buckets, since editing your own profile happens
// far less often than routine membership actions.
export interface UserProfileRateLimitConfig {
  read: RateLimitRule;
  write: RateLimitRule;
  /**
   * Feature: real Account Verification — GET /users/me/verification-status.
   * Deliberately its OWN, tighter bucket rather than reusing `read` above:
   * unlike GET /users/me (a plain DB read), this route makes a REAL
   * external AWS Cognito Admin API call every time — a slower, rate-limited
   * (by AWS itself) dependency, worth guarding more conservatively even
   * though it's still a routine, infrequent settings-page check.
   */
  verificationStatus: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Follow graph: POST/DELETE /follows/:userId, GET
// /users/:userId/followers, /following, /follow-status
// (src/userProfileRegistry.ts). Same requesterId-keyed-bucket reasoning as
// UserProfileRateLimitConfig above. `read` covers the three GET routes
// (page-view frequency, same 30/60s magnitude as WorldPostsRateLimitConfig's
// own `interact`). `write` covers POST/DELETE follow (a deliberate but
// lightweight tap action — a user browsing suggested accounts may
// legitimately follow/unfollow several in a row) — same 30/60s magnitude
// as GroupChatRateLimitConfig's own `manage`, not ReactionRateLimitConfig's
// looser 60/60s (a follow is a more consequential, less rapid-fire action
// than a reaction tap).
export interface FollowsRateLimitConfig {
  read: RateLimitRule;
  write: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Fix: Private Account approval-gating (follow requests) — GET
// /follow-requests/pending, POST /follow-requests/:requestId/{approve,deny}
// (src/userProfileRegistry.ts). Deliberately only ONE bucket, `manage`, not
// a `create`/`manage` pair like MessageRequestsRateLimitConfig above —
// there is no separate "create a follow request" ROUTE to rate-limit here
// (unlike POST /message-requests): a follow request is created as a side
// effect of the EXISTING POST /follows/:userId route, which is already
// gated by FollowsRateLimitConfig's own `write` bucket above. `manage`
// (list pending/approve/deny) matches MessageRequestsRateLimitConfig's own
// `manage` magnitude (30/60s) — same page-view/status-change-frequency
// profile.
export interface FollowRequestsRateLimitConfig {
  manage: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Conversation list: GET/POST /conversations, PATCH
// /conversations/:conversationId/read (src/conversationsRegistry.ts). Same
// requesterId-keyed-bucket reasoning as UserProfileRateLimitConfig/
// FollowsRateLimitConfig above. `read` covers GET /conversations
// (page-view/badge-poll frequency — same 30/60s magnitude as
// FollowsRateLimitConfig's own `read`). `write` covers POST /conversations
// and PATCH .../read (an infrequent, human-paced action — starting a new
// chat, or marking one read) — same 30/60s magnitude as
// GroupChatRateLimitConfig's own `manage`, not a tighter bucket, since
// mark-as-read can legitimately fire once per conversation opened while
// scrolling an inbox.
export interface ConversationsRateLimitConfig {
  read: RateLimitRule;
  write: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Message requests (first-contact gate): POST/GET /message-requests, POST
// /message-requests/:requestId/{accept,decline} (src/conversationsRegistry.ts).
// Same requesterId-keyed-bucket reasoning as ConversationsRateLimitConfig
// above. `create` (10/60s) matches WorldsRateLimitConfig's own `create`
// magnitude — sending a first-contact request is an infrequent, deliberate
// action, not one a legitimate user does in bulk (unlike Orbit's
// requestCreate, this isn't pair-keyed — a message request has no
// candidate-pool-browsing UX behind it the way Orbit matching does, so a
// straightforward per-requester bucket is enough). `manage` (list/accept/
// decline) reuses the 30/60s magnitude already established for
// OrbitRateLimitConfig's own `requestManage`.
export interface MessageRequestsRateLimitConfig {
  create: RateLimitRule;
  manage: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Feature: Veil invite protocol — POST /veil-invites, GET
// /veil-invites/{pending,sent}, POST /veil-invites/:id/{accept,decline}
// (src/veilInvitesRegistry.ts). Same requesterId-keyed-bucket reasoning as
// ConversationsRateLimitConfig/MessageRequestsRateLimitConfig above.
// `create` (10/60s) matches MessageRequestsRateLimitConfig's own `create`
// magnitude — sending a Veil invite is an infrequent, deliberate action,
// same abuse profile as a first-contact message request. `manage`
// (list pending/list sent/accept/decline) reuses the 30/60s magnitude
// already established for MessageRequestsRateLimitConfig's own `manage`.
export interface VeilInvitesRateLimitConfig {
  create: RateLimitRule;
  manage: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Feature: real WebAuthn biometric unlock for Veil — POST
// /veil/webauthn/register/{options,verify}, POST
// /veil/webauthn/authenticate/{options,verify}, GET
// /veil/webauthn/credentials, DELETE /veil/webauthn/credentials/:id, GET
// /veil/webauthn/unlock-status (src/veilWebauthnRegistry.ts). Requester-keyed
// (every route requires requireJwtAuth — a real, already-signed-in
// session), same reasoning as every other requester-keyed bucket in this
// file. `registerOptions`/`registerVerify` (10/60s each) match
// WorldsRateLimitConfig's own `create` magnitude — registering a new
// biometric device is an infrequent, deliberate action.
// `authenticateOptions` (20/60s) is a routine per-unlock-attempt action, a
// bit looser than registration. `authenticateVerify` is DELIBERATELY the
// tightest bucket in this config (5/60s, matching OrbitRateLimitConfig's
// own `report` bucket — this repo's established precedent for "a
// higher-consequence action than a routine write") — per this feature's
// own explicit instruction: authentication attempts specifically must be
// tightly rate-limited, since success here gates access to a user's
// private Veil conversations. `manage` (30/60s) covers the two read-only
// list/status routes plus device removal — a page-view/settings-management
// frequency profile, same magnitude as every other `manage` bucket in this
// file.
export interface VeilWebauthnRateLimitConfig {
  registerOptions: RateLimitRule;
  registerVerify: RateLimitRule;
  authenticateOptions: RateLimitRule;
  authenticateVerify: RateLimitRule;
  manage: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Feature: real Panic Lock for Veil — PATCH /veil/panic-lock-settings, POST
// /veil/panic-lock/trigger (src/veilPanicLockRegistry.ts). Requester-keyed,
// same reasoning as VeilWebauthnRateLimitConfig above. `settings` (20/60s)
// matches UserProfileRateLimitConfig's own `write` magnitude — an
// infrequent settings-page toggle. `trigger` is deliberately its OWN,
// separate bucket rather than reusing `settings` — a genuine panic trigger
// is, by definition, a rare emergency action, but it must never be blocked
// by routine settings-toggle traffic sharing the same bucket; 10/60s is
// generous enough that a real, repeated panic attempt (e.g. a user
// mashing a shortcut in a moment of urgency) is never itself the reason
// re-authentication fails to get enforced.
export interface VeilPanicLockRateLimitConfig {
  settings: RateLimitRule;
  trigger: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Real Privacy & Safety backend — PATCH /users/me/privacy, POST/DELETE
// /blocked-users/:userId, GET /blocked-users, POST/DELETE
// /muted-users/:userId, GET /muted-users, POST/DELETE
// /restricted-users/:userId, GET /restricted-users
// (src/privacySettingsRegistry.ts). Requester-keyed, same reasoning as
// every other authenticated-route bucket in this file. `write` (20/60s)
// matches CreatorRatingsRateLimitConfig's own `write` magnitude — a
// deliberate, human-paced action (going private, blocking/muting/
// restricting someone), not a rapid-fire interaction. `read` (30/60s)
// matches CreatorRatingsRateLimitConfig's own `read` magnitude — plain,
// page-view-frequency list/settings GETs.
// -----------------------------------------------------------------------------
export interface PrivacySettingsRateLimitConfig {
  read: RateLimitRule;
  write: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Keyword Filters / Hidden Words — POST/DELETE/GET /keyword-filters, POST/
// DELETE/GET /hidden-words (src/privacySettingsRegistry.ts). Same
// requesterId-keyed-bucket reasoning as every other HTTP route in this
// file. ONE shared bucket pair for BOTH resources, not two separate
// configs — they're the exact same CRUD shape (add/remove/list a short
// per-user word) with the same abuse profile, so a second, identically-
// shaped config would just be duplication with no behavioral difference.
// `read`/`write` magnitudes match PrivacySettingsRateLimitConfig's own
// pair (30/60s read, 20/60s write) — the same "deliberate, human-paced
// settings action" reasoning applies here too.
// -----------------------------------------------------------------------------
export interface KeywordFilterRateLimitConfig {
  read: RateLimitRule;
  write: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Data Retention settings — GET/PATCH /data-retention-settings
// (src/dataRetentionRegistry.ts). Same requesterId-keyed-bucket reasoning
// as every other HTTP route in this file. `read`/`write` magnitudes match
// PrivacySettingsRateLimitConfig's own pair — a settings screen opened
// occasionally, changed deliberately, not a rapid-tap UI interaction.
// -----------------------------------------------------------------------------
export interface DataRetentionRateLimitConfig {
  read: RateLimitRule;
  write: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Creator Dashboard — GET /creator/overview, /creator/content,
// /creator/audience, /creator/live, /creator/earnings
// (src/creatorAnalyticsRegistry.ts). All five requireJwtAuth-gated,
// requester-keyed (every caller already has a verified identity, same
// reasoning as every other requester-keyed bucket in this file). A single
// shared `read` bucket across all five — same "one bucket per requester
// for the same abuse profile" reasoning as ContentRateLimitConfig's own
// `read`/`write` pair — since every one of these routes is a plain,
// page-view-frequency GET with no separate write action to distinguish.
// -----------------------------------------------------------------------------
export interface CreatorAnalyticsRateLimitConfig {
  read: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Discover — GET /discover/search, GET /discover/suggested-creators
// (src/discoverRegistry.ts). Both requireJwtAuth-gated, requester-keyed
// (every caller already has a verified identity, same reasoning as every
// other requester-keyed bucket in this file). `search` (30/60s) matches
// ConversationsRateLimitConfig's own `read` magnitude — a page-view/
// typing-driven action, not a rapid-tap UI interaction. `suggestedCreators`
// (20/60s) is a bit lower — this list is meant to be fetched once per
// screen visit (e.g. opening Discover), not re-polled repeatedly, so it's
// sized closer to UserProfileRateLimitConfig's own `write` magnitude than
// to a routine list-scroll read.
// -----------------------------------------------------------------------------
export interface DiscoverRateLimitConfig {
  search: RateLimitRule;
  suggestedCreators: RateLimitRule;
  /** Improvements round 3 (DIS-I01): GET /discover/home, the one-call Discover home page. */
  home: RateLimitRule;
  /** Improvements round 7 (DIS-I09): GET /discover/hashtags. */
  hashtags: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Saved items (bookmarks) — GET /skrimchat-saved-items, POST
// /skrimchat-saved-items/{save,unsave} (src/savedItemsRegistry.ts). Same
// requesterId-keyed-bucket reasoning as every other HTTP route in this
// file. `read` (30/60s) matches WorldWikiRateLimitConfig's own `read`
// magnitude — a page-view-frequency action (opening the Saved/Bookmarks
// tab). `write` (30/60s) covers both save and unsave — a deliberate but
// lightweight tap action, same magnitude as FollowsRateLimitConfig's own
// `write` (a user browsing a feed may legitimately save/unsave several
// items in a row).
// -----------------------------------------------------------------------------
export interface SavedItemsRateLimitConfig {
  read: RateLimitRule;
  write: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Social Calendar — GET/POST /calendar-events, PATCH/DELETE
// /calendar-events/:id (src/calendarRegistry.ts). Same requesterId-keyed-
// bucket reasoning as every other HTTP route in this file. `read` (30/60s)
// matches WorldWikiRateLimitConfig's own `read` magnitude — a page-view-
// frequency action (opening the Calendar tab). `write` (20/60s) matches
// WorldPostsRateLimitConfig's own `create` magnitude — creating/editing a
// reminder is a deliberate action, not a rapid-tap UI interaction, but
// still more frequent than e.g. creating a whole world.
// -----------------------------------------------------------------------------
export interface CalendarRateLimitConfig {
  read: RateLimitRule;
  write: RateLimitRule;
}

/**
 * Jyotish Mitra round 1: rate limits for the chart engine and place search,
 * plus the default Rahu type. A chart is pure calculation (no database), so
 * the chart bucket is generous; place search scans the India Post list.
 */
/**
 * Creator games (creator rounds 4–8): any account can upload an HTML5 game
 * as a zip; it runs in a locked (sandboxed) frame on its own web address
 * and goes public only after review.
 *
 * Storage: "s3" puts files in CREATOR_GAMES_S3_BUCKET (default: the main
 * S3_BUCKET_NAME) under `creator-games/`; "local" writes them to
 * CREATOR_GAMES_LOCAL_DIR and the server itself serves them at
 * /creator-games-files/ (for Docker on your computer — round 5).
 * Default: "s3" when S3 is configured, otherwise "local".
 *
 * playBaseUrl (CREATOR_GAMES_PLAY_BASE_URL): the public address game files
 * are opened from, e.g. https://games.example.com (a CloudFront domain in
 * front of the bucket's creator-games/ folder). It must NOT be the app's
 * own domain. Unset → the server's own /creator-games-files path.
 */
export interface CreatorGamesConfig {
  storage: "s3" | "local";
  s3Bucket: string | undefined;
  localDir: string;
  playBaseUrl: string | undefined;
  maxZipBytes: number;
  maxUnzippedBytes: number;
  maxFiles: number;
  maxGamesPerUser: number;
  /** Round 6: who can approve or reject games. Empty → ADMIN_USER_IDS. */
  reviewerUserIds: string[];
  /**
   * Round 9: a live game is removed (deleted with its files) once it has at
   * least removeMinReports counted reports AND those are at least
   * removeMinPlayerPercent of the people who played it, or once it has
   * removeSexualReports counted reports for sexual content. A report counts
   * only if the reporter played the game and their account is at least
   * reporterMinAccountDays old.
   */
  removeMinReports: number;
  removeMinPlayerPercent: number;
  removeSexualReports: number;
  reporterMinAccountDays: number;
  /** Round 9: after this many removed games, the creator can't add games for pauseDays. */
  strikesForPause: number;
  pauseDays: number;
  readRateLimit: RateLimitRule;
  writeRateLimit: RateLimitRule;
  uploadRateLimit: RateLimitRule;
  playRateLimit: RateLimitRule;
}

// -----------------------------------------------------------------------------
// 3D round V1 — Vyapora 360° spin: a seller adds 12 to 24 frames of the item
// turning; each frame goes through the same photo check as listing photos.
// Off by default (no photo-check cost and no spins) until VYAPORA_SPIN_ENABLED=true.
export interface VyaporaSpinConfig {
  /** Env VYAPORA_SPIN_ENABLED, default false. */
  enabled: boolean;
  /** Env VYAPORA_SPIN_MIN_FRAMES (default 12) and VYAPORA_SPIN_MAX_FRAMES (default 24, at most 36). */
  minFrames: number;
  maxFrames: number;
}

// -----------------------------------------------------------------------------
// Skrim Rail — the train tracker (src/railRegistry.ts and src/services/rail/).
// On by default. RAIL_ENABLED=false hides it: every /rail route then answers 404.
export interface RailConfig {
  /** Round 1: the switch. Env RAIL_ENABLED, default true (empty also counts as true). */
  enabled: boolean;
  /**
   * Local testing: load the made-up demo train DEMO1 at server start
   * (src/services/rail/demoData.ts). Env RAIL_DEMO_DATA, default false;
   * always false when NODE_ENV=production.
   */
  demoData: boolean;
  /** Round 3: search, trains, stations, status. */
  readRateLimit: RateLimitRule;
  /**
   * Round 4: the base map. A Protomaps PMTiles file of India built from
   * OpenStreetMap, on our own storage (S3/CloudFront or any HTTPS host), and
   * optionally a glyphs URL for place names ("{fontstack}/{range}.pbf").
   * Empty = the app draws the route on a plain background, no base map.
   * Env RAIL_MAP_PMTILES_URL, RAIL_MAP_GLYPHS_URL.
   */
  mapPmtilesUrl: string | null;
  mapGlyphsUrl: string | null;
  /**
   * 3D round R5: hills and ghats under the 3D map. A ground-height
   * (raster-dem) PMTiles file of India on our own storage, how it stores
   * heights ("mapbox", the default made by rio-rgbify, or "terrarium"), how
   * much to stretch heights (1–3, default 1.5) and the data's credit line.
   * Empty URL = no hills (the 3D map stays flat-ground). See
   * tools/rail-import/README.md, section 5.
   * Env RAIL_MAP_TERRAIN_URL, RAIL_MAP_TERRAIN_ENCODING,
   * RAIL_MAP_TERRAIN_EXAGGERATION, RAIL_MAP_TERRAIN_ATTRIBUTION.
   */
  mapTerrainUrl: string | null;
  mapTerrainEncoding: "mapbox" | "terrarium";
  mapTerrainExaggeration: number;
  mapTerrainAttribution: string | null;
  /**
   * Round 6: "I'm on this train". The consent sheet's version (raise it when
   * its words change, so riders agree again); how long raw places are kept;
   * the most places in one upload; the oldest place accepted (a phone that
   * was offline sends late); when a journey with no places, or a very long
   * one, ends by itself; how often the clean-up job runs.
   * Env RAIL_CONSENT_VERSION (1), RAIL_POINT_RETENTION_HOURS (24),
   * RAIL_MAX_POINTS_PER_UPLOAD (20), RAIL_MAX_POINT_AGE_MIN (360),
   * RAIL_JOURNEY_IDLE_MIN (180), RAIL_JOURNEY_MAX_HOURS (48),
   * RAIL_RETENTION_INTERVAL_MS (30 min).
   */
  consentVersion: number;
  pointRetentionHours: number;
  maxPointsPerUpload: number;
  maxPointAgeMin: number;
  journeyIdleMin: number;
  journeyMaxHours: number;
  retentionIntervalMs: number;
  writeRateLimit: RateLimitRule;
  pointsRateLimit: RateLimitRule;
  /**
   * Round 7: the crowd engine. A place farther than this from the route line
   * is "off the tracks"; a rider with this many failed places in an hour is
   * left out for the hour; a crowd place stays as "last known" for this long.
   * Env RAIL_MAX_OFF_TRACK_M (1500), RAIL_REJECT_LIMIT (30), RAIL_LAST_KNOWN_MIN (30).
   */
  maxOffTrackM: number;
  rejectLimit: number;
  lastKnownMin: number;
  /** Round 9: most trains one account can follow at once; how often the alert job runs. Env RAIL_MAX_WATCHES (10), RAIL_ALERT_INTERVAL_MS (60 s). */
  maxWatches: number;
  alertIntervalMs: number;
  /** Round 10: most live share links one account can have open at once. Env RAIL_MAX_SHARES (10). */
  maxShares: number;
  /** Round 11: how long riders' reports are kept (days); how many reports an account may send a minute. Env RAIL_REPORT_RETENTION_DAYS (7), RATE_LIMIT_RAIL_REPORTS (12 per minute). */
  reportRetentionDays: number;
  reportsRateLimit: RateLimitRule;
  /** Round 12: who can see the data-quality page and correct stop times. Empty → ADMIN_USER_IDS. Env RAIL_ADMIN_USER_IDS (comma-separated account ids). */
  adminUserIds: string[];
}

export interface JyotishConfig {
  chartRateLimit: RateLimitRule;
  placesRateLimit: RateLimitRule;
  /** "mean" (default) or "true" Rahu/Ketu when a request doesn't say. */
  defaultNodeType: "mean" | "true";
  /** Round 2: reading explanations, and the editor's saves. */
  textsReadRateLimit: RateLimitRule;
  editorWriteRateLimit: RateLimitRule;
  /** Round 2: user ids who may write drafts / approve them. Approvers may also write. */
  editorUserIds: string[];
  approverUserIds: string[];
  /** Round 3: birth profiles. */
  profilesReadRateLimit: RateLimitRule;
  profilesWriteRateLimit: RateLimitRule;
  maxProfilesPerUser: number;
  /** Round 6: GET /jyotish/panchang and /jyotish/panchang/month. */
  panchangRateLimit: RateLimitRule;
  panchangMonthRateLimit: RateLimitRule;
  /** Round 7: GET /jyotish/calendar and the Tithi birthday (a whole year each). */
  calendarRateLimit: RateLimitRule;
  /** Round 8: dashas, transits and Varshaphal for a profile. */
  dashaRateLimit: RateLimitRule;
  /** Round 9: horoscope, day score and settings routes; how often the daily push job runs. */
  horoscopeRateLimit: RateLimitRule;
  dailyPushIntervalMs: number;
  /** Round 13: Muhurat finder (heavy: up to 60 full Panchang days). */
  muhuratRateLimit: RateLimitRule;
  /** Round 16: languages always offered to users, and the approved-text share (percent) that makes any other language live. */
  liveLanguages: string[];
  languageMinCoverage: number;
}

// -----------------------------------------------------------------------------
// Coin Wallet — GET /skrimchat-coins/{balance,transactions}, POST
// /skrimchat-coins/{earn,spend} (src/coinsRegistry.ts). Same
// requesterId-keyed-bucket reasoning as every other HTTP route in this
// file. `read` (30/60s) matches CalendarRateLimitConfig's own `read`
// magnitude — a page-view-frequency read (opening the Coin Wallet screen).
// `write` (20/60s) matches CalendarRateLimitConfig's own `write` magnitude
// — earn/spend are deliberate, human-paced actions (a game finishing, a
// Promote spend), not rapid-tap UI interactions.
export interface CoinsRateLimitConfig {
  read: RateLimitRule;
  write: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Engagement stats — GET /user-stats/me, GET /daily-missions, POST
// /daily-missions/:missionKey/claim (src/userStatsRegistry.ts). Same
// requesterId-keyed-bucket reasoning as every other HTTP route in this
// file. `read` (30/60s) matches CoinsRateLimitConfig's own `read`
// magnitude — a page-view-frequency read (opening the Identity screen).
// `write` (20/60s) matches CoinsRateLimitConfig's own `write` magnitude —
// claiming a completed mission is a deliberate, infrequent action (at most
// 4 per day per user), not a rapid-tap UI interaction.
export interface UserStatsRateLimitConfig {
  read: RateLimitRule;
  write: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Creator Ratings (Phase 8B follow-up) — POST/DELETE
// /creator-ratings/:userId (a deliberate, human-paced action — tapping a
// star rating isn't something a legitimate client does rapidly, so this
// is bucketed at UserStatsRateLimitConfig.write's own magnitude, not the
// looser reaction-tap tier) and GET /creator-ratings/:userId (a
// page-view-frequency read, same UserStatsRateLimitConfig.read
// magnitude). Same requesterId-keyed-bucket reasoning as every other HTTP
// route in this file.
// -----------------------------------------------------------------------------
export interface CreatorRatingsRateLimitConfig {
  read: RateLimitRule;
  write: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Coin Wallet pack catalog — the server-side source of truth for "how many
// coins does a given Razorpay charge amount buy." Confirmed against
// main-app's real COIN_PACKS (src/screens/CoinWalletScreen.tsx) before
// picking these defaults — main-app's "Buy Coins" flow sends ONLY `amount`
// (Math.round(priceInRupees * 100), no pack id, no coin count) to POST
// /payments/create-order; a client-supplied coin amount is never sent and
// must never be trusted even if it were. This catalog is the ONLY thing
// that turns a verified Razorpay payment into a specific coins credit — see
// coinsService.ts's findCoinPack, consulted both at order-creation time
// (rejects an unrecognized amount before any money moves) and at
// verify-success time (decides how many coins to credit).
//
// Env-overridable (COIN_PACKS_JSON, a JSON array of the same shape) rather
// than hardcoded-only, matching this repo's "everything reads from
// process.env, with a sensible default" convention for every other tunable
// value in this file — a real pricing change should not require a code
// change/redeploy. Falls back to the default catalog below (which mirrors
// main-app's real, current prices) if unset or unparseable; a parse
// failure is logged loudly at startup rather than silently ignored, same
// treatment LiveKitConfig's partial-set case already gets.
// -----------------------------------------------------------------------------
export interface CoinPackDefinition {
  /** Razorpay order amount, in the smallest currency unit (paise for INR) — the exact `amount` main-app's create-order call sends for this pack. */
  amountPaise: number;
  currency: string;
  coins: number;
}

// -----------------------------------------------------------------------------
// Connect real-features pass — "Trending Songs" catalog (GET
// /media/trending-songs, src/mediaRegistry.ts). Per this task's own
// explicit framing, a small curated list is fine here — not everything
// needs to be dynamically sourced. Env-overridable (TRENDING_SONGS_JSON, a
// JSON array of the same shape) rather than hardcoded-only, same
// "sensible default catalog, real-value override via env" convention this
// file already established for CoinPackDefinition/DEFAULT_COIN_PACKS
// above — a real catalog change (adding a song, swapping a preview URL)
// should not require a code change/redeploy either.
//
// `previewUrl` is deliberately nullable/optional: this repo has no
// confirmed licensing arrangement to legally serve real preview audio for
// commercial tracks (see this task's own explicit instruction to add a
// doc comment about this) — the default catalog below ships with
// `previewUrl: null` for every entry, meaning "deliver a real message with
// real song metadata, no audio playback" until a real, licensed preview
// source is configured via TRENDING_SONGS_JSON in an environment that has
// one. This is still a meaningful fix over this feature's previous
// complete no-op (no message was ever sent at all).
// -----------------------------------------------------------------------------
export interface TrendingSong {
  id: string;
  title: string;
  artist: string;
  previewUrl: string | null;
}

// -----------------------------------------------------------------------------
// JWT config (AWS Cognito JWKS-based verification)
//
// Cognito's JWKS public keys are, by design, public — they don't need
// Secrets Manager. COGNITO_REGION / COGNITO_USER_POOL_ID /
// COGNITO_APP_CLIENT_ID below are configuration, not secrets, and are read
// only via this module from process.env (never hardcoded). If a future
// phase introduces an actual secret this service handles (e.g. a private
// signing key for tokens this service issues, a Postgres password, a Redis
// auth token — see Phase 6b/6c), that must be injected as an environment
// variable sourced from AWS Secrets Manager / SSM Parameter Store at the
// ECS task-definition level: never a file checked into the repo, never
// hardcoded, never logged.
// -----------------------------------------------------------------------------

export type SupportedJwtAlgorithm = "RS256" | "ES256";

/**
 * Which Cognito token type this server accepts as the caller's bearer
 * token. We accept Cognito *access* tokens (`token_use: "access"`), not ID
 * tokens: access tokens are the type meant to authorize calls to a
 * resource server like this signaling service, they carry a `client_id`
 * claim (rather than `aud`) which we verify against
 * COGNITO_APP_CLIENT_ID, and — unlike ID tokens — they're the token type
 * Cognito issues specifically for this purpose. This matches what Phase 5
 * already assumed (a bearer token whose intended-audience claim is checked
 * against a single configured client id).
 */
export const COGNITO_TOKEN_USE = "access" as const;

export interface JwtConfig {
  /** Derived internally as `https://cognito-idp.<region>.amazonaws.com/<userPoolId>` — not a separate env var. */
  issuer: string;
  /** Checked against the token's `client_id` claim (see COGNITO_TOKEN_USE above). */
  audience: string;
  clockToleranceSec: number;
  /** JWKS endpoint the verifier fetches signing keys from, by `kid`. */
  jwksUri: string;
  /**
   * Phase 8 part 2 (backup codes): the raw COGNITO_REGION value, additive —
   * every other field above is JWKS/JWT-verification-only and needs no AWS
   * credentials. `region` exists so src/services/cognitoAdminService.ts can
   * construct a real `CognitoIdentityProviderClient` for the Admin APIs
   * (AdminGetUser/AdminSetUserPassword) that backup-code redemption needs —
   * the ONLY thing in this repo that calls Cognito's IAM-authorized Admin
   * surface rather than just verifying JWTs against its public JWKS.
   */
  region: string;
  /** Phase 8 part 2: the raw COGNITO_USER_POOL_ID value, additive — same reasoning as `region` above (AdminGetUser/AdminSetUserPassword both require UserPoolId as a request parameter, not just the derived issuer URL). */
  userPoolId: string;
}

// -----------------------------------------------------------------------------
// Signaling Phase 10: self-hosted LiveKit SFU connection config.
//
// Unlike DATABASE_URL/REDIS_URL (required — both have a real local
// docker-compose service to point at, and every existing feature depends on
// them), these three are deliberately OPTIONAL at the env-schema level, even
// though this phase's own instructions describe "zod-validated the same way
// as DATABASE_URL/REDIS_URL." The reason for this one deviation: no local
// LiveKit deployment exists (or is being added) in this pass — per this
// phase's explicit instructions, the real self-hosted LiveKit ECS service is
// AWS infrastructure provisioned separately, later, before the consolidated
// deploy (see CLAUDE.md's Phase 10 section for the exact prerequisites).
// Making these required would mean this ENTIRE service — including every
// already-working mesh call, chat, and stream feature that has nothing to do
// with the SFU — fails to start at all in every environment (local dev, CI,
// and production) until that separate infra exists. That would violate this
// project's own ground rule ("preserve all existing functionality") for a
// feature that isn't even in the room-size range that needs it yet.
//
// Instead: `config.livekit` is `undefined` unless ALL THREE are set (see
// `buildLiveKitConfig` below); `src/media/mediaServerAdapter.ts`'s
// `selectMediaServerAdapter` treats that as "SFU not available in this
// environment" and keeps a room on mesh (with a warning log) even if its
// participant count would otherwise justify cutting over — never a crash,
// mirroring this file's existing "readiness only, no cluster/replica exists
// yet" pattern for DATABASE_READ_URL / REDIS_CLUSTER_MODE.
// -----------------------------------------------------------------------------

export interface LiveKitConfig {
  /** e.g. wss://livekit.<internal-domain> — the URL clients use to connect directly to the self-hosted LiveKit server (see mediaServerAdapter.ts). Never localhost in production; see CLAUDE.md. */
  url: string;
  /** LiveKit API key — used server-side only, to mint scoped participant access tokens (src/media/mediaServerAdapter.ts) and to verify webhook signatures (src/livekitWebhook.ts). Not a secret by itself (it's the public half), but sourced the same way as apiSecret for operational simplicity. */
  apiKey: string;
  /** LiveKit API secret. SECRET — same handling rules as DATABASE_URL/REDIS_URL: sourced from AWS Secrets Manager / SSM Parameter Store at the ECS task-definition level in production, never hardcoded, never logged. */
  apiSecret: string;
}

// -----------------------------------------------------------------------------
// Fix: real S3 cleanup on hard-delete (src/services/s3Client.ts).
//
// CAVEAT, stated plainly rather than silently overclaimed: this repo has
// NO real S3/presigned-upload infrastructure anywhere as of this fix —
// confirmed by grep before writing this (see e.g.
// migrations/1733300000000_pulse-posts.cjs's own doc comment: "Media
// handling is explicitly OUT OF SCOPE... there is no S3/presigned-upload
// infrastructure anywhere in this repo today"). `media_url`/`video_url`/
// `thumbnail_url` today accept ANY plain-text URL a client already has —
// including non-S3 placeholder URLs (e.g. picsum) used during development.
// This config, and the deletion code that consumes it, are therefore
// necessarily WRITTEN AGAINST A DESIGN, not verified end-to-end against a
// real bucket — see s3Client.ts's own module doc comment for exactly what
// this means for the code below and what must be re-checked once a real
// (or LocalStack-emulated) bucket exists.
//
// Same optional-triple pattern as LiveKitConfig above, for the identical
// reason: making these required would fail this ENTIRE service to start
// (every feature, not just the four hard-delete paths this fix touches)
// in every environment until real S3 infra is provisioned — a strictly
// worse outcome than gracefully no-op'ing S3 cleanup with a loud log line
// (see s3Client.ts's deleteS3Object doc comment for the exact fail-loud-
// but-don't-crash behavior this enables).
// -----------------------------------------------------------------------------

export interface S3Config {
  /** Bucket that owns this app's uploaded media — never hardcoded, always from S3_BUCKET_NAME. */
  bucketName: string;
  /** AWS region the bucket lives in (S3_REGION) — deliberately a SEPARATE env var from COGNITO_REGION/JwtConfig.region; nothing requires the two to be the same region, and conflating them would be a real, if easy-to-miss, coupling bug. */
  region: string;
  /**
   * Optional public/CDN base URL (e.g. a CloudFront distribution or a
   * virtual-hosted S3 URL prefix) that `media_url`/`video_url`/
   * `thumbnail_url` values are expected to start with when they DO point
   * at this app's own bucket — see s3Client.ts's extractS3KeyFromUrl for
   * how this is used to distinguish "our own uploaded media" from an
   * arbitrary external URL (which is never a deletion target). When unset,
   * key extraction falls back to matching the standard S3 virtual-hosted
   * URL shape (`https://{bucket}.s3.{region}.amazonaws.com/{key}`)
   * directly.
   */
  publicBaseUrl: string | undefined;
}

// -----------------------------------------------------------------------------
// Feature: real media upload backend — POST /media/presigned-url
// (src/mediaRegistry.ts, src/services/s3PresignedUrlService.ts). Reuses
// `S3Config` above unchanged (same S3_BUCKET_NAME/S3_REGION/
// S3_PUBLIC_BASE_URL env vars, same optional-until-both-set semantics) —
// deliberately NOT a second S3 configuration.
//
// `presign` is sized higher than most single-purpose write buckets in this
// file (e.g. ContentRateLimitConfig's `write`, 20/60s) — a single chat
// message can carry several attachments, and this route is called once per
// upload attempt, not once per user action, so it needs more headroom.
//
// Connect real-features pass: `gifSearch` (GET /media/gif-search) is
// deliberately this file's most generous read bucket — this task's own
// instruction is that it fires on every keystroke-debounced search
// character, not once per discrete user action the way `presign` is.
// `trendingSongs` (GET /media/trending-songs) is a plain page-view-
// frequency read (a small curated catalog fetched once per Connect
// composer open), matching CalendarRateLimitConfig's own `read` magnitude.
// -----------------------------------------------------------------------------
export interface MediaRateLimitConfig {
  presign: RateLimitRule;
  gifSearch: RateLimitRule;
  trendingSongs: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Feature: Connect real-features pass — Giphy proxy (src/mediaRegistry.ts,
// src/services/giphyClient.ts). Deliberately OPTIONAL, same
// optional-with-graceful-degradation pattern as LiveKitConfig/S3Config/
// WebauthnConfig above, NOT required-at-startup like RazorpayConfig: unlike
// payments, there is no "this feature must always work or the whole
// service is broken" case for GIF search — a client with no configured
// Giphy key in this environment should get a clear 503 from just that one
// route, not fail this entire signaling service to start. `apiKey` is a
// SECRET (Giphy issues per-app API keys) — sourced from AWS Secrets
// Manager / SSM Parameter Store in production, never hardcoded, never
// logged, same handling rules as every other credential in this repo.
// -----------------------------------------------------------------------------
export interface GiphyConfig {
  apiKey: string;
}

// -----------------------------------------------------------------------------
// Feature: Connect real-features pass — Game Challenge delivery
// (src/gameChallengesRegistry.ts). `create` (10/60s) matches
// VeilInvitesRateLimitConfig's own `create` magnitude — an infrequent,
// deliberate action, same reasoning. `manage` (30/60s, covering
// accept/decline/list) matches VeilInvitesRateLimitConfig's own `manage`
// magnitude.
// -----------------------------------------------------------------------------
export interface GameChallengesRateLimitConfig {
  create: RateLimitRule;
  manage: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Feature: real score persistence for Discover's solo games
// (src/gamesRegistry.ts, src/services/gamesService.ts). `start` (20/60s)
// is a bit looser than GameChallengesRateLimitConfig's own `create`
// magnitude — starting a game session is a much lower-consequence,
// higher-frequency action than sending a challenge (every real play
// session needs one, and a player might reasonably retry a few times in
// a row). `submit` (20/60s) matches `start`'s own magnitude — one
// submission per session, so the two buckets naturally track each other
// under legitimate use. `read` (30/60s, shared by both the leaderboard
// and my-best routes — same "one shared bucket per requester for the
// same page-view-frequency profile" reasoning `WorldPostsRateLimitConfig`'s
// own `interact` bucket already established) matches
// `CreatorRatingsRateLimitConfig`'s own `read` magnitude.
// -----------------------------------------------------------------------------
export interface GamesRateLimitConfig {
  start: RateLimitRule;
  submit: RateLimitRule;
  read: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Feature: real score persistence for Discover's solo games — the coin/
// Pulse Score reward formula. Root cause: Discover's own UI already
// promises "500-50,000 coins per game" with zero real payout behind it
// (confirmed by grep before this task — no creditCoins call anywhere
// wired to a game). This replaces that fake promise with a real, modest,
// score-scaled one instead of trying to hit the same fabricated range,
// which had no basis to begin with.
//
// `coinsPerPoint`/`maxCoinsPerSession` together define the formula
// gamesService.ts's `submitScore` actually applies:
// `min(score * coinsPerPoint, maxCoinsPerSession)` — linear in score, but
// capped so a sanity-ceiling-adjacent score (see
// gamesSchemas.ts's SCORE_SANITY_CEILING) can't mint an implausibly large
// payout even though it passed the basic anti-cheat check. All three
// values are plain env-tunable integers (not a JSON catalog like
// CoinPackDefinition above) since the formula is a single shared shape
// across both game types, not a per-type price list.
//
// `pulseScorePoints` is the flat Pulse Score award per genuine score
// submission (see userStatsService.ts's PulseScoreReason — Daily
// Missions/Pulse Score was always meant to reward real gameplay, per
// this task's own framing) — deliberately small and flat, matching that
// file's own established "point values are small, exact numbers matter
// less than having a real, auditable, non-arbitrary system" posture,
// rather than also scaling with score (a second scaled reward on top of
// the coin payout would double-reward the same submission).
// -----------------------------------------------------------------------------
export interface GamesRewardConfig {
  coinsPerPoint: number;
  maxCoinsPerSession: number;
  pulseScorePoints: number;
  /** Low round 9 (GAM-D01): a level game pays a fixed reward per level, shown before playing: base + step x (level - 1), capped at maxCoinsPerSession. */
  levelRewardBase: number;
  levelRewardStep: number;
  /** Awaaz Uchhal (10,000 levels): the most coins its levels pay one player in one India day. Env GAMES_AWAAZ_DAILY_COIN_LIMIT, default 2,000. */
  awaazDailyCoinLimit: number;
  /** Vanara Veer (10,000 levels): the most coins its levels pay one player in one India day. Env GAMES_VANARA_DAILY_COIN_LIMIT, default 2,000. */
  vanaraDailyCoinLimit: number;
  /** Mitti (10,000 seasons): the most coins its seasons pay one player in one India day. Env GAMES_MITTI_DAILY_COIN_LIMIT, default 2,000. */
  mittiDailyCoinLimit: number;
  /** Swayamvar Teer (10,000 levels): the most coins its levels pay one player in one India day. Env GAMES_TEER_DAILY_COIN_LIMIT, default 2,000. */
  teerDailyCoinLimit: number;
  /** Vikram aur Betaal: the most coins the daily riddle, the weekly riddle and the puzzle path pay one player in one India day. Env GAMES_BETAAL_DAILY_COIN_LIMIT, default 1,000. */
  betaalDailyCoinLimit: number;
  /** Vanik (trading game, 10,000 scenarios): the most coins its solo scenarios pay one player in one India day. Games with friends pay no coins. Env GAMES_VANIK_DAILY_COIN_LIMIT, default 2,000. */
  vanikDailyCoinLimit: number;
  /** UPI Scam Buster (10,000 rounds): the most coins its solo rounds pay one player in one India day. Family challenges pay no coins. Env GAMES_SCAM_DAILY_COIN_LIMIT, default 2,000. */
  scamDailyCoinLimit: number;
  /** Gully Cricket Super Over (10,000 overs): the most coins its solo overs pay one player in one India day. Friend challenges pay no coins. Env GAMES_GULLY_DAILY_COIN_LIMIT, default 2,000. */
  gullyDailyCoinLimit: number;
  /** Dharmakshetra (10,000 levels): the most coins its solo levels pay one player in one India day. Env GAMES_DHARMA_DAILY_COIN_LIMIT, default 2,000. */
  dharmaDailyCoinLimit: number;
  /** Sanjeevani: Bharat Reborn (10,000 missions): the most coins its solo missions pay one player in one India day. Env GAMES_SANJ_DAILY_COIN_LIMIT, default 2,000. */
  sanjDailyCoinLimit: number;
  /** India Unbound (10,000 cases): the most coins its solo cases pay one player in one India day. Env GAMES_UNBOUND_DAILY_COIN_LIMIT, default 2,000. */
  unboundDailyCoinLimit: number;
  /** Shaadi Plate Stack: the most coins its solo plates pay one player in one India day. Env GAMES_PLATE_DAILY_COIN_LIMIT, default 2,000. */
  plateDailyCoinLimit: number;
  /** Shaadi Plate Stack: coins for the first checked win of the daily plate (inside the daily limit). Env GAMES_PLATE_DAILY_PLATE_COINS, default 120. */
  plateDailyPlateCoins: number;
  /** Local Train Rush: the most coins its solo stations pay one player in one India day. Env GAMES_TRAIN_DAILY_COIN_LIMIT, default 2,000. */
  trainDailyCoinLimit: number;
  /** Bullet Train Sprint: the most coins its solo levels pay one player in one India day. Env GAMES_BULLET_DAILY_COIN_LIMIT, default 2,000. */
  bulletDailyCoinLimit: number;
  /** Ghat Road Rider: the most coins its solo levels pay one player in one India day. Env GAMES_RIDE_DAILY_COIN_LIMIT, default 2,000. */
  rideDailyCoinLimit: number;
  /** Auto Wala: the most coins its solo levels pay one player in one India day. Env GAMES_AUTO_DAILY_COIN_LIMIT, default 2,000. */
  autoDailyCoinLimit: number;
  /** Gaadi Park Karo: the most coins its solo levels pay one player in one India day. Env GAMES_PARK_DAILY_COIN_LIMIT, default 2,000. */
  parkDailyCoinLimit: number;
  /** Chai Tapri Tycoon: the most coins its solo levels pay one player in one India day. Env GAMES_CHAI_DAILY_COIN_LIMIT, default 2,000. */
  chaiDailyCoinLimit: number;
  /** Indus Seal Decoder: the most coins its solo levels pay one player in one India day. Env GAMES_INDUS_DAILY_COIN_LIMIT, default 2,000. */
  indusDailyCoinLimit: number;
  /** Gaganyaan Docking: the most coins its solo levels pay one player in one India day. Env GAMES_DOCK_DAILY_COIN_LIMIT, default 2,000. */
  dockDailyCoinLimit: number;
  /** Chandrayaan Rover Run: the most coins its solo levels pay one player in one India day. Env GAMES_ROVER_DAILY_COIN_LIMIT, default 2,000. */
  roverDailyCoinLimit: number;
  /** Bharat 2047 City Builder: the most coins its solo levels pay one player in one India day. Env GAMES_CITY_DAILY_COIN_LIMIT, default 2,000. */
  cityDailyCoinLimit: number;
  /** Local Train Rush: coins for the first checked win of the daily rush (inside the daily limit). Env GAMES_TRAIN_DAILY_RUSH_COINS, default 120. */
  trainDailyRushCoins: number;
  /** coins for the first won Bullet Train Sprint daily line of the day, inside its daily limit. Env GAMES_BULLET_DAILY_LINE_COINS, default 120. */
  bulletDailyLineCoins: number;
  /** coins for the first won Ghat Road Rider daily ride of the day, inside its daily limit. Env GAMES_RIDE_DAILY_RIDE_COINS, default 120. */
  rideDailyRideCoins: number;
  /** coins for the first won Auto Wala daily shift of the day, inside its daily limit. Env GAMES_AUTO_DAILY_SHIFT_COINS, default 120. */
  autoDailyShiftCoins: number;
  /** coins for the first won Gaadi Park Karo daily spot of the day, inside its daily limit. Env GAMES_PARK_DAILY_SPOT_COINS, default 120. */
  parkDailySpotCoins: number;
  /** coins for the first won Chai Tapri Tycoon daily rush of the day, inside its daily limit. Env GAMES_CHAI_DAILY_RUSH_COINS, default 120. */
  chaiDailyRushCoins: number;
  /** coins for the first solved Indus Seal Decoder daily puzzle of the day, inside its daily limit. Env GAMES_INDUS_DAILY_PUZZLE_COINS, default 120. */
  indusDailyPuzzleCoins: number;
  /** coins for the first Gaganyaan Docking daily docking of the day, inside its daily limit. Env GAMES_DOCK_DAILY_DOCKING_COINS, default 120. */
  dockDailyDockingCoins: number;
  /** coins for the first Chandrayaan Rover Run daily drive of the day, inside its daily limit. Env GAMES_ROVER_DAILY_DRIVE_COINS, default 120. */
  roverDailyDriveCoins: number;
  /** coins for the first Bharat 2047 City Builder daily city of the day, inside its daily limit. Env GAMES_CITY_DAILY_CITY_COINS, default 120. */
  cityDailyCityCoins: number;
  /** coins for the first closed daily case of the day (round 19) */
  unboundDailyCaseCoins: number;
  /** coins for the first closed weekly city challenge of the week (round 19) */
  unboundWeeklyCoins: number;
  /** Coins for the first Chakravyuha break of the day (within Dharmakshetra's daily limit). Env GAMES_DHARMA_CHAKRA_COINS. */
  dharmaChakraCoins: number;
  /** Coins for the first won Sanjeevani daily outbreak of the day (within Sanjeevani's daily limit). Env GAMES_SANJ_OUTBREAK_COINS. */
  sanjOutbreakCoins: number;
  /** Vikram aur Betaal: coins for answering the daily riddle right, before the streak bonus. Env GAMES_BETAAL_RIDDLE_COINS, default 50. */
  betaalRiddleCoins: number;
  /** Vikram aur Betaal: the India date (YYYY-MM-DD) of riddle number 1. The bank runs in order from that day. Env BETAAL_START_DATE, default 2027-01-01. */
  betaalStartDate: string;
  /**
   * Mitti's Kheti Pathshala lessons are farming advice, so each one stays
   * hidden until an agriculture expert has checked it. Env
   * MITTI_LESSONS_CHECKED: lesson ids the expert has checked, comma-separated
   * ("all" = every lesson). Env MITTI_LESSONS_SHOW_DRAFTS: show unchecked
   * lessons too, marked "draft" (default true outside production, false in
   * production).
   */
  mittiLessonsChecked: string[];
  mittiLessonsShowDrafts: boolean;
  /**
   * Dharmakshetra's story text (still scenes, the Gita scene and the Kaurava
   * roster) is a draft until a Mahabharata scholar checks it, so it stays
   * hidden until then. Env DHARMA_STORY_CHECKED: scene ids the scholar has
   * checked, comma-separated ("all" = everything). Env
   * DHARMA_STORY_SHOW_DRAFTS: show unchecked text too, marked "draft"
   * (default true outside production, false in production). Trial levels
   * are not affected.
   */
  dharmaStoryChecked: string[];
  dharmaStoryShowDrafts: boolean;
  /**
   * Indus Seal Decoder's city stories and history notes are drafts until an
   * archaeologist checks them, so they stay hidden until then. Env
   * INDUS_NOTES_CHECKED: checked note ids, comma-separated ("all" =
   * everything). Env INDUS_NOTES_SHOW_DRAFTS: show unchecked notes too,
   * marked "draft" (default true outside production, false in production).
   * Puzzles are not affected.
   */
  indusNotesChecked: string[];
  indusNotesShowDrafts: boolean;
  spaceNotesChecked: string[];
  spaceNotesShowDrafts: boolean;
}

// -----------------------------------------------------------------------------
// Feature: real, server-authoritative multiplayer for Discover's "2 Player"
// games (Tic Tac Toe, Snakes & Ladders, Quiz Battle) —
// src/multiplayerGamesRegistry.ts, src/services/multiplayerGamesService.ts.
// Deliberately a SEPARATE config surface from GamesRateLimitConfig/
// GamesRewardConfig above (those cover the solo, session-token-gated
// games) — this is a different subsystem with different route shapes and
// a different abuse profile.
//
// `queue` (20/60s) covers POST/DELETE /multiplayer/:gameType/queue and GET
// /multiplayer/queue-status — matches GamesRateLimitConfig's own `start`
// magnitude, the closest analog (a legitimately-frequent, low-consequence
// matchmaking action a player might retry a few times).
// `move` (30/60s) is DELIBERATELY the tightest per-action bucket in this
// config, per this task's own explicit instruction that moves must not be
// spammable — a real player's moves are inherently paced by human
// reaction time and the other player's turn, so even 30/60s is generous
// headroom over legitimate play while still bounding a scripted flood
// attempting to force state-version races.
// `manage` (30/60s) covers GET /multiplayer/rooms/:roomId, POST
// /multiplayer/rooms/:roomId/forfeit, and POST
// /multiplayer/from-challenge/:challengeId — same "one shared bucket per
// requester for a page-view/lifecycle-action profile" reasoning this
// repo's other `manage` buckets already use.
// -----------------------------------------------------------------------------
export interface MultiplayerRateLimitConfig {
  queue: RateLimitRule;
  move: RateLimitRule;
  manage: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Real multiplayer's coin/Pulse Score reward formula. Reuses
// userStatsService.ts's EXISTING "game_played" PulseScoreReason (added for
// the solo-game score-persistence pass) rather than inventing a second
// reason — real multiplayer play is still real gameplay, and this repo's
// own established posture (see PulseScoreReason's doc comment) is that
// exact point values matter less than having one real, auditable system,
// not a proliferation of near-identical reasons.
//
// `coinsForWin`/`pulseScorePoints` are flat, not score-scaled (unlike
// GamesRewardConfig's solo-game formula, which scales with a numeric
// score) — a multiplayer match's outcome is binary (win/lose/draw), so
// there is no per-point quantity to scale against. `coinsForDraw` is a
// smaller, real consolation amount, per this task's own explicit
// invitation to make that call — matching the informal reward-philosophy
// precedent GamesRewardConfig's own doc comment already set ("a real,
// modest ... reward ... not trying to hit [a] fabricated range"): a draw
// still means two people played a real match end-to-end, which is worth
// something, just less than a win. A forfeit awards the REMAINING player
// the full `coinsForWin` amount (see multiplayerGamesService.ts's
// forfeitRoom) — the forfeiting player gets nothing, same "no reward for
// quitting" posture implied by treating a forfeit as an ordinary loss for
// the forfeiter, not a special case.
// -----------------------------------------------------------------------------
export interface MultiplayerRewardConfig {
  coinsForWin: number;
  coinsForDraw: number;
  pulseScorePoints: number;
}

// -----------------------------------------------------------------------------
// Quiz Battle's fixed round timing/scoring knobs (Discover multiplayer,
// src/services/multiplayerQuizBattleEngine.ts). This app has no existing
// quiz question bank anywhere (confirmed by grep before this task) —
// that file's own QUESTION_BANK is a small, new, fixed trivia set for
// this pass; these three values govern how a round plays, not the
// questions themselves. The Snakes & Ladders board layout is similarly
// fixed in code, not env-configurable — see
// multiplayerSnakesLaddersEngine.ts's own doc comment for why a board
// genuinely doesn't need to be a runtime knob the way these timing/
// scoring values do.
// -----------------------------------------------------------------------------
export interface QuizBattleConfig {
  questionsPerRoom: number;
  roundDurationSeconds: number;
  pointsPerCorrectAnswer: number;
}

// -----------------------------------------------------------------------------
// Phase 17A — real Promote/Ads backend (src/promoteRegistry.ts,
// src/services/promoteService.ts). Root cause: Promote was 100% mock
// before this task — see that file's module doc comment and this
// migration's own doc comment (1736400000000_promote-ad-campaigns.cjs)
// for the full "what main-app actually calls today" audit.
//
// Every literal enum below is confirmed against main-app's real
// `src/lib/mock/monetizationMockData.ts`, not guessed — see the migration
// doc comment for the specific corrections this made to this task's own
// illustrative field list (format/reach_scope/goal all differ from what
// was assumed).
// -----------------------------------------------------------------------------
export const AD_FORMATS = ["video", "post", "story", "carousel"] as const;
export type AdFormat = (typeof AD_FORMATS)[number];

export const AD_REACH_SCOPES = ["radius", "city", "state", "country", "worldwide"] as const;
export type AdReachScope = (typeof AD_REACH_SCOPES)[number];

export const AD_GOALS = ["clicks", "calls", "whatsapp", "followers", "boost"] as const;
export type AdGoal = (typeof AD_GOALS)[number];

export const AD_GENDERS = ["all", "male", "female"] as const;
export type AdGender = (typeof AD_GENDERS)[number];

export const AD_DEVICE_TARGETS = ["all", "android", "ios"] as const;
export type AdDeviceTarget = (typeof AD_DEVICE_TARGETS)[number];

export const AD_CAMPAIGN_STATUSES = ["pending_payment", "pending_start", "active", "paused", "completed", "cancelled"] as const;
export type AdCampaignStatus = (typeof AD_CAMPAIGN_STATUSES)[number];

/**
 * Phase 17B — the real feed/story surfaces a campaign's ad can be injected
 * into. See promoteService.ts's PLACEMENT_TO_FORMATS doc comment for how
 * each placement maps to a subset of AD_FORMATS, and why (confirmed
 * against main-app's real ad-format naming — 'post' format is informally
 * branded "Pulse Ad," 'story' format "Spark Ad").
 */
export const AD_PLACEMENTS = ["pulse_feed", "spark_stories"] as const;
export type AdPlacement = (typeof AD_PLACEMENTS)[number];

/**
 * Flat-rate pricing — confirmed against main-app's real
 * `SCOPE_PRICE_PER_DAY`/`DURATION_MULTIPLIER`/`computeAdCost` (this app
 * deliberately has no auction/CPM/CPC system; see that file's own doc
 * comment: "Flat-rate pricing per day for each reach scope — no auction,
 * no CPM/CPC"). `scopePricePerDayPaise` mirrors that constant exactly (in
 * paise, not rupees, to match this repo's existing money convention —
 * `payment_orders.amount` is always paise). `durationMultiplier(days)`
 * mirrors `computeAdCost`'s exact fallback behavior: a known day count
 * (1/3/7/14 by default) uses its configured bulk-day multiplier (a slight
 * discount vs. paying the per-day rate every day); an unlisted day count
 * falls back to linear (`days * pricePerDay`), never rejected.
 *
 * Both tables are env-overridable JSON (`AD_PRICE_PER_DAY_JSON`/
 * `AD_DURATION_MULTIPLIERS_JSON`) rather than hardcoded-only, matching
 * this repo's established `CoinPackDefinition`/`DEFAULT_COIN_PACKS`
 * convention above — a real pricing change should not require a code
 * change/redeploy. `gstPercent` (18, matching `PromoteScreen.tsx`'s own
 * `Math.round(total * 0.18)`) is a single env-tunable number
 * (`AD_GST_PERCENT`), not JSON — it's one value, not a catalog.
 */
export interface AdPricingConfig {
  scopePricePerDayPaise: Record<AdReachScope, number>;
  durationMultipliers: Record<number, number>;
  gstPercent: number;
}

/**
 * `eligibility` (GET /promote/eligibility, main-app's one existing real
 * call site — see promoteService.ts's checkEligibility doc comment for
 * why this is a content-published check, not a real `isCreator`/role flag
 * — none exists anywhere in this repo's schema) and `estimate` (POST
 * /promote/estimate-reach + POST /promote/calculate-cost, same
 * page-view/quote-frequency profile as a targeting-step UI recomputing on
 * every filter tweak) are both generous read buckets — matches
 * `CreatorAnalyticsRateLimitConfig`'s own `read` magnitude. `campaignCreate`
 * (POST /ad-campaigns) matches `WorldsRateLimitConfig`'s own `create`
 * magnitude (10/60s) — an infrequent, deliberate action. `campaignManage`
 * (GET /ad-campaigns, POST /ad-campaigns/:id/{pay,pause,resume}) matches
 * this file's usual `manage` magnitude (30/60s) — one shared bucket per
 * requester, same "same abuse profile" reasoning as every other
 * multi-action REST resource in this repo.
 */
export interface PromoteRateLimitConfig {
  eligibility: RateLimitRule;
  estimate: RateLimitRule;
  campaignCreate: RateLimitRule;
  campaignManage: RateLimitRule;
  /**
   * Phase 17B: POST /ad-campaigns/:id/click. Deliberately its OWN, tighter
   * bucket rather than reusing campaignManage — the caller here is a
   * VIEWER clicking someone else's ad, not the campaign owner managing
   * their own campaign, so this needs a viewer-keyed abuse profile. The
   * real anti-inflation control against a single user padding a creator's
   * own CTR stats is the separate, shorter dedup window in
   * adClickDedupWindowMs (see recordAdClick's doc comment) — this bucket
   * only protects against raw request-flooding, not a legitimately
   * repeated click.
   */
  click: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Phase 17B — real ad delivery (impressions/clicks/frequency capping/
// scheduled expiry). This app's ad pricing is flat-rate, paid upfront for a
// fixed reach-scope + duration (AdPricingConfig above) — there is no
// per-impression "spend" to deplete the way a CPM/CPC auction system would
// have, so nothing here ever decrements a campaign's budget; impressions/
// clicks are tracked purely as real performance metrics
// (GET /ad-campaigns/:id/dashboard) and a real per-user/per-campaign
// frequency cap, never as a billing signal.
//
// `insertAfterOrganicItems` — how many real, organic feed items appear
// before an eligible ad is spliced in. Confirmed by reading main-app's real
// source before picking a default, not guessed: neither the Pulse feed
// (PulseScreen.tsx) nor Discover/Spark stories render any ad/"Sponsored"
// card anywhere today — the ONLY place the word "Sponsored" appears
// anywhere in main-app is StepCreative.tsx's own ad-creation PREVIEW card
// (a mockup of what the ad will look like, shown only to the campaign's
// own creator while building it, never in a real viewer's actual feed).
// There is therefore no existing UI convention to match, and this default
// (5) is this task's own reasonable, documented choice — see
// selectAdForUser's doc comment (src/services/promoteService.ts) for how
// it's applied (only on a feed request's first page).
//
// `adClickDedupWindowMs` — a real click on the SAME campaign by the SAME
// viewer within this rolling window counts as a duplicate (not recorded
// again) — a simple, documented anti-inflation guard against a single user
// rapid-tapping an ad to pad its own CTR, distinct from `click`'s
// rate-limit bucket above (which only guards against raw request
// flooding, not a legitimately-delivered repeat click). Default 1 hour —
// short enough that a genuinely renewed interest in an ad (a different
// browsing session, hours or days later) still counts as a new click, long
// enough that a burst of same-session double-taps doesn't inflate CTR.
//
// `adCampaignExpiryJobIntervalMs`/`JitterMs` — same simple in-process
// daily-interval-plus-randomized-jitter scheduling pattern as
// `calendarReminderJobIntervalMs`/`dataRetentionJobIntervalMs` (see those
// doc comments for the full reasoning, not repeated here) — this job only
// needs to notice a `start_date`/`end_date` (calendar-date granularity)
// has arrived, so a daily cadence is correct, not a real-time one.
// -----------------------------------------------------------------------------
export interface AdFeedInjectionConfig {
  insertAfterOrganicItems: number;
}

// -----------------------------------------------------------------------------
// Worlds Voice Rooms REST layer (src/worldVoiceRegistry.ts) — a thin
// discovery/session-lifecycle surface over the pre-existing, already-real
// WS/LiveKit voice-room system (see src/services/worldVoiceService.ts's
// module doc comment). This config does NOT introduce a second LiveKit
// configuration — every route consults the SAME config.livekit
// (LiveKitConfig above) that the WS join path already uses; these are only
// HTTP-route-level request-rate buckets, same shape as every other
// REST feature's rate-limit config in this file. `create` (10/60s) matches
// WorldsRateLimitConfig's/GroupChatRateLimitConfig's own `create`
// magnitude — starting a voice-room session is an infrequent, deliberate
// action, same reasoning. `manage` (30/60s, covering active-lookup/join/
// leave/end/mute/promote) matches those same configs' own `manage`
// magnitude — one shared bucket per requester is enough, same "same abuse
// profile" reasoning already established for every other multi-action
// REST resource in this repo.
// -----------------------------------------------------------------------------
export interface WorldVoiceRateLimitConfig {
  create: RateLimitRule;
  manage: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Feature: real Web Push (src/pushSubscriptionsRegistry.ts,
// src/services/webPushService.ts, src/services/webPushClient.ts) — browser
// push notifications that reach a user even with the app/tab fully closed,
// closing the one gap the notifications completeness pass's own module
// doc comment (src/services/notificationsService.ts) explicitly left open
// ("this only reaches a client with a currently-open WebSocket
// connection... true background push is a separate, later phase").
//
// Same optional-with-graceful-degradation pattern as LiveKitConfig/
// S3Config/WebauthnConfig/GiphyConfig above, NOT required-at-startup like
// RazorpayConfig: there is no confirmed real VAPID keypair generated for
// this project yet (see the env schema's VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY
// doc comment below for the one-time keygen command), and Web Push has an
// obvious, honest "not configured in this environment" state (routes 503,
// createNotification's push step silently no-ops) that doesn't require
// failing the WHOLE signaling service to start — every other feature
// (chat, presence, calls, the existing row-plus-WS-push notification path)
// keeps working completely unaffected.
//
// `publicKey` is NOT secret — it's sent to the client so the browser can
// call `PushManager.subscribe({applicationServerKey: publicKey})` — but is
// still sourced from env, never hardcoded, so rotating it (e.g. after a
// suspected leak of the PRIVATE key, which would force rotating both
// halves of the pair together) never requires a code change/redeploy.
// `privateKey` IS a secret — sourced from AWS Secrets Manager / SSM
// Parameter Store in production, same handling rules as every other
// credential in this repo (RAZORPAY_KEY_SECRET, GIPHY_API_KEY, etc.).
// `subject` is the Web Push protocol's own required VAPID "contact" claim
// (a `mailto:` address or an `https://` URL a push service can use to
// reach the sender if a subscription is being abused) — `web-push`'s
// `setVapidDetails` rejects a missing/malformed one outright, so it's
// required alongside the two keys for this config to be considered "set"
// at all (see buildWebPushConfig's doc comment below).
// -----------------------------------------------------------------------------
export interface WebPushConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/**
 * Skrim Rail round 16: pushes to the Android and iOS apps through Firebase
 * Cloud Messaging (HTTP v1). Set all three from a Firebase service account
 * (Project settings → Service accounts → Generate new private key):
 * FCM_PROJECT_ID, FCM_CLIENT_EMAIL, FCM_PRIVATE_KEY (the "private_key" value;
 * literal \n in it are turned into line breaks). Unset = phone-app pushes off.
 */
export interface NativePushConfig {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

function buildNativePushConfig(): NativePushConfig | undefined {
  const projectId = process.env.FCM_PROJECT_ID?.trim();
  const clientEmail = process.env.FCM_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FCM_PRIVATE_KEY?.replace(/\\n/g, "\n").trim();
  if (!projectId || !clientEmail || !privateKey) return undefined;
  return { projectId, clientEmail, privateKey };
}

// -----------------------------------------------------------------------------
// Feature: real Web Push — POST/DELETE /push/subscribe, GET
// /push/subscriptions, GET /push/vapid-public-key
// (src/pushSubscriptionsRegistry.ts). Requester-keyed, same reasoning as
// every other authenticated-route bucket in this file. `subscribe` (20/60s)
// covers the two write actions (subscribe/unsubscribe) — a deliberate,
// infrequent action (once per device per browser install, or on service-
// worker/key rotation), matching PrivacySettingsRateLimitConfig's own
// `write` magnitude. `manage` (30/60s) covers the two read actions
// (the vapid-public-key fetch a client needs before it can even call
// `PushManager.subscribe`, and listing the caller's own registered
// devices) — a page-view/settings-read frequency profile, same magnitude
// as every other `manage`/`read` bucket in this file.
// -----------------------------------------------------------------------------
export interface PushSubscriptionsRateLimitConfig {
  subscribe: RateLimitRule;
  manage: RateLimitRule;
}

// -----------------------------------------------------------------------------
// Payments: Razorpay order creation (src/services/razorpayClient.ts) +
// server-side signature verification (src/paymentsRegistry.ts).
//
// Unlike LiveKitConfig above, these are REQUIRED (fail-fast at startup,
// same as DATABASE_URL/REDIS_URL) rather than optional-with-graceful-
// degradation: this task's whole purpose is to replace reliance on an
// unverifiable third payment backend with a real one, not to gate a
// not-yet-provisioned piece of separate infrastructure — there is no
// "payments disabled, rest of the service still works" fallback mode for
// a payments feature the way there is for the not-yet-deployed LiveKit SFU.
export interface RazorpayConfig {
  /** Razorpay account key id (public half — safe to also return to an authenticated caller so the client can initialize Razorpay's Checkout widget; see paymentsRegistry.ts's create-order response). */
  keyId: string;
  /** Razorpay account key secret. SECRET — same handling rules as DATABASE_URL/REDIS_URL/LIVEKIT_API_SECRET: sourced from AWS Secrets Manager / SSM Parameter Store at the ECS task-definition level in production, never hardcoded, never logged. Used to authenticate order-creation calls (HTTP Basic Auth) and to compute the HMAC-SHA256 payment signature (src/services/razorpayClient.ts). */
  keySecret: string;
}

// -----------------------------------------------------------------------------
// Feature: real WebAuthn biometric unlock for Veil (src/veilWebauthnRegistry.ts,
// src/services/veilWebauthnService.ts). This is a SEPARATE WebAuthn relying
// party from Cognito's own passkey login (Phase 8 parts 1/3,
// src/services/cognitoAdminService.ts's StartWebAuthnRegistration/
// CompleteWebAuthnRegistration) — that flow authenticates a FULL Cognito
// sign-in; this one is a local re-authentication gate for an
// already-signed-in session's Veil unlock, so it needs its OWN rpID/origin
// configuration, not Cognito's.
//
// Same optional-until-all-set pattern as LiveKitConfig/S3Config above, for
// the identical reason: WebAuthn is fundamentally origin-bound (rpID must
// exactly match — or be a registrable-domain suffix of — the real page
// origin a browser presents this to), and this repo has no confirmed real
// production origin/domain configured anywhere in its own code (main-app's
// actual deployed domain is out of this repo's knowledge). Making these
// required would fail this ENTIRE service to start, in every environment,
// until that real domain is known and configured — a strictly worse
// outcome than gracefully reporting "Veil WebAuthn not configured" (503)
// from just the handful of routes that need it, while every other feature
// in this service keeps working unaffected (see
// veilWebauthnService.ts's WebauthnNotConfiguredError /
// veilWebauthnRegistry.ts's handling of it).
// -----------------------------------------------------------------------------

export interface WebauthnConfig {
  /** Valid domain name (no scheme, no port) the WebAuthn ceremony is bound to — e.g. "skrimchat.com" or "localhost" for local dev. */
  rpId: string;
  /** User-visible "friendly" name shown in the browser's native passkey UI. */
  rpName: string;
  /** One or more exact page origins (scheme + host + port) this ceremony is allowed to have occurred on — e.g. "https://skrimchat.com". Comma-separated in WEBAUTHN_ORIGINS. */
  origins: string[];
}

// -----------------------------------------------------------------------------
// Top-level schema
// -----------------------------------------------------------------------------

const envSchema = z
  .object({
    PORT: z.string().optional(),
    NODE_ENV: z.string().optional(),
    ALLOWED_ORIGINS: z.string().optional(),
    // Round 11 (ADM-I05): user ids (comma-separated) allowed to read GET /admin/system. Empty = nobody.
    ADMIN_USER_IDS: z.string().optional(),
    // Jyotish Mitra round 2: who may write (editors) and approve (approvers) explanation texts. Empty = nobody.
    JYOTISH_EDITOR_USER_IDS: z.string().optional(),
    JYOTISH_APPROVER_USER_IDS: z.string().optional(),
    // Jyotish Mitra round 16: language codes (comma-separated) offered to users even before they reach the coverage bar.
    JYOTISH_LIVE_LANGUAGES: z.string().optional(),
    // Local test login (Docker on your own computer, no AWS) — see src/auth/localTestLogin.ts.
    LOCAL_TEST_LOGIN: z.string().optional(),
    LOCAL_TEST_LOGIN_KEY_FILE: z.string().optional(),

    // Legacy/HTTP key-registry rate limiting (Phase pre-1, unchanged).
    RATE_LIMIT_MAX_REQUESTS: z.string().optional(),
    RATE_LIMIT_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_KEY_LOOKUP_MAX: z.string().optional(),
    INBOX_ENABLED: z.string().optional(),
    INBOX_TTL_DAYS: z.string().optional(),
    INBOX_MAX_PER_DEVICE: z.string().optional(),
    RATE_LIMIT_INBOX_MAX: z.string().optional(),
    RATE_LIMIT_INBOX_WINDOW_MS: z.string().optional(),
    GROUP_MESSAGE_NOTIFY_COOLDOWN_SECONDS: z.string().optional(),
    RATE_LIMIT_KEY_LOOKUP_WINDOW_MS: z.string().optional(),
    // Fix round 4 (SYS-B03, TRM-B01)
    RATE_LIMIT_KEY_BUNDLE_PER_TARGET_MAX: z.string().optional(),
    RATE_LIMIT_KEY_BUNDLE_PER_TARGET_WINDOW_MS: z.string().optional(),
    MAX_STORED_ONE_TIME_PREKEYS: z.string().optional(),
    RATE_LIMIT_SIGN_OUT_MAX: z.string().optional(),
    RATE_LIMIT_SIGN_OUT_WINDOW_MS: z.string().optional(),

    // JWT / AWS Cognito
    COGNITO_REGION: z.string().min(1, "COGNITO_REGION is required"),
    COGNITO_USER_POOL_ID: z.string().min(1, "COGNITO_USER_POOL_ID is required"),
    COGNITO_APP_CLIENT_ID: z.string().min(1, "COGNITO_APP_CLIENT_ID is required"),
    JWT_CLOCK_TOLERANCE_SEC: z.string().optional(),

    // HTTP hardening
    HTTP_JSON_BODY_LIMIT: z.string().optional(),

    // WebSocket connection lifecycle / abuse protection
    WS_HEARTBEAT_INTERVAL_MS: z.string().optional(),
    WS_IDLE_TIMEOUT_MS: z.string().optional(),
    WS_MAX_PAYLOAD_BYTES: z.string().optional(),
    WS_MAX_CONNECTIONS_PER_USER: z.string().optional(),
    WS_MAX_RATE_LIMIT_VIOLATIONS: z.string().optional(),

    // Per-message-type WS rate limits (all optional; sane defaults apply)
    RATE_LIMIT_WS_CONNECT_MAX: z.string().optional(),
    RATE_LIMIT_WS_CONNECT_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_WS_CONNECT_IP_MAX: z.string().optional(),
    // Medium round 11 (TRM-B11): how many proxies (the ALB) sit in front of
    // this service. The real client IP is the X-Forwarded-For entry that
    // many places from the right; "0" means no proxy (use the socket).
    TRUSTED_PROXY_HOPS: z.string().optional(),
    RATE_LIMIT_WS_CONNECT_IP_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_WS_JOIN_MAX: z.string().optional(),
    RATE_LIMIT_WS_JOIN_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_WS_OFFER_MAX: z.string().optional(),
    RATE_LIMIT_WS_OFFER_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_WS_ANSWER_MAX: z.string().optional(),
    RATE_LIMIT_WS_ANSWER_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_WS_CANDIDATE_MAX: z.string().optional(),
    RATE_LIMIT_WS_CANDIDATE_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_WS_CHAT_MAX: z.string().optional(),
    RATE_LIMIT_WS_CHAT_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_WS_RECEIPT_MAX: z.string().optional(),
    RATE_LIMIT_WS_RECEIPT_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_WS_REACTION_MAX: z.string().optional(),
    RATE_LIMIT_WS_REACTION_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_WS_HEARTBEAT_MAX: z.string().optional(),
    RATE_LIMIT_WS_HEARTBEAT_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_WS_TASK_MAX: z.string().optional(),
    RATE_LIMIT_WS_TASK_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_WS_PRESENCE_MAX: z.string().optional(),
    RATE_LIMIT_WS_PRESENCE_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_WS_GROUP_CHAT_MAX: z.string().optional(),
    RATE_LIMIT_WS_GROUP_CHAT_WINDOW_MS: z.string().optional(),

    // Room authorization: if false (default true), missing `rooms` claims on
    // a JWT are treated as "authorized for any room" for backward
    // compatibility with tokens minted before this phase. Set to
    // ENFORCE_ROOM_CLAIM=true once all issued tokens carry a `rooms` claim.
    ENFORCE_ROOM_CLAIM: z.string().optional(),

    // Phase 6b: Postgres connection string. Required. This is a SECRET (it
    // embeds the DB password) — never hardcoded here or in .env committed to
    // the repo. At the ECS level this must be injected from Secrets Manager
    // / SSM Parameter Store into the task's environment; locally it comes
    // from a git-ignored .env file (see docker-compose.yml for local dev).
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),

    // Phase 6c: Redis connection string. Required — shared room/session
    // state, cross-instance pub/sub relay, and rate-limit counters all
    // depend on it (see src/redis/). Same secret-handling rules as
    // DATABASE_URL above: never hardcoded, sourced from Secrets Manager /
    // SSM at the ECS level in production.
    REDIS_URL: z.string().min(1, "REDIS_URL is required"),

    // Signaling Phase 2: TTL (seconds) applied to a room's Redis
    // membership hash (`room:{roomId}:members`) on every write, and
    // refreshed on join/leave/relay activity — a safety net so a room
    // orphaned by a crashed instance (no clean leave) self-cleans instead
    // of persisting in Redis forever. Optional; defaults to 86400 (24h).
    ROOM_TTL_SECONDS: z.string().optional(),

    // Signaling Phase 3a: how long a client should ring before giving up
    // and sending "call-timeout" — see config.ts's `callRingTimeoutMs` doc
    // comment for why this is currently a CLIENT-side policy value only
    // (this server doesn't track pending-call state yet, so there's no
    // server-side timer to configure). Optional; defaults to 45000 (45s).
    CALL_RING_TIMEOUT_MS: z.string().optional(),

    // Signaling Phase 4: how long a "reaction-burst" aggregation window
    // lasts (milliseconds) before this server flushes the accumulated
    // per-emoji counts as one broadcast — see server.ts's
    // handleReactionBurst. Optional; defaults to 1000 (1s).
    REACTION_AGGREGATION_WINDOW_MS: z.string().optional(),

    // Signaling Phase 4: upper bound on a stream's configurable
    // slow_mode_seconds (server.ts's "set-slow-mode" handler rejects any
    // value above this). Optional; defaults to 300 (5 minutes).
    CHAT_SLOW_MODE_MAX_SECONDS: z.string().optional(),

    // Signaling Phase 5: observability. See README.md's "Signaling Phase
    // 5" section for the full logging/metrics/tracing strategy.
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).optional(),
    METRICS_ENABLED: z.string().optional(),
    /** SYS-B02: shared secret a scraper sends as "Authorization: Bearer <token>" for /metrics. */
    METRICS_TOKEN: z.string().min(16).optional(),
    TRACING_ENABLED: z.string().optional(),
    OTEL_EXPORTER_OTLP_ENDPOINT: z.string().optional(),
    OTEL_SERVICE_NAME: z.string().optional(),

    // Signaling Phase 6 (performance pass): explicit, tunable pg Pool
    // sizing — see db/pool.ts's doc comment for why `pg`'s own default
    // (max: 10) was reviewed and judged undersized for this app's actual
    // concurrency profile.
    DATABASE_POOL_MAX: z.string().optional(),
    DATABASE_POOL_IDLE_TIMEOUT_MS: z.string().optional(),
    DATABASE_POOL_CONNECTION_TIMEOUT_MS: z.string().optional(),

    // Signaling Phase 6: read-replica readiness only — no replica exists
    // yet. Falls back to DATABASE_URL when unset, so this is a no-op
    // until an actual read replica is provisioned and this is set.
    DATABASE_READ_URL: z.string().optional(),

    // Signaling Phase 6: Redis Cluster readiness only — no cluster runs
    // today. See redis/client.ts's doc comment.
    REDIS_CLUSTER_MODE: z.string().optional(),
    REDIS_CLUSTER_NODES: z.string().optional(),

    // Signaling Phase 6 (WebSocket optimization): see server.ts's
    // WebSocketServer construction / handleSocketMessage's backpressure
    // check for what these gate.
    WS_COMPRESSION_ENABLED: z.string().optional(),
    WS_MAX_BUFFERED_BYTES: z.string().optional(),

    // Signaling Phase 10: self-hosted LiveKit SFU. All three optional (see
    // LiveKitConfig's doc comment above for why) — but if set, must be a
    // real value, so a non-empty-string check still applies to each
    // individually via buildLiveKitConfig below.
    LIVEKIT_URL: z.string().optional(),
    LIVEKIT_API_KEY: z.string().optional(),
    LIVEKIT_API_SECRET: z.string().optional(),

    // Fix: real S3 cleanup on hard-delete — see S3Config's doc comment
    // above for why these are optional the same way LIVEKIT_* is (no real
    // S3 bucket exists in this repo yet — see that doc comment's caveat).
    S3_BUCKET_NAME: z.string().optional(),
    S3_REGION: z.string().optional(),
    S3_PUBLIC_BASE_URL: z.string().optional(),

    // Phase 8 part 2 (backup codes) / Phase 8 part 3 (QR pairing): dedicated
    // public-route rate limits — see BackupCodeRateLimitConfig/
    // QrPairingRateLimitConfig doc comment above. All optional; defaults
    // match this codebase's original hardcoded values, so unset behavior is
    // unchanged.
    RATE_LIMIT_BACKUP_CODE_REDEEM_IP_MAX: z.string().optional(),
    RATE_LIMIT_BACKUP_CODE_REDEEM_IP_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_BACKUP_CODE_REDEEM_USERNAME_MAX: z.string().optional(),
    RATE_LIMIT_BACKUP_CODE_REDEEM_USERNAME_WINDOW_MS: z.string().optional(),

    RATE_LIMIT_QR_PAIRING_CLAIM_IP_MAX: z.string().optional(),
    RATE_LIMIT_QR_PAIRING_CLAIM_IP_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_QR_PAIRING_CLAIM_KEY_MAX: z.string().optional(),
    RATE_LIMIT_QR_PAIRING_CLAIM_KEY_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_QR_PAIRING_STATUS_IP_MAX: z.string().optional(),
    RATE_LIMIT_QR_PAIRING_STATUS_IP_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_QR_PAIRING_STATUS_KEY_MAX: z.string().optional(),
    RATE_LIMIT_QR_PAIRING_STATUS_KEY_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_QR_PAIRING_COMPLETE_IP_MAX: z.string().optional(),
    RATE_LIMIT_QR_PAIRING_COMPLETE_IP_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_QR_PAIRING_COMPLETE_KEY_MAX: z.string().optional(),
    RATE_LIMIT_QR_PAIRING_COMPLETE_KEY_WINDOW_MS: z.string().optional(),

    // GET /users/resolve (src/userResolveRegistry.ts) — see
    // UserResolveRateLimitConfig doc comment above.
    RATE_LIMIT_USER_RESOLVE_IP_MAX: z.string().optional(),
    RATE_LIMIT_USER_RESOLVE_IP_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_USER_RESOLVE_USER_MAX: z.string().optional(),
    RATE_LIMIT_USER_RESOLVE_USER_WINDOW_MS: z.string().optional(),

    // Payments: Razorpay (src/paymentsRegistry.ts, src/services/razorpayClient.ts).
    // Required — see RazorpayConfig's doc comment above for why these are
    // NOT optional the way LIVEKIT_* is.
    RAZORPAY_KEY_ID: z.string().min(1, "RAZORPAY_KEY_ID is required"),
    RAZORPAY_KEY_SECRET: z.string().min(1, "RAZORPAY_KEY_SECRET is required"),

    // See PaymentsRateLimitConfig doc comment above.
    RATE_LIMIT_PAYMENTS_CREATE_ORDER_MAX: z.string().optional(),
    RATE_LIMIT_PAYMENTS_CREATE_ORDER_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_PAYMENTS_VERIFY_MAX: z.string().optional(),
    RATE_LIMIT_PAYMENTS_VERIFY_WINDOW_MS: z.string().optional(),

    // See GroupChatRateLimitConfig doc comment above.
    RATE_LIMIT_GROUP_CHATS_CREATE_MAX: z.string().optional(),
    RATE_LIMIT_GROUP_CHATS_CREATE_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_GROUP_CHATS_MANAGE_MAX: z.string().optional(),
    RATE_LIMIT_GROUP_CHATS_MANAGE_WINDOW_MS: z.string().optional(),

    // Room-join fix (2026-07-16): the shared presence/rendezvous roomId
    // main-app's connection-status UI joins on connect, regardless of
    // whether the user has any active call/chat — see
    // authorizationService.ts's canJoinRoom doc comment for the exemption
    // this gates. CONFIRMED against main-app source (callEngine.ts:93/216):
    // main-app's GLOBAL_SIGNALING_ROOM constant is the literal string
    // "skrimchat-app" — see the default below. Still env-overridable in
    // case a future main-app change ever renames it.
    GLOBAL_SIGNALING_ROOM_ID: z.string().optional(),

    // See OrbitRateLimitConfig doc comment above.
    RATE_LIMIT_ORBIT_PROFILE_MAX: z.string().optional(),
    RATE_LIMIT_ORBIT_PROFILE_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_ORBIT_PRESENCE_UPDATE_MAX: z.string().optional(),
    RATE_LIMIT_ORBIT_PRESENCE_UPDATE_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_ORBIT_NEARBY_MAX: z.string().optional(),
    RATE_LIMIT_ORBIT_NEARBY_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_ORBIT_SAFETY_MODE_MAX: z.string().optional(),
    RATE_LIMIT_ORBIT_SAFETY_MODE_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_ORBIT_BLOCK_MAX: z.string().optional(),
    RATE_LIMIT_ORBIT_BLOCK_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_ORBIT_REPORT_MAX: z.string().optional(),
    RATE_LIMIT_ORBIT_REPORT_WINDOW_MS: z.string().optional(),

    // Orbit v1, Phase 2 — see OrbitRateLimitConfig's requestCreate/requestManage doc comments above.
    RATE_LIMIT_ORBIT_REQUEST_CREATE_MAX: z.string().optional(),
    RATE_LIMIT_ORBIT_REQUEST_CREATE_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_ORBIT_REQUEST_MANAGE_MAX: z.string().optional(),
    RATE_LIMIT_ORBIT_REQUEST_MANAGE_WINDOW_MS: z.string().optional(),

    // Feature: real Discovery Radius + Age Filter — see OrbitRateLimitConfig's preferences doc comment above.
    RATE_LIMIT_ORBIT_PREFERENCES_MAX: z.string().optional(),
    RATE_LIMIT_ORBIT_PREFERENCES_WINDOW_MS: z.string().optional(),

    // Feature: real Account Verification — see UserProfileRateLimitConfig's verificationStatus doc comment above.
    RATE_LIMIT_USER_VERIFICATION_STATUS_MAX: z.string().optional(),
    RATE_LIMIT_USER_VERIFICATION_STATUS_WINDOW_MS: z.string().optional(),

    // See ConversationsRateLimitConfig doc comment above.
    RATE_LIMIT_CONVERSATIONS_READ_MAX: z.string().optional(),
    RATE_LIMIT_CONVERSATIONS_READ_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_CONVERSATIONS_WRITE_MAX: z.string().optional(),
    RATE_LIMIT_CONVERSATIONS_WRITE_WINDOW_MS: z.string().optional(),

    // See MessageRequestsRateLimitConfig doc comment above.
    RATE_LIMIT_MESSAGE_REQUESTS_CREATE_MAX: z.string().optional(),
    RATE_LIMIT_MESSAGE_REQUESTS_CREATE_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_MESSAGE_REQUESTS_MANAGE_MAX: z.string().optional(),
    RATE_LIMIT_MESSAGE_REQUESTS_MANAGE_WINDOW_MS: z.string().optional(),

    // See FollowRequestsRateLimitConfig doc comment above.
    RATE_LIMIT_FOLLOW_REQUESTS_MANAGE_MAX: z.string().optional(),
    RATE_LIMIT_FOLLOW_REQUESTS_MANAGE_WINDOW_MS: z.string().optional(),

    // See ContentRateLimitConfig's `view` doc comment above.
    RATE_LIMIT_CONTENT_VIEW_MAX: z.string().optional(),
    RATE_LIMIT_CONTENT_VIEW_WINDOW_MS: z.string().optional(),

    // See ContentReportsRateLimitConfig doc comment above.
    RATE_LIMIT_CONTENT_REPORTS_CREATE_MAX: z.string().optional(),
    RATE_LIMIT_CONTENT_REPORTS_CREATE_WINDOW_MS: z.string().optional(),

    // See CreatorAnalyticsRateLimitConfig doc comment above.
    RATE_LIMIT_CREATOR_ANALYTICS_READ_MAX: z.string().optional(),
    RATE_LIMIT_CREATOR_ANALYTICS_READ_WINDOW_MS: z.string().optional(),

    // Feature: real WebAuthn biometric unlock for Veil — see WebauthnConfig's
    // doc comment above for why these are optional the same way LIVEKIT_*/
    // S3_* are.
    WEBAUTHN_RP_ID: z.string().optional(),
    WEBAUTHN_RP_NAME: z.string().optional(),
    WEBAUTHN_ORIGINS: z.string().optional(),

    // How long a generated registration/authentication challenge stays
    // valid (seconds) before a verify call is rejected with "no_challenge"
    // — a generous ceremony window (default 300s / 5 minutes) accounting
    // for real-world UI/network latency around the platform biometric
    // prompt, well above WebAuthn's own client-side default 60s `timeout`
    // hint (which only affects when the BROWSER gives up, not this
    // server's own acceptance window).
    VEIL_WEBAUTHN_CHALLENGE_TTL_SECONDS: z.string().optional(),

    // How long a successful WebAuthn authentication keeps Veil "unlocked"
    // (src/redis/veilWebauthn.ts) before it must be re-authenticated —
    // default 60s, per this feature's own explicit suggestion ("a
    // short-lived unlock token, e.g. ... 60 seconds"). Deliberately short:
    // this is a proof-of-recent-authentication signal, not a long-lived
    // session — main-app is expected to re-check/re-prompt well before
    // this actually expires during normal Veil usage.
    VEIL_UNLOCK_TOKEN_TTL_SECONDS: z.string().optional(),

    // See VeilWebauthnRateLimitConfig doc comment above.
    RATE_LIMIT_VEIL_WEBAUTHN_REGISTER_OPTIONS_MAX: z.string().optional(),
    RATE_LIMIT_VEIL_WEBAUTHN_REGISTER_OPTIONS_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_VEIL_WEBAUTHN_REGISTER_VERIFY_MAX: z.string().optional(),
    RATE_LIMIT_VEIL_WEBAUTHN_REGISTER_VERIFY_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_VEIL_WEBAUTHN_AUTHENTICATE_OPTIONS_MAX: z.string().optional(),
    RATE_LIMIT_VEIL_WEBAUTHN_AUTHENTICATE_OPTIONS_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_VEIL_WEBAUTHN_AUTHENTICATE_VERIFY_MAX: z.string().optional(),
    RATE_LIMIT_VEIL_WEBAUTHN_AUTHENTICATE_VERIFY_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_VEIL_WEBAUTHN_MANAGE_MAX: z.string().optional(),
    RATE_LIMIT_VEIL_WEBAUTHN_MANAGE_WINDOW_MS: z.string().optional(),

    // See VeilPanicLockRateLimitConfig doc comment above.
    RATE_LIMIT_VEIL_PANIC_LOCK_SETTINGS_MAX: z.string().optional(),
    RATE_LIMIT_VEIL_PANIC_LOCK_SETTINGS_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_VEIL_PANIC_LOCK_TRIGGER_MAX: z.string().optional(),
    RATE_LIMIT_VEIL_PANIC_LOCK_TRIGGER_WINDOW_MS: z.string().optional(),

    // Connect real-features pass — Giphy proxy (src/services/giphyClient.ts).
    // Optional — see GiphyConfig's doc comment above for why this isn't
    // required-at-startup the way RAZORPAY_KEY_ID/SECRET are. SECRET: never
    // hardcoded, sourced from Secrets Manager / SSM in production.
    GIPHY_API_KEY: z.string().optional(),

    // See MediaRateLimitConfig's doc comment above (gifSearch/trendingSongs).
    RATE_LIMIT_MEDIA_GIF_SEARCH_MAX: z.string().optional(),
    RATE_LIMIT_MEDIA_GIF_SEARCH_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_MEDIA_TRENDING_SONGS_MAX: z.string().optional(),
    RATE_LIMIT_MEDIA_TRENDING_SONGS_WINDOW_MS: z.string().optional(),

    // See GameChallengesRateLimitConfig's doc comment above.
    RATE_LIMIT_GAME_CHALLENGES_CREATE_MAX: z.string().optional(),
    RATE_LIMIT_GAME_CHALLENGES_CREATE_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_GAME_CHALLENGES_MANAGE_MAX: z.string().optional(),
    RATE_LIMIT_GAME_CHALLENGES_MANAGE_WINDOW_MS: z.string().optional(),

    // See WorldVoiceRateLimitConfig doc comment above.
    RATE_LIMIT_WORLD_VOICE_CREATE_MAX: z.string().optional(),
    RATE_LIMIT_WORLD_VOICE_CREATE_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_WORLD_VOICE_MANAGE_MAX: z.string().optional(),
    RATE_LIMIT_WORLD_VOICE_MANAGE_WINDOW_MS: z.string().optional(),

    // Feature: real Web Push — see WebPushConfig's doc comment above for
    // why this whole trio is optional rather than required-at-startup, and
    // for the public-vs-secret distinction between these two keys. Generate
    // a real pair ONCE per project via `web-push`'s own keygen utility —
    // see .env.example's own doc comment for the exact command — never
    // generate-and-commit a real keypair in this repo's source or a real
    // .env file.
    VAPID_PUBLIC_KEY: z.string().optional(),
    VAPID_PRIVATE_KEY: z.string().optional(),
    VAPID_SUBJECT: z.string().optional(),

    // See PushSubscriptionsRateLimitConfig doc comment above.
    RATE_LIMIT_PUSH_SUBSCRIBE_MAX: z.string().optional(),
    RATE_LIMIT_PUSH_SUBSCRIBE_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_PUSH_MANAGE_MAX: z.string().optional(),
    RATE_LIMIT_PUSH_MANAGE_WINDOW_MS: z.string().optional(),

    // See MultiplayerRateLimitConfig doc comment above.
    RATE_LIMIT_MULTIPLAYER_QUEUE_MAX: z.string().optional(),
    RATE_LIMIT_MULTIPLAYER_QUEUE_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_MULTIPLAYER_MOVE_MAX: z.string().optional(),
    RATE_LIMIT_MULTIPLAYER_MOVE_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_MULTIPLAYER_MANAGE_MAX: z.string().optional(),
    RATE_LIMIT_MULTIPLAYER_MANAGE_WINDOW_MS: z.string().optional(),

    // See MultiplayerRewardConfig doc comment above.
    MULTIPLAYER_COINS_FOR_WIN: z.string().optional(),
    MULTIPLAYER_COINS_FOR_DRAW: z.string().optional(),
    MULTIPLAYER_PULSE_SCORE_POINTS: z.string().optional(),

    // See QuizBattleConfig doc comment above.
    QUIZ_BATTLE_QUESTIONS_PER_ROOM: z.string().optional(),
    QUIZ_BATTLE_ROUND_DURATION_SECONDS: z.string().optional(),
    QUIZ_BATTLE_POINTS_PER_CORRECT_ANSWER: z.string().optional(),

    // See AdPricingConfig doc comment above.
    AD_PRICE_PER_DAY_JSON: z.string().optional(),
    AD_DURATION_MULTIPLIERS_JSON: z.string().optional(),
    AD_GST_PERCENT: z.string().optional(),
    // Real coins-to-rupees conversion rate for "Pay with Skrim Coins" in
    // Promote — confirmed against main-app's real coinsWallet.ts
    // (COINS_PER_RUPEE = 100_000, "1 rupee of ad budget per 100,000
    // coins, as requested"). Kept as its own single env var (not folded
    // into AdPricingConfig) since this is a coin-conversion rate, not an
    // ad-pricing value.
    AD_COINS_PER_RUPEE: z.string().optional(),

    // See PromoteRateLimitConfig doc comment above.
    RATE_LIMIT_PROMOTE_ELIGIBILITY_MAX: z.string().optional(),
    RATE_LIMIT_PROMOTE_ELIGIBILITY_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_PROMOTE_ESTIMATE_MAX: z.string().optional(),
    RATE_LIMIT_PROMOTE_ESTIMATE_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_PROMOTE_CAMPAIGN_CREATE_MAX: z.string().optional(),
    RATE_LIMIT_PROMOTE_CAMPAIGN_CREATE_WINDOW_MS: z.string().optional(),
    RATE_LIMIT_PROMOTE_CAMPAIGN_MANAGE_MAX: z.string().optional(),
    RATE_LIMIT_PROMOTE_CAMPAIGN_MANAGE_WINDOW_MS: z.string().optional(),
  });

function parseAllowedOrigins(raw: string | undefined): string[] {
  return csv(raw);
}

/** Like parsePositiveInt, but 0 is allowed (used where 0 means "no wait"). */
function parseNonNegativeInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

// Confirmed against main-app's real COIN_PACKS (src/screens/
// CoinWalletScreen.tsx) — see CoinPackDefinition's doc comment above for
// why `amountPaise` (not a client-supplied coin count) is the matching
// key.
const DEFAULT_COIN_PACKS: CoinPackDefinition[] = [
  { amountPaise: 100, currency: "INR", coins: 10_000 },
  { amountPaise: 500, currency: "INR", coins: 55_000 },
  { amountPaise: 1_000, currency: "INR", coins: 120_000 },
  { amountPaise: 4_000, currency: "INR", coins: 500_000 },
];

function isValidCoinPackArray(value: unknown): value is CoinPackDefinition[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry) =>
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as CoinPackDefinition).amountPaise === "number" &&
        (entry as CoinPackDefinition).amountPaise > 0 &&
        typeof (entry as CoinPackDefinition).currency === "string" &&
        typeof (entry as CoinPackDefinition).coins === "number" &&
        (entry as CoinPackDefinition).coins > 0,
    )
  );
}

/**
 * `COIN_PACKS_JSON` — optional JSON array override for the coin-pack
 * catalog (see CoinPackDefinition's doc comment above). Unset, empty, or
 * unparseable/malformed all fall back to DEFAULT_COIN_PACKS; a malformed
 * value specifically is logged loudly (same unmissable-during-startup
 * pattern as buildLiveKitConfig's partial-set case above) rather than
 * silently ignored, since a typo here would otherwise silently reject
 * every real coin-pack purchase at create-order time.
 */
function parseCoinPacksFromEnv(raw: string | undefined): CoinPackDefinition[] {
  if (!raw) return DEFAULT_COIN_PACKS;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isValidCoinPackArray(parsed) && parsed.length > 0) return parsed;
    throw new Error("COIN_PACKS_JSON did not contain a valid, non-empty array of {amountPaise, currency, coins}");
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "error",
        message: `Invalid COIN_PACKS_JSON (${err instanceof Error ? err.message : String(err)}) — falling back to the built-in default coin-pack catalog.`,
      }),
    );
    return DEFAULT_COIN_PACKS;
  }
}

// Small, curated sample catalog — not confirmed against any specific
// main-app source list (this task's own scoping note says a small curated
// list is acceptable), and `previewUrl: null` throughout since no real,
// licensed preview-audio source is configured in this repo by default —
// see TrendingSong's doc comment above.
const DEFAULT_TRENDING_SONGS: TrendingSong[] = [
  { id: "naatu-naatu", title: "Naatu Naatu", artist: "Rahul Sipligunj, Kaala Bhairava", previewUrl: null },
  { id: "oo-antava", title: "Oo Antava Oo Oo Antava", artist: "Indravathi Chauhan", previewUrl: null },
  { id: "kesariya", title: "Kesariya", artist: "Arijit Singh", previewUrl: null },
  { id: "pasoori", title: "Pasoori", artist: "Ali Sethi, Shae Gill", previewUrl: null },
];

function isValidTrendingSongArray(value: unknown): value is TrendingSong[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry) =>
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as TrendingSong).id === "string" &&
        (entry as TrendingSong).id.length > 0 &&
        typeof (entry as TrendingSong).title === "string" &&
        typeof (entry as TrendingSong).artist === "string" &&
        ((entry as TrendingSong).previewUrl === null || typeof (entry as TrendingSong).previewUrl === "string"),
    )
  );
}

/**
 * `TRENDING_SONGS_JSON` — optional JSON array override for the Trending
 * Songs catalog (see TrendingSong's doc comment above). Same
 * unset/empty/unparseable-falls-back-to-default posture as
 * parseCoinPacksFromEnv above, logged loudly on a malformed value.
 */
function parseTrendingSongsFromEnv(raw: string | undefined): TrendingSong[] {
  if (!raw) return DEFAULT_TRENDING_SONGS;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isValidTrendingSongArray(parsed) && parsed.length > 0) return parsed;
    throw new Error("TRENDING_SONGS_JSON did not contain a valid, non-empty array of {id, title, artist, previewUrl}");
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "error",
        message: `Invalid TRENDING_SONGS_JSON (${err instanceof Error ? err.message : String(err)}) — falling back to the built-in default trending-songs catalog.`,
      }),
    );
    return DEFAULT_TRENDING_SONGS;
  }
}

// Confirmed against main-app's real SCOPE_PRICE_PER_DAY (rupees), stored
// here in paise (×100) — see AdPricingConfig's doc comment.
const DEFAULT_AD_PRICE_PER_DAY_PAISE: Record<AdReachScope, number> = {
  radius: 900,
  city: 1_900,
  state: 4_900,
  country: 9_900,
  worldwide: 14_900,
};

// Confirmed against main-app's real DURATION_MULTIPLIER — see
// AdPricingConfig's doc comment for the linear-fallback behavior for any
// day count not listed here.
const DEFAULT_AD_DURATION_MULTIPLIERS: Record<number, number> = {
  1: 1,
  3: 2.5,
  7: 5,
  14: 9,
};

function isValidAdPriceRecord(value: unknown): value is Record<AdReachScope, number> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return AD_REACH_SCOPES.every((scope) => typeof record[scope] === "number" && record[scope]! > 0);
}

/**
 * `AD_PRICE_PER_DAY_JSON` — optional JSON object override for the
 * flat-rate per-day pricing table, in PAISE (see AdPricingConfig's doc
 * comment), e.g. `{"radius":900,"city":1900,"state":4900,"country":9900,
 * "worldwide":14900}`. Must specify all five scopes — same
 * unset/malformed-falls-back-to-default posture as parseCoinPacksFromEnv
 * above, logged loudly on a malformed value (a pricing typo here would
 * otherwise silently under/over-charge every new campaign).
 */
function parseAdPricePerDayFromEnv(raw: string | undefined): Record<AdReachScope, number> {
  if (!raw) return DEFAULT_AD_PRICE_PER_DAY_PAISE;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isValidAdPriceRecord(parsed)) return parsed;
    throw new Error(`AD_PRICE_PER_DAY_JSON must specify a positive number (paise) for each of: ${AD_REACH_SCOPES.join(", ")}`);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "error",
        message: `Invalid AD_PRICE_PER_DAY_JSON (${err instanceof Error ? err.message : String(err)}) — falling back to the built-in default ad-pricing table.`,
      }),
    );
    return DEFAULT_AD_PRICE_PER_DAY_PAISE;
  }
}

function isValidDurationMultiplierRecord(value: unknown): value is Record<number, number> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.entries(value as Record<string, unknown>).every(
    ([key, val]) => Number.isInteger(Number(key)) && Number(key) > 0 && typeof val === "number" && val > 0,
  );
}

/**
 * `AD_DURATION_MULTIPLIERS_JSON` — optional JSON object override for the
 * bulk-day multiplier table (see AdPricingConfig's doc comment), e.g.
 * `{"1":1,"3":2.5,"7":5,"14":9}`. Any day count not present in the table
 * falls back to linear pricing (`days * pricePerDay`) at calculation
 * time, not here — this function only validates the override shape.
 */
function parseAdDurationMultipliersFromEnv(raw: string | undefined): Record<number, number> {
  if (!raw) return DEFAULT_AD_DURATION_MULTIPLIERS;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isValidDurationMultiplierRecord(parsed)) {
      const numericKeyed: Record<number, number> = {};
      for (const [key, val] of Object.entries(parsed)) numericKeyed[Number(key)] = val;
      return numericKeyed;
    }
    throw new Error("AD_DURATION_MULTIPLIERS_JSON must be a JSON object mapping positive integer day counts to positive multipliers");
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "error",
        message: `Invalid AD_DURATION_MULTIPLIERS_JSON (${err instanceof Error ? err.message : String(err)}) — falling back to the built-in default duration-multiplier table.`,
      }),
    );
    return DEFAULT_AD_DURATION_MULTIPLIERS;
  }
}

/**
 * `undefined` unless LIVEKIT_URL/LIVEKIT_API_KEY/LIVEKIT_API_SECRET are ALL
 * set (see LiveKitConfig's doc comment for why these are optional at all).
 * A PARTIAL set (1 or 2 of the 3) is very likely a misconfiguration rather
 * than an intentional "SFU disabled" state, so that case is logged loudly
 * to stderr at startup (same unmissable-during-container-startup pattern as
 * the fatal env-validation error above) rather than silently treated as
 * "not configured."
 */
function buildLiveKitConfig(rawEnv: {
  LIVEKIT_URL?: string;
  LIVEKIT_API_KEY?: string;
  LIVEKIT_API_SECRET?: string;
}): { url: string; apiKey: string; apiSecret: string } | undefined {
  const { LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET } = rawEnv;
  const setCount = [LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET].filter((v) => v !== undefined && v.length > 0).length;

  if (setCount === 0) return undefined;

  if (setCount < 3 || !LIVEKIT_URL || !LIVEKIT_API_KEY || !LIVEKIT_API_SECRET) {
    // eslint-disable-next-line no-console
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "error",
        message:
          "Partial LiveKit configuration detected (only some of LIVEKIT_URL/LIVEKIT_API_KEY/LIVEKIT_API_SECRET are set). " +
          "Treating the SFU as NOT configured for this instance — rooms that would otherwise cut over to SFU will stay " +
          "on mesh instead. Set all three, or none, to avoid this warning.",
      }),
    );
    return undefined;
  }

  return { url: LIVEKIT_URL, apiKey: LIVEKIT_API_KEY, apiSecret: LIVEKIT_API_SECRET };
}

/**
 * `undefined` unless S3_BUCKET_NAME/S3_REGION are BOTH set (S3_PUBLIC_BASE_URL
 * is independently optional on top — see S3Config's doc comment). A partial
 * set (bucket without region, or vice versa) is logged loudly, same
 * "likely a misconfiguration, not an intentional disabled state" treatment
 * as buildLiveKitConfig's own partial-set case above.
 */
function buildS3Config(rawEnv: { S3_BUCKET_NAME?: string; S3_REGION?: string; S3_PUBLIC_BASE_URL?: string }): S3Config | undefined {
  const { S3_BUCKET_NAME, S3_REGION, S3_PUBLIC_BASE_URL } = rawEnv;
  const setCount = [S3_BUCKET_NAME, S3_REGION].filter((v) => v !== undefined && v.length > 0).length;

  if (setCount === 0) return undefined;

  if (setCount < 2 || !S3_BUCKET_NAME || !S3_REGION) {
    // eslint-disable-next-line no-console
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "error",
        message:
          "Partial S3 configuration detected (only one of S3_BUCKET_NAME/S3_REGION is set). Treating S3 cleanup as NOT " +
          "configured for this instance — hard-deletes will proceed but skip S3 object cleanup, logging a warning per " +
          "skipped delete. Set both, or neither, to avoid this warning.",
      }),
    );
    return undefined;
  }

  return { bucketName: S3_BUCKET_NAME, region: S3_REGION, publicBaseUrl: S3_PUBLIC_BASE_URL };
}

/**
 * `undefined` unless WEBAUTHN_RP_ID/WEBAUTHN_RP_NAME/WEBAUTHN_ORIGINS are
 * ALL set (see WebauthnConfig's doc comment for why). A partial set is
 * logged loudly, same "likely a misconfiguration, not an intentional
 * disabled state" treatment as buildLiveKitConfig/buildS3Config above.
 */
function buildWebauthnConfig(rawEnv: {
  WEBAUTHN_RP_ID?: string;
  WEBAUTHN_RP_NAME?: string;
  WEBAUTHN_ORIGINS?: string;
}): WebauthnConfig | undefined {
  const { WEBAUTHN_RP_ID, WEBAUTHN_RP_NAME, WEBAUTHN_ORIGINS } = rawEnv;
  const setCount = [WEBAUTHN_RP_ID, WEBAUTHN_RP_NAME, WEBAUTHN_ORIGINS].filter((v) => v !== undefined && v.length > 0).length;

  if (setCount === 0) return undefined;

  const origins = csv(WEBAUTHN_ORIGINS);
  if (setCount < 3 || !WEBAUTHN_RP_ID || !WEBAUTHN_RP_NAME || origins.length === 0) {
    // eslint-disable-next-line no-console
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "error",
        message:
          "Partial WebAuthn configuration detected (only some of WEBAUTHN_RP_ID/WEBAUTHN_RP_NAME/WEBAUTHN_ORIGINS are set, " +
          "or WEBAUTHN_ORIGINS is empty). Treating Veil biometric unlock as NOT configured for this instance — its routes " +
          "will report 503 rather than crashing this service. Set all three, or none, to avoid this warning.",
      }),
    );
    return undefined;
  }

  return { rpId: WEBAUTHN_RP_ID, rpName: WEBAUTHN_RP_NAME, origins };
}

/**
 * `undefined` unless GIPHY_API_KEY is set — see GiphyConfig's doc comment
 * for why this is optional rather than required-at-startup. A single-value
 * config has no "partial set" case to warn about, unlike
 * buildLiveKitConfig/buildS3Config/buildWebauthnConfig above.
 */
function buildGiphyConfig(rawEnv: { GIPHY_API_KEY?: string }): GiphyConfig | undefined {
  const { GIPHY_API_KEY } = rawEnv;
  if (!GIPHY_API_KEY || GIPHY_API_KEY.length === 0) return undefined;
  return { apiKey: GIPHY_API_KEY };
}

/**
 * `undefined` unless VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY/VAPID_SUBJECT are
 * ALL set (see WebPushConfig's doc comment above for why all three,
 * including the non-secret public key, are required together — `web-push`'s
 * `setVapidDetails(subject, publicKey, privateKey)` needs all three or none
 * of this feature can function at all). A partial set is logged loudly,
 * same "likely a misconfiguration, not an intentional disabled state"
 * treatment as buildLiveKitConfig/buildS3Config/buildWebauthnConfig above.
 */
function buildWebPushConfig(rawEnv: {
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
}): WebPushConfig | undefined {
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = rawEnv;
  const setCount = [VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT].filter((v) => v !== undefined && v.length > 0).length;

  if (setCount === 0) return undefined;

  if (setCount < 3 || !VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY || !VAPID_SUBJECT) {
    // eslint-disable-next-line no-console
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "error",
        message:
          "Partial Web Push configuration detected (only some of VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY/VAPID_SUBJECT are set). " +
          "Treating Web Push as NOT configured for this instance — its routes will report 503, and createNotification's " +
          "push step will silently no-op, rather than crashing. Set all three, or none, to avoid this warning.",
      }),
    );
    return undefined;
  }

  return { publicKey: VAPID_PUBLIC_KEY, privateKey: VAPID_PRIVATE_KEY, subject: VAPID_SUBJECT };
}

// -----------------------------------------------------------------------------
// Validate & build config (fails fast on startup if invalid)
// -----------------------------------------------------------------------------

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  // Intentionally not using the structured logger here: this runs before
  // the rest of the app (including the logger's own config-derived
  // behavior, if any) is guaranteed initialized, and a config failure needs
  // to be unmissable in raw stdout/stderr during container startup.
  // eslint-disable-next-line no-console
  console.error(
    JSON.stringify(
      {
        timestamp: new Date().toISOString(),
        level: "error",
        message: "Invalid environment configuration; refusing to start.",
        meta: { issues: parsedEnv.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      },
      null,
      2,
    ),
  );
  process.exit(1);
}

const env = parsedEnv.data;
const nodeEnv = env.NODE_ENV ?? "development";

/**
 * Local test login: lets the app run on your own computer with Docker and NO
 * AWS at all. This server signs its own login tokens (RSA, kept in a key
 * file) instead of AWS Cognito, and `POST /dev-auth/login` logs anyone in by
 * username — no password. NEVER turn this on for a real deployment: it only
 * starts when COGNITO_USER_POOL_ID is a local one (starts with "local"), so a
 * real user pool can't be mixed with it by accident.
 */
export interface LocalTestLoginConfig { enabled: boolean; keyFile: string }

export interface AppConfig {
  localTestLogin: LocalTestLoginConfig;
  port: number;
  nodeEnv: string;
  isProduction: boolean;
  allowedOrigins: string[];
  /** Round 11 (ADM-I05): who may read GET /admin/system. Empty means the route answers 404 for everyone. */
  adminUserIds: string[];
  rateLimitMaxRequests: number;
  rateLimitWindowMs: number;
  /** Group messages Part 2: GET /keys/bundle, GET /devices/:userId, POST /devices/lookup. */
  keyLookupRateLimit: RateLimitRule;
  /** Fix round 4 (SYS-B03): GET /keys/bundle/:userId per (caller, target) pair, so one caller can't drain someone's one-time prekeys. */
  keyBundlePerTargetRateLimit: RateLimitRule;
  /** Fix round 4 (SYS-B03): most one-time prekeys a device may have stored at once. */
  maxStoredOneTimePrekeys: number;
  /** Fix round 4 (TRM-B01): POST /auth/sign-out. */
  signOutRateLimit: RateLimitRule;
  /** Offline delivery (Part 3): the encrypted inbox. */
  inbox: { enabled: boolean; ttlDays: number; maxPerDevice: number; rateLimit: RateLimitRule; groupNotifyCooldownSeconds: number };

  httpJsonBodyLimit: string;

  jwt: JwtConfig;

  wsHeartbeatIntervalMs: number;
  wsIdleTimeoutMs: number;
  wsMaxPayloadBytes: number;
  wsMaxConnectionsPerUser: number;
  /** Medium round 11 (TRM-B11): proxies in front of this service (0 = none). */
  trustedProxyHops: number;
  wsMaxRateLimitViolations: number;
  wsRateLimits: WsRateLimitConfig;

  enforceRoomClaim: boolean;

  /** Postgres connection string (Phase 6b). Never logged. */
  databaseUrl: string;
  /** Enable TLS on the Postgres connection. True in production. */
  databaseSsl: boolean;

  /** Redis connection string (Phase 6c). Never logged. */
  redisUrl: string;
  /** Enable TLS on the Redis connection. True in production. */
  redisTls: boolean;

  /** TTL (seconds) for a room's Redis membership hash (Signaling Phase 2). */
  roomTtlSeconds: number;

  /**
   * Signaling Phase 3a: the ring-timeout duration clients should use
   * before sending "call-timeout" (milliseconds). NOT currently enforced
   * server-side — this repo doesn't track pending-call state (the
   * `call_invites` Postgres table exists from Phase 6b but isn't wired
   * into the live relay path; see src/services/authorizationService.ts's
   * scope note), so "call-timeout" is a client-driven message this server
   * only relays, not a server-side timer it runs. This value exists so
   * clients/ops have ONE configured source of truth for the intended ring
   * duration rather than a hardcoded client-side constant; a future phase
   * that adds server-side pending-call tracking would enforce cleanup
   * using this same value.
   */
  callRingTimeoutMs: number;

  /** Signaling Phase 4: reaction-burst aggregation window (ms). */
  reactionAggregationWindowMs: number;
  /** Signaling Phase 4: max allowed slow_mode_seconds for a stream's chat. */
  chatSlowModeMaxSeconds: number;

  // -------------------------------------------------------------------
  // Signaling Phase 5: observability.
  // -------------------------------------------------------------------
  /** Minimum level a log line must meet to be emitted — see src/logger.ts. Default 'info'. */
  logLevel: "debug" | "info" | "warn" | "error";
  /** Gates GET /metrics (src/metrics/) — see that section's README notes on why this alone isn't sufficient network-level protection. Default true. */
  metricsEnabled: boolean;
  /** When set, /metrics needs this bearer token. In production without it, /metrics is off. */
  metricsToken: string | undefined;
  /** Gates OpenTelemetry SDK initialization (src/telemetry/otel.ts). Default false — tracing has real overhead/infra dependency (an OTLP collector), so it's opt-in rather than on-by-default like metrics. */
  tracingEnabled: boolean;
  /** OTLP collector endpoint (e.g. an ADOT/OTel Collector sidecar, or Jaeger's OTLP receiver). Only meaningful when tracingEnabled is true. */
  otelExporterOtlpEndpoint: string | undefined;
  /** Service name attached to every span/metric this instance emits. Default 'skrimchat-signaling'. */
  otelServiceName: string;

  // -------------------------------------------------------------------
  // Signaling Phase 6: performance/HA readiness.
  // -------------------------------------------------------------------
  /** pg Pool max connections (see db/pool.ts's doc comment for why this is now explicit rather than library-default). */
  databasePoolMax: number;
  /** pg Pool idle-client timeout (ms). */
  databasePoolIdleTimeoutMs: number;
  /** pg Pool new-connection timeout (ms). */
  databasePoolConnectionTimeoutMs: number;
  /**
   * Read-replica-aware connection string — READINESS ONLY, no replica
   * exists yet (see README's "Signaling Phase 6" section). `undefined`
   * (the default) means "use databaseUrl for reads too," which is
   * EXACTLY today's actual behavior — this field changes nothing about
   * current behavior until an operator actually sets it.
   */
  databaseReadUrl: string | undefined;

  /**
   * Redis Cluster mode — READINESS ONLY, no cluster runs today (see
   * redis/client.ts's doc comment). `false` (the default) preserves
   * today's exact single-node `new Redis(...)` behavior.
   */
  redisClusterMode: boolean;
  /** Comma-separated `host:port` list — only read when redisClusterMode is true. */
  redisClusterNodes: string[];

  /** permessage-deflate WS compression — trades CPU for bandwidth, off by default. See server.ts's WebSocketServer construction. */
  wsCompressionEnabled: boolean;
  /** Backpressure threshold (bytes) — see server.ts's send()/backpressure check. */
  wsMaxBufferedBytes: number;

  /**
   * Signaling Phase 10: self-hosted LiveKit SFU connection config.
   * `undefined` until the separate LiveKit ECS service is actually
   * provisioned and all three LIVEKIT_* env vars are set — see
   * `LiveKitConfig`'s doc comment above and CLAUDE.md's Phase 10 section.
   */
  livekit: LiveKitConfig | undefined;

  /**
   * Fix: real S3 cleanup on hard-delete. `undefined` until S3_BUCKET_NAME/
   * S3_REGION are both set — no real S3 infra exists in this repo yet, see
   * `S3Config`'s doc comment above for the full caveat.
   */
  s3: S3Config | undefined;

  /** Phase 8 part 2: backup-code redeem route rate limits (see BackupCodeRateLimitConfig doc comment). */
  backupCodeRateLimits: BackupCodeRateLimitConfig;
  /** Phase 8 part 3: QR-pairing route rate limits (see QrPairingRateLimitConfig doc comment). */
  qrPairingRateLimits: QrPairingRateLimitConfig;
  /** GET /users/resolve route rate limits (see UserResolveRateLimitConfig doc comment). */
  userResolveRateLimits: UserResolveRateLimitConfig;

  /** Razorpay account credentials (see RazorpayConfig doc comment above) — required, never undefined. */
  razorpay: RazorpayConfig;
  /** POST /payments/create-order / POST /payments/verify rate limits (see PaymentsRateLimitConfig doc comment). */
  paymentsRateLimits: PaymentsRateLimitConfig;

  /** Group-chat membership route rate limits (see GroupChatRateLimitConfig doc comment). */
  groupChatRateLimits: GroupChatRateLimitConfig;

  /** Phase 14: worlds membership/roles route rate limits (see WorldsRateLimitConfig doc comment). */
  worldsRateLimits: WorldsRateLimitConfig;

  /** Phase 15: world posts/events/RSVP route rate limits (see WorldPostsRateLimitConfig doc comment). */
  worldPostsRateLimits: WorldPostsRateLimitConfig;

  /** Phase 17a: world wiki route rate limits (see WorldWikiRateLimitConfig doc comment). */
  worldWikiRateLimits: WorldWikiRateLimitConfig;

  /** Phase 0a: notifications route rate limits (see NotificationRateLimitConfig doc comment). */
  notificationRateLimits: NotificationRateLimitConfig;

  /** Orbit v1, Phase 1: safety-critical backend route rate limits (see OrbitRateLimitConfig doc comment). */
  orbitRateLimits: OrbitRateLimitConfig;

  /** Phase 0b, Part 1: content persistence (pulse posts/sparks/vibes) route rate limits (see ContentRateLimitConfig doc comment). */
  contentRateLimits: ContentRateLimitConfig;

  /** Feature: real content Report action: POST /content-reports route rate limit (see ContentReportsRateLimitConfig doc comment). */
  contentReportsRateLimits: ContentReportsRateLimitConfig;

  /** Phase 1 (Reactions): PUT/DELETE /reactions/:contentType/:contentId route rate limits (see ReactionRateLimitConfig doc comment). */
  reactionRateLimits: ReactionRateLimitConfig;

  /** Phase 2 (Comments): POST/GET/DELETE /comments/:contentType/:contentId route rate limits (see CommentRateLimitConfig doc comment). */
  commentRateLimits: CommentRateLimitConfig;

  /** Phase 3 (Reshare), mechanism #1: POST/GET/DELETE /reposts[/me/:id] route rate limits (see RepostRateLimitConfig doc comment). */
  repostRateLimits: RepostRateLimitConfig;

  /** User profile backend: GET/PATCH /users/me, GET /users/:username route rate limits (see UserProfileRateLimitConfig doc comment). */
  userProfileRateLimits: UserProfileRateLimitConfig;

  /** Follow graph: POST/DELETE /follows/:userId, GET /users/:userId/{followers,following,follow-status} route rate limits (see FollowsRateLimitConfig doc comment). */
  followsRateLimits: FollowsRateLimitConfig;

  /** Fix: Private Account approval-gating: GET /follow-requests/pending, POST /follow-requests/:requestId/{approve,deny} route rate limits (see FollowRequestsRateLimitConfig doc comment). */
  followRequestsRateLimits: FollowRequestsRateLimitConfig;

  /** Conversation list: GET/POST /conversations, PATCH /conversations/:conversationId/read route rate limits (see ConversationsRateLimitConfig doc comment). */
  conversationsRateLimits: ConversationsRateLimitConfig;

  /** Online-status checks for chat headers / the chat list (polled, so higher than other reads). */
  presenceReadRateLimit: RateLimitRule;

  /** Veil account (PIN check / PIN + settings save). `verify` is deliberately strict. */
  veilAccountRateLimits: { verify: RateLimitRule; write: RateLimitRule };

  /** Optional extra secret mixed into Veil PIN hashes (VEIL_PIN_PEPPER). */
  veilPinPepper: string;

  /** Message requests: POST/GET /message-requests, POST /message-requests/:requestId/{accept,decline} route rate limits (see MessageRequestsRateLimitConfig doc comment). */
  messageRequestsRateLimits: MessageRequestsRateLimitConfig;

  /** Feature: Veil invite protocol: POST /veil-invites, GET /veil-invites/{pending,sent}, POST /veil-invites/:id/{accept,decline} route rate limits (see VeilInvitesRateLimitConfig doc comment). */
  veilInvitesRateLimits: VeilInvitesRateLimitConfig;

  /** Real Privacy & Safety backend: PATCH /users/me/privacy, POST/DELETE/GET /{blocked,muted,restricted}-users route rate limits (see PrivacySettingsRateLimitConfig doc comment). */
  privacySettingsRateLimits: PrivacySettingsRateLimitConfig;

  /** Keyword Filters / Hidden Words: POST/DELETE/GET /keyword-filters, POST/DELETE/GET /hidden-words route rate limits (see KeywordFilterRateLimitConfig doc comment). */
  keywordFilterRateLimits: KeywordFilterRateLimitConfig;

  /** Data Retention settings: GET/PATCH /data-retention-settings route rate limits (see DataRetentionRateLimitConfig doc comment). */
  dataRetentionRateLimits: DataRetentionRateLimitConfig;

  /** Feature: real media upload backend: POST /media/presigned-url route rate limit (see MediaRateLimitConfig doc comment). */
  mediaRateLimits: MediaRateLimitConfig;

  /**
   * How often src/jobs/dataRetentionJob.ts's daily retention sweep runs —
   * see that file's startDataRetentionScheduler doc comment. Default 24h;
   * env-tunable (DATA_RETENTION_JOB_INTERVAL_MS) for the same reasons
   * calendarReminderJobIntervalMs is.
   */
  dataRetentionJobIntervalMs: number;

  /**
   * Upper bound (in ms) of the randomized delay before the FIRST retention
   * sweep after this process starts — same jitter-spreading reasoning as
   * calendarReminderJobJitterMs. Default 15 minutes; env-tunable
   * (DATA_RETENTION_JOB_JITTER_MS).
   */
  dataRetentionJobJitterMs: number;

  /** Creator Dashboard: GET /creator/{overview,content,audience,live,earnings} route rate limits (see CreatorAnalyticsRateLimitConfig doc comment). */
  creatorAnalyticsRateLimits: CreatorAnalyticsRateLimitConfig;

  /** Discover: GET /discover/search, GET /discover/suggested-creators route rate limits (see DiscoverRateLimitConfig doc comment). */
  discoverRateLimits: DiscoverRateLimitConfig;

  /** Saved items (bookmarks): GET /skrimchat-saved-items, POST /skrimchat-saved-items/{save,unsave} route rate limits (see SavedItemsRateLimitConfig doc comment). */
  savedItemsRateLimits: SavedItemsRateLimitConfig;

  /** Social Calendar: GET/POST /calendar-events, PATCH/DELETE /calendar-events/:id route rate limits (see CalendarRateLimitConfig doc comment). */
  calendarRateLimits: CalendarRateLimitConfig;
  jyotish: JyotishConfig;
  creatorGames: CreatorGamesConfig;
  rail: RailConfig;
  vyaporaSpin: VyaporaSpinConfig;

  /** Coin Wallet: GET /skrimchat-coins/balance, GET /skrimchat-coins/transactions route rate limits (see CoinsRateLimitConfig doc comment). */
  coinsRateLimits: CoinsRateLimitConfig;

  /** Coin Wallet pack catalog — the server-side source of truth for amountPaise -> coins (see CoinPackDefinition doc comment). */
  coinPacks: CoinPackDefinition[];

  /** Engagement stats: GET /user-stats/me, GET /daily-missions, POST /daily-missions/:missionKey/claim route rate limits (see UserStatsRateLimitConfig doc comment). */
  userStatsRateLimits: UserStatsRateLimitConfig;

  /** Creator Ratings (Phase 8B follow-up): POST/GET/DELETE /creator-ratings/:userId route rate limits (see CreatorRatingsRateLimitConfig doc comment). */
  creatorRatingsRateLimits: CreatorRatingsRateLimitConfig;

  /**
   * How often src/jobs/calendarReminderJob.ts's daily reminder scan runs —
   * see that file's startCalendarReminderScheduler doc comment. Default
   * 24h; env-tunable (CALENDAR_REMINDER_JOB_INTERVAL_MS) in case a future
   * deployment ever wants a tighter check interval (e.g. testing, or a
   * future sub-daily reminder granularity) without a code change.
   */
  calendarReminderJobIntervalMs: number;

  /** Time zone the Social Calendar's "today" and reminder times use (CALENDAR_TIMEZONE, default Asia/Kolkata). */
  calendarTimezone: string;

  /** Local hour (0-23, in calendarTimezone) from which the day's reminders go out (CALENDAR_REMINDER_HOUR, default 9). */
  calendarReminderHour: number;

  /**
   * Upper bound (in ms) of the randomized delay before the FIRST reminder
   * scan after this process starts — spreads multiple instances restarted
   * around the same deploy moment apart, rather than all of them hitting
   * Postgres in lockstep on every subsequent day too. Default 15 minutes;
   * env-tunable (CALENDAR_REMINDER_JOB_JITTER_MS).
   */
  calendarReminderJobJitterMs: number;

  /**
   * The shared presence/rendezvous roomId — see
   * authorizationService.ts's canJoinRoom doc comment for the narrow
   * P1.1e invite-boundary exemption this is checked against. Confirmed
   * against main-app's real GLOBAL_SIGNALING_ROOM constant
   * ("skrimchat-app") — see the env schema's GLOBAL_SIGNALING_ROOM_ID doc
   * comment above.
   */
  globalSignalingRoomId: string;

  /**
   * Feature: real WebAuthn biometric unlock for Veil. `undefined` until
   * WEBAUTHN_RP_ID/WEBAUTHN_RP_NAME/WEBAUTHN_ORIGINS are all set — see
   * `WebauthnConfig`'s doc comment above.
   */
  webauthn: WebauthnConfig | undefined;
  /** Registration/authentication ceremony challenge TTL (seconds) — see the env schema's VEIL_WEBAUTHN_CHALLENGE_TTL_SECONDS doc comment. */
  veilWebauthnChallengeTtlSeconds: number;
  /** How long a successful WebAuthn authentication keeps Veil unlocked (seconds) — see the env schema's VEIL_UNLOCK_TOKEN_TTL_SECONDS doc comment. */
  veilUnlockTokenTtlSeconds: number;
  /** POST /veil/webauthn/register/{options,verify}, POST /veil/webauthn/authenticate/{options,verify}, GET /veil/webauthn/{credentials,unlock-status}, DELETE /veil/webauthn/credentials/:id route rate limits (see VeilWebauthnRateLimitConfig doc comment). */
  veilWebauthnRateLimits: VeilWebauthnRateLimitConfig;
  /** PATCH /veil/panic-lock-settings, POST /veil/panic-lock/trigger route rate limits (see VeilPanicLockRateLimitConfig doc comment). */
  veilPanicLockRateLimits: VeilPanicLockRateLimitConfig;

  /** Connect real-features pass: `undefined` unless GIPHY_API_KEY is set — see GiphyConfig's doc comment above. */
  giphy: GiphyConfig | undefined;
  /** Connect real-features pass: the Trending Songs catalog — see TrendingSong's doc comment above. */
  trendingSongs: TrendingSong[];
  /** Connect real-features pass: POST /game-challenges, GET /game-challenges/:conversationId, POST /game-challenges/:id/{accept,decline} route rate limits (see GameChallengesRateLimitConfig doc comment). */
  gameChallengesRateLimits: GameChallengesRateLimitConfig;
  /** Real solo-game score persistence: POST /games/:gameType/start, POST /games/:gameType/submit-score, GET /games/:gameType/{leaderboard,my-best} route rate limits (see GamesRateLimitConfig doc comment). */
  gamesRateLimits: GamesRateLimitConfig;
  /** Real solo-game score persistence: the coin/Pulse Score reward formula (see GamesRewardConfig doc comment). */
  gamesReward: GamesRewardConfig;
  /** Coins the phone reports itself (POST /skrimchat-coins/earn — Gilli Danda hits). Capped so nobody can mint coins. */
  coinsClientEarn: { maxPerCall: number; dailyCap: number };
  /** Real solo-game score persistence: how long a POST /games/:gameType/start session token stays valid (seconds) — generous enough for a real play session, tight enough that a client can't stockpile unused tokens (see migration 1736200000000's doc comment). Env-tunable via GAMES_SESSION_TTL_SECONDS, default 600 (10 minutes). */
  gamesSessionTtlSeconds: number;
  /** Awaaz Uchhal's long levels (3 to 5 minutes, with pauses and rest spots) need a longer session than other games. Env-tunable via GAMES_AWAAZ_SESSION_TTL_SECONDS, default 1800 (30 minutes). */
  gamesAwaazSessionTtlSeconds: number;
  /** Worlds Voice Rooms REST layer route rate limits (see WorldVoiceRateLimitConfig doc comment). */
  worldVoiceRateLimits: WorldVoiceRateLimitConfig;

  /** Feature: real Web Push. `undefined` unless VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY/VAPID_SUBJECT are all set — see WebPushConfig's doc comment above. */
  webPush: WebPushConfig | undefined;
  /** Skrim Rail round 16: phone-app pushes through FCM (see NativePushConfig). */
  nativePush: NativePushConfig | undefined;
  /** POST/DELETE /push/subscribe, GET /push/subscriptions, GET /push/vapid-public-key route rate limits (see PushSubscriptionsRateLimitConfig doc comment). */
  pushSubscriptionsRateLimits: PushSubscriptionsRateLimitConfig;

  /** Real multiplayer (Tic Tac Toe/Snakes & Ladders/Quiz Battle): POST/DELETE /multiplayer/:gameType/queue, GET /multiplayer/queue-status, POST /multiplayer/from-challenge/:challengeId, GET /multiplayer/rooms/:roomId, POST /multiplayer/rooms/:roomId/{move,forfeit} route rate limits (see MultiplayerRateLimitConfig doc comment). */
  multiplayerRateLimits: MultiplayerRateLimitConfig;
  /** Real multiplayer's coin/Pulse Score reward formula (see MultiplayerRewardConfig doc comment). */
  multiplayerReward: MultiplayerRewardConfig;
  /** Quiz Battle's round timing/scoring knobs (see QuizBattleConfig doc comment). */
  quizBattle: QuizBattleConfig;

  /** Phase 17A — real Promote/Ads backend: flat-rate pricing table (see AdPricingConfig doc comment). */
  adPricing: AdPricingConfig;
  /** Phase 17A: real coins-to-rupees conversion rate for "Pay with Skrim Coins" — confirmed 100,000 coins = ₹1, env-tunable via AD_COINS_PER_RUPEE. */
  adCoinsPerRupee: number;
  /** GET /promote/eligibility, POST /promote/estimate-reach, POST /promote/calculate-cost, POST /ad-campaigns, GET /ad-campaigns, POST /ad-campaigns/:id/{pay,pause,resume,click}, GET /ad-campaigns/:id/dashboard route rate limits (see PromoteRateLimitConfig doc comment). */
  promoteRateLimits: PromoteRateLimitConfig;

  /** Phase 17B — real ad delivery: how many organic feed items appear before an eligible ad is spliced in (see AdFeedInjectionConfig doc comment). */
  adFeedInjection: AdFeedInjectionConfig;
  /** Phase 17B: rolling window within which a repeat click on the same campaign by the same viewer is treated as a duplicate, not a new click (see the AdFeedInjectionConfig block's doc comment above). */
  adClickDedupWindowMs: number;
  /** Phase 17B: how often src/jobs/adCampaignExpiryJob.ts's daily campaign-lifecycle sweep runs (see that file's startAdCampaignExpiryScheduler doc comment). */
  adCampaignExpiryJobIntervalMs: number;
  /** Phase 17B: upper bound (ms) of the randomized delay before the FIRST expiry sweep after this process starts — same jitter-spreading reasoning as calendarReminderJobJitterMs/dataRetentionJobJitterMs. */
  adCampaignExpiryJobJitterMs: number;
}

const localTestLoginEnabled = boolFromEnv(env.LOCAL_TEST_LOGIN, false);
if (localTestLoginEnabled && !env.COGNITO_USER_POOL_ID.startsWith("local")) {
  throw new Error("LOCAL_TEST_LOGIN=true needs a local COGNITO_USER_POOL_ID (starting with \"local\", e.g. local_test) — it must never be used with a real Cognito user pool.");
}
// Low TRM-B27: the test login (sign in as anyone, no password) is also refused
// whenever the server runs as production, whatever the pool id says.
if (localTestLoginEnabled && nodeEnv === "production") {
  throw new Error("LOCAL_TEST_LOGIN=true is not allowed when NODE_ENV=production.");
}

export const config: AppConfig = {
  localTestLogin: { enabled: localTestLoginEnabled, keyFile: env.LOCAL_TEST_LOGIN_KEY_FILE || "./local-test-login-key.pem" },
  port: parsePositiveInt(env.PORT, 4000),
  nodeEnv,
  isProduction: nodeEnv === "production",
  allowedOrigins: parseAllowedOrigins(env.ALLOWED_ORIGINS),
  adminUserIds: csv(env.ADMIN_USER_IDS),
  rateLimitMaxRequests: parsePositiveInt(env.RATE_LIMIT_MAX_REQUESTS, 10),
  rateLimitWindowMs: parsePositiveInt(env.RATE_LIMIT_WINDOW_MS, 60_000),
  keyLookupRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_KEY_LOOKUP", 300, 60_000),
  keyBundlePerTargetRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_KEY_BUNDLE_PER_TARGET", 30, 60_000),
  maxStoredOneTimePrekeys: parsePositiveInt(env.MAX_STORED_ONE_TIME_PREKEYS, 500),
  signOutRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_SIGN_OUT", 10, 60_000),
  inbox: {
    enabled: boolFromEnv(env.INBOX_ENABLED, true),
    ttlDays: parsePositiveInt(env.INBOX_TTL_DAYS, 30),
    maxPerDevice: parsePositiveInt(env.INBOX_MAX_PER_DEVICE, 5000),
    rateLimit: rateLimitRuleFromEnv("RATE_LIMIT_INBOX", 240, 60_000),
    groupNotifyCooldownSeconds: parsePositiveInt(env.GROUP_MESSAGE_NOTIFY_COOLDOWN_SECONDS, 300),
  },

  httpJsonBodyLimit: env.HTTP_JSON_BODY_LIMIT ?? "100kb",

  jwt: {
    issuer: `https://cognito-idp.${env.COGNITO_REGION}.amazonaws.com/${env.COGNITO_USER_POOL_ID}`,
    audience: env.COGNITO_APP_CLIENT_ID,
    clockToleranceSec: parsePositiveInt(env.JWT_CLOCK_TOLERANCE_SEC, 5),
    jwksUri: `https://cognito-idp.${env.COGNITO_REGION}.amazonaws.com/${env.COGNITO_USER_POOL_ID}/.well-known/jwks.json`,
    region: env.COGNITO_REGION,
    userPoolId: env.COGNITO_USER_POOL_ID,
  },

  wsHeartbeatIntervalMs: parsePositiveInt(env.WS_HEARTBEAT_INTERVAL_MS, 30_000),
  wsIdleTimeoutMs: parsePositiveInt(env.WS_IDLE_TIMEOUT_MS, 60_000),
  wsMaxPayloadBytes: parsePositiveInt(env.WS_MAX_PAYLOAD_BYTES, 65_536),
  wsMaxConnectionsPerUser: parsePositiveInt(env.WS_MAX_CONNECTIONS_PER_USER, 5),
  trustedProxyHops: (() => {
    const n = Number(env.TRUSTED_PROXY_HOPS ?? "1");
    return Number.isInteger(n) && n >= 0 && n <= 5 ? n : 1;
  })(),
  wsMaxRateLimitViolations: parsePositiveInt(env.WS_MAX_RATE_LIMIT_VIOLATIONS, 5),

  wsRateLimits: {
    connect: rateLimitRuleFromEnv("RATE_LIMIT_WS_CONNECT", 20, 60_000),
    connectIp: rateLimitRuleFromEnv("RATE_LIMIT_WS_CONNECT_IP", 600, 60_000),
    join: rateLimitRuleFromEnv("RATE_LIMIT_WS_JOIN", 10, 60_000),
    offer: rateLimitRuleFromEnv("RATE_LIMIT_WS_OFFER", 30, 60_000),
    answer: rateLimitRuleFromEnv("RATE_LIMIT_WS_ANSWER", 30, 60_000),
    candidate: rateLimitRuleFromEnv("RATE_LIMIT_WS_CANDIDATE", 120, 60_000),
    chat: rateLimitRuleFromEnv("RATE_LIMIT_WS_CHAT", 120, 60_000),
    receipt: rateLimitRuleFromEnv("RATE_LIMIT_WS_RECEIPT", 240, 60_000),
    reaction: rateLimitRuleFromEnv("RATE_LIMIT_WS_REACTION", 60, 60_000),
    heartbeat: rateLimitRuleFromEnv("RATE_LIMIT_WS_HEARTBEAT", 120, 60_000),
    // See WsRateLimitConfig's doc comments above for the reasoning behind
    // these two defaults (30/60s ~ same order as "chat"; 20/60s ~ close to
    // "join").
    task: rateLimitRuleFromEnv("RATE_LIMIT_WS_TASK", 30, 60_000),
    presence: rateLimitRuleFromEnv("RATE_LIMIT_WS_PRESENCE", 20, 60_000),
    group: rateLimitRuleFromEnv("RATE_LIMIT_WS_GROUP_CHAT", 120, 60_000),
  },

  enforceRoomClaim: boolFromEnv(env.ENFORCE_ROOM_CLAIM, false),

  databaseUrl: env.DATABASE_URL,
  databaseSsl: nodeEnv === "production",

  redisUrl: env.REDIS_URL,
  redisTls: nodeEnv === "production",

  roomTtlSeconds: parsePositiveInt(env.ROOM_TTL_SECONDS, 86_400),

  callRingTimeoutMs: parsePositiveInt(env.CALL_RING_TIMEOUT_MS, 45_000),

  reactionAggregationWindowMs: parsePositiveInt(env.REACTION_AGGREGATION_WINDOW_MS, 1_000),
  chatSlowModeMaxSeconds: parsePositiveInt(env.CHAT_SLOW_MODE_MAX_SECONDS, 300),

  logLevel: env.LOG_LEVEL ?? "info",
  metricsEnabled: boolFromEnv(env.METRICS_ENABLED, true),
  metricsToken: env.METRICS_TOKEN,
  tracingEnabled: boolFromEnv(env.TRACING_ENABLED, false),
  otelExporterOtlpEndpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
  otelServiceName: env.OTEL_SERVICE_NAME ?? "skrimchat-signaling",

  databasePoolMax: parsePositiveInt(env.DATABASE_POOL_MAX, 20),
  databasePoolIdleTimeoutMs: parsePositiveInt(env.DATABASE_POOL_IDLE_TIMEOUT_MS, 30_000),
  databasePoolConnectionTimeoutMs: parsePositiveInt(env.DATABASE_POOL_CONNECTION_TIMEOUT_MS, 5_000),
  databaseReadUrl: env.DATABASE_READ_URL,

  redisClusterMode: boolFromEnv(env.REDIS_CLUSTER_MODE, false),
  redisClusterNodes: csv(env.REDIS_CLUSTER_NODES),

  wsCompressionEnabled: boolFromEnv(env.WS_COMPRESSION_ENABLED, false),
  wsMaxBufferedBytes: parsePositiveInt(env.WS_MAX_BUFFERED_BYTES, 1_000_000),

  livekit: buildLiveKitConfig(env),
  s3: buildS3Config(env),

  backupCodeRateLimits: {
    redeemIp: rateLimitRuleFromEnv("RATE_LIMIT_BACKUP_CODE_REDEEM_IP", 20, 15 * 60 * 1000),
    redeemUsername: rateLimitRuleFromEnv("RATE_LIMIT_BACKUP_CODE_REDEEM_USERNAME", 5, 15 * 60 * 1000),
  },

  qrPairingRateLimits: {
    claimIp: rateLimitRuleFromEnv("RATE_LIMIT_QR_PAIRING_CLAIM_IP", 20, 15 * 60 * 1000),
    claimKey: rateLimitRuleFromEnv("RATE_LIMIT_QR_PAIRING_CLAIM_KEY", 5, 15 * 60 * 1000),
    statusIp: rateLimitRuleFromEnv("RATE_LIMIT_QR_PAIRING_STATUS_IP", 300, 15 * 60 * 1000),
    statusKey: rateLimitRuleFromEnv("RATE_LIMIT_QR_PAIRING_STATUS_KEY", 120, 5 * 60 * 1000),
    completeIp: rateLimitRuleFromEnv("RATE_LIMIT_QR_PAIRING_COMPLETE_IP", 20, 15 * 60 * 1000),
    completeKey: rateLimitRuleFromEnv("RATE_LIMIT_QR_PAIRING_COMPLETE_KEY", 5, 15 * 60 * 1000),
  },

  // Shorter windows than backupCodeRateLimits/qrPairingRateLimits above
  // (60s, not 15min) — this is a routine, legitimately-frequent lookup (main
  // app calls it once per outgoing 1:1/group call setup), not a
  // password-equivalent-guessing target, so it's bucketed on the same
  // order of magnitude as the WS per-message-type limits rather than the
  // much stricter online-guessing tiers above.
  userResolveRateLimits: {
    ip: rateLimitRuleFromEnv("RATE_LIMIT_USER_RESOLVE_IP", 60, 60 * 1000),
    user: rateLimitRuleFromEnv("RATE_LIMIT_USER_RESOLVE_USER", 20, 60 * 1000),
  },

  razorpay: {
    keyId: env.RAZORPAY_KEY_ID,
    keySecret: env.RAZORPAY_KEY_SECRET,
  },

  // create-order: sized close to "join"'s magnitude (10/60s) — a legitimate
  // checkout flow creates at most a handful of orders per minute per user.
  // verify: slightly looser (20/60s) — a client may reasonably retry a
  // verify call a couple of times (e.g. after a transient network error)
  // before a create-order call would ever need to happen again.
  paymentsRateLimits: {
    createOrder: rateLimitRuleFromEnv("RATE_LIMIT_PAYMENTS_CREATE_ORDER", 10, 60 * 1000),
    verify: rateLimitRuleFromEnv("RATE_LIMIT_PAYMENTS_VERIFY", 20, 60 * 1000),
  },

  // create: sized close to POST /streams's/payments create-order's own
  // magnitude (10/60s) — creating groups is an infrequent action. manage:
  // close to the WS "task"/"reaction" bucket order of magnitude (30/60s) —
  // add/remove/get-members are more frequent, human-paced management
  // actions but still not chat-message-frequency.
  groupChatRateLimits: {
    create: rateLimitRuleFromEnv("RATE_LIMIT_GROUP_CHATS_CREATE", 10, 60 * 1000),
    manage: rateLimitRuleFromEnv("RATE_LIMIT_GROUP_CHATS_MANAGE", 30, 60 * 1000),
  },

  // Same magnitudes as groupChatRateLimits above, same reasoning: create
  // is infrequent (10/60s), membership management actions are more
  // frequent human-paced actions but still not chat-message-frequency
  // (30/60s).
  worldsRateLimits: {
    create: rateLimitRuleFromEnv("RATE_LIMIT_WORLDS_CREATE", 10, 60 * 1000),
    manage: rateLimitRuleFromEnv("RATE_LIMIT_WORLDS_MANAGE", 30, 60 * 1000),
    status: rateLimitRuleFromEnv("RATE_LIMIT_WORLDS_STATUS", 240, 60 * 1000),
  },

  // Phase 15: post creation is a more frequent, human-paced action than
  // creating a world/group (20/60s vs. 10/60s), matching this repo's own
  // reasoning for why `chat`'s WS rate-limit bucket is higher-throughput
  // than `join`'s. `interact` (vote/RSVP/delete/list/get) reuses the
  // 30/60s magnitude already established for groupChatRateLimits.manage/
  // worldsRateLimits.manage.
  worldPostsRateLimits: {
    create: rateLimitRuleFromEnv("RATE_LIMIT_WORLD_POSTS_CREATE", 20, 60 * 1000),
    interact: rateLimitRuleFromEnv("RATE_LIMIT_WORLD_POSTS_INTERACT", 30, 60 * 1000),
  },

  // Phase 17a: `read` reuses worldPostsRateLimits.interact's 30/60s
  // magnitude (a membership-gated, page-view-frequency read). `write`
  // reuses worldsRateLimits.manage's 30/60s magnitude (an owner/admin
  // content-management action, same profile as branding updates).
  worldWikiRateLimits: {
    read: rateLimitRuleFromEnv("RATE_LIMIT_WORLD_WIKI_READ", 30, 60 * 1000),
    write: rateLimitRuleFromEnv("RATE_LIMIT_WORLD_WIKI_WRITE", 30, 60 * 1000),
  },

  // Phase 0a: `read` reuses worldWikiRateLimits.read's 30/60s magnitude
  // (a page-view/badge-poll-frequency read). `write` reuses
  // worldWikiRateLimits.write's 30/60s magnitude (an infrequent,
  // human-paced mutating action).
  notificationRateLimits: {
    read: rateLimitRuleFromEnv("RATE_LIMIT_NOTIFICATIONS_READ", 30, 60 * 1000),
    write: rateLimitRuleFromEnv("RATE_LIMIT_NOTIFICATIONS_WRITE", 30, 60 * 1000),
  },

  globalSignalingRoomId: env.GLOBAL_SIGNALING_ROOM_ID ?? "skrimchat-app",

  // profile/safetyMode: infrequent, human-paced settings changes — sized
  // close to worldsRateLimits.create's magnitude (10/60s). presenceUpdate:
  // a legitimately more frequent action (mood/location refresh) but still
  // not chat-message-frequency — same 20/60s magnitude as the WS
  // "presence" bucket (config.wsRateLimits.presence above), reused here
  // for the identical reasoning. nearby: a page-view-frequency read, same
  // 30/60s magnitude as worldPostsRateLimits.interact. block: a
  // moderately frequent safety action, same 20/60s magnitude as
  // presenceUpdate. report: deliberately the tightest bucket in this repo
  // — see OrbitRateLimitConfig's doc comment for why.
  orbitRateLimits: {
    profile: rateLimitRuleFromEnv("RATE_LIMIT_ORBIT_PROFILE", 10, 60 * 1000),
    presenceUpdate: rateLimitRuleFromEnv("RATE_LIMIT_ORBIT_PRESENCE_UPDATE", 20, 60 * 1000),
    nearby: rateLimitRuleFromEnv("RATE_LIMIT_ORBIT_NEARBY", 30, 60 * 1000),
    safetyMode: rateLimitRuleFromEnv("RATE_LIMIT_ORBIT_SAFETY_MODE", 10, 60 * 1000),
    block: rateLimitRuleFromEnv("RATE_LIMIT_ORBIT_BLOCK", 20, 60 * 1000),
    report: rateLimitRuleFromEnv("RATE_LIMIT_ORBIT_REPORT", 5, 60 * 1000),
    // Phase 2: requestCreate is per-(sender,target)-pair, not per-requester
    // — see OrbitRateLimitConfig's doc comment for why the window is 15
    // minutes rather than this file's usual 60s. requestManage is
    // per-requester, same 30/60s magnitude as worldPostsRateLimits.interact.
    requestCreate: rateLimitRuleFromEnv("RATE_LIMIT_ORBIT_REQUEST_CREATE", 3, 15 * 60 * 1000),
    requestManage: rateLimitRuleFromEnv("RATE_LIMIT_ORBIT_REQUEST_MANAGE", 30, 60 * 1000),
    // Feature: real Discovery Radius + Age Filter — see OrbitRateLimitConfig's preferences doc comment above.
    preferences: rateLimitRuleFromEnv("RATE_LIMIT_ORBIT_PREFERENCES", 20, 60 * 1000),
  },

  // Phase 0b, Part 1: `read` (60/60s) covers list/get for all three
  // content types — a higher ceiling than every other read bucket in this
  // file, since a content feed is scrolled/paginated more frequently than
  // a single page view. `write` (20/60s) covers create/delete/
  // collab-respond, the same magnitude as worldPostsRateLimits.create.
  contentRateLimits: {
    read: rateLimitRuleFromEnv("RATE_LIMIT_CONTENT_READ", 60, 60 * 1000),
    write: rateLimitRuleFromEnv("RATE_LIMIT_CONTENT_WRITE", 20, 60 * 1000),
    // Creator Dashboard, Part 1: deliberately the most generous bucket in
    // this file — see ContentRateLimitConfig's `view` doc comment above.
    view: rateLimitRuleFromEnv("RATE_LIMIT_CONTENT_VIEW", 120, 60 * 1000),
  },

  // Feature: real content Report action — deliberately this repo's
  // tightest bucket, see ContentReportsRateLimitConfig's doc comment.
  contentReportsRateLimits: {
    create: rateLimitRuleFromEnv("RATE_LIMIT_CONTENT_REPORTS_CREATE", 5, 60 * 1000),
  },

  // Phase 1 (Reactions): sized well above contentRateLimits.write's
  // 20/60s — a rapid-tap UI interaction (switching between reaction
  // buttons), not a "create a post" action. Close to the WS "reaction"
  // bucket's own 60/60s magnitude (config.wsRateLimits.reaction above).
  reactionRateLimits: {
    write: rateLimitRuleFromEnv("RATE_LIMIT_REACTIONS_WRITE", 60, 60 * 1000),
  },

  // Phase 2 (Comments): create sits between contentRateLimits.write's
  // 20/60s and reactionRateLimits.write's 60/60s — see
  // CommentRateLimitConfig's doc comment above for the full reasoning.
  // interact (list/count/delete) reuses the 30/60s magnitude already
  // established for worldPostsRateLimits.interact/groupChatRateLimits.manage.
  commentRateLimits: {
    create: rateLimitRuleFromEnv("RATE_LIMIT_COMMENTS_CREATE", 40, 60 * 1000),
    interact: rateLimitRuleFromEnv("RATE_LIMIT_COMMENTS_INTERACT", 30, 60 * 1000),
  },

  // Phase 3 (Reshare), mechanism #1: create (60/60s) matches
  // reactionRateLimits.write's magnitude — see RepostRateLimitConfig's
  // doc comment above for the full reasoning. interact (list/delete)
  // reuses the 30/60s magnitude already established for
  // commentRateLimits.interact/worldPostsRateLimits.interact.
  repostRateLimits: {
    create: rateLimitRuleFromEnv("RATE_LIMIT_REPOSTS_CREATE", 60, 60 * 1000),
    interact: rateLimitRuleFromEnv("RATE_LIMIT_REPOSTS_INTERACT", 30, 60 * 1000),
  },

  // User profile backend: read (30/60s) matches worldWikiRateLimits.read's
  // page-view-frequency magnitude. write (10/60s) matches
  // worldsRateLimits.create's magnitude — editing your own profile is an
  // infrequent action.
  userProfileRateLimits: {
    read: rateLimitRuleFromEnv("RATE_LIMIT_USER_PROFILE_READ", 30, 60 * 1000),
    write: rateLimitRuleFromEnv("RATE_LIMIT_USER_PROFILE_WRITE", 10, 60 * 1000),
    // Feature: real Account Verification — see UserProfileRateLimitConfig's verificationStatus doc comment above.
    verificationStatus: rateLimitRuleFromEnv("RATE_LIMIT_USER_VERIFICATION_STATUS", 10, 60 * 1000),
  },

  // Follow graph: read (30/60s) matches worldPostsRateLimits.interact's
  // page-view-frequency magnitude. write (30/60s) matches
  // groupChatRateLimits.manage's magnitude — see FollowsRateLimitConfig's
  // doc comment above for why this is deliberately below
  // reactionRateLimits.write's looser 60/60s.
  followsRateLimits: {
    read: rateLimitRuleFromEnv("RATE_LIMIT_FOLLOWS_READ", 30, 60 * 1000),
    write: rateLimitRuleFromEnv("RATE_LIMIT_FOLLOWS_WRITE", 30, 60 * 1000),
  },

  // Fix: Private Account approval-gating — see FollowRequestsRateLimitConfig's
  // doc comment above for why there's only one bucket here.
  followRequestsRateLimits: {
    manage: rateLimitRuleFromEnv("RATE_LIMIT_FOLLOW_REQUESTS_MANAGE", 30, 60 * 1000),
  },

  // Conversation list: read (30/60s) matches followsRateLimits.read's
  // page-view-frequency magnitude. write (30/60s) matches
  // groupChatRateLimits.manage's magnitude — see
  // ConversationsRateLimitConfig's doc comment for the full reasoning.
  presenceReadRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_PRESENCE_READ", 240, 60 * 1000),
  veilAccountRateLimits: {
    verify: rateLimitRuleFromEnv("RATE_LIMIT_VEIL_PIN_VERIFY", 10, 15 * 60 * 1000),
    write: rateLimitRuleFromEnv("RATE_LIMIT_VEIL_ACCOUNT_WRITE", 30, 60 * 1000),
  },
  veilPinPepper: process.env.VEIL_PIN_PEPPER ?? "",

  conversationsRateLimits: {
    read: rateLimitRuleFromEnv("RATE_LIMIT_CONVERSATIONS_READ", 30, 60 * 1000),
    write: rateLimitRuleFromEnv("RATE_LIMIT_CONVERSATIONS_WRITE", 30, 60 * 1000),
  },

  // Message requests: create (10/60s) matches worldsRateLimits.create's
  // magnitude. manage (30/60s) matches orbitRateLimits.requestManage's
  // magnitude — see MessageRequestsRateLimitConfig's doc comment for the
  // full reasoning.
  messageRequestsRateLimits: {
    create: rateLimitRuleFromEnv("RATE_LIMIT_MESSAGE_REQUESTS_CREATE", 10, 60 * 1000),
    manage: rateLimitRuleFromEnv("RATE_LIMIT_MESSAGE_REQUESTS_MANAGE", 30, 60 * 1000),
  },

  // Creator Dashboard: a single shared page-view-frequency bucket across
  // all five GET routes — same 30/60s magnitude as coinsRateLimits.read/
  // userStatsRateLimits.read.
  creatorAnalyticsRateLimits: {
    read: rateLimitRuleFromEnv("RATE_LIMIT_CREATOR_ANALYTICS_READ", 30, 60 * 1000),
  },

  // Discover: search (30/60s) matches conversationsRateLimits.read's
  // magnitude. suggestedCreators (20/60s) matches userProfileRateLimits.write's
  // magnitude — see DiscoverRateLimitConfig's doc comment for the full
  // reasoning.
  discoverRateLimits: {
    search: rateLimitRuleFromEnv("RATE_LIMIT_DISCOVER_SEARCH", 30, 60 * 1000),
    suggestedCreators: rateLimitRuleFromEnv("RATE_LIMIT_DISCOVER_SUGGESTED_CREATORS", 20, 60 * 1000),
    home: rateLimitRuleFromEnv("RATE_LIMIT_DISCOVER_HOME", 20, 60 * 1000),
    hashtags: rateLimitRuleFromEnv("RATE_LIMIT_DISCOVER_HASHTAGS", 30, 60 * 1000),
  },

  // Saved items (bookmarks): read (30/60s) matches worldWikiRateLimits.read's
  // magnitude. write (30/60s) matches followsRateLimits.write's magnitude —
  // see SavedItemsRateLimitConfig's doc comment for the full reasoning.
  savedItemsRateLimits: {
    read: rateLimitRuleFromEnv("RATE_LIMIT_SAVED_ITEMS_READ", 30, 60 * 1000),
    write: rateLimitRuleFromEnv("RATE_LIMIT_SAVED_ITEMS_WRITE", 30, 60 * 1000),
  },

  // Social Calendar: read (30/60s) matches worldWikiRateLimits.read's
  // magnitude. write (20/60s) matches worldPostsRateLimits.create's
  // magnitude — see CalendarRateLimitConfig's doc comment for the full
  // reasoning.
  calendarRateLimits: {
    read: rateLimitRuleFromEnv("RATE_LIMIT_CALENDAR_READ", 30, 60 * 1000),
    write: rateLimitRuleFromEnv("RATE_LIMIT_CALENDAR_WRITE", 20, 60 * 1000),
  },

  // Creator rounds 4–9 (see CreatorGamesConfig).
  creatorGames: {
    storage: creatorGamesStorageFromEnv(process.env.CREATOR_GAMES_STORAGE, !!(process.env.S3_BUCKET_NAME && process.env.S3_REGION)),
    s3Bucket: process.env.CREATOR_GAMES_S3_BUCKET || process.env.S3_BUCKET_NAME || undefined,
    localDir: process.env.CREATOR_GAMES_LOCAL_DIR || "/tmp/skrim-creator-games",
    playBaseUrl: process.env.CREATOR_GAMES_PLAY_BASE_URL ? process.env.CREATOR_GAMES_PLAY_BASE_URL.replace(/\/+$/, "") : undefined,
    maxZipBytes: parsePositiveInt(process.env.CREATOR_GAMES_MAX_ZIP_BYTES, 50 * 1024 * 1024),
    maxUnzippedBytes: parsePositiveInt(process.env.CREATOR_GAMES_MAX_UNZIPPED_BYTES, 120 * 1024 * 1024),
    maxFiles: parsePositiveInt(process.env.CREATOR_GAMES_MAX_FILES, 500),
    maxGamesPerUser: parsePositiveInt(process.env.CREATOR_GAMES_MAX_PER_USER, 20),
    reviewerUserIds: csv(process.env.CREATOR_GAMES_REVIEWER_USER_IDS),
    removeMinReports: parsePositiveInt(process.env.CREATOR_GAMES_REMOVE_MIN_REPORTS, 10),
    removeMinPlayerPercent: parsePositiveInt(process.env.CREATOR_GAMES_REMOVE_MIN_PLAYER_PERCENT, 5),
    removeSexualReports: parsePositiveInt(process.env.CREATOR_GAMES_REMOVE_SEXUAL_REPORTS, 5),
    reporterMinAccountDays: parseNonNegativeInt(process.env.CREATOR_GAMES_REPORTER_MIN_ACCOUNT_DAYS, 7),
    strikesForPause: parsePositiveInt(process.env.CREATOR_GAMES_STRIKES_FOR_PAUSE, 3),
    pauseDays: parsePositiveInt(process.env.CREATOR_GAMES_PAUSE_DAYS, 30),
    readRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_CREATOR_GAMES_READ", 120, 60 * 1000),
    writeRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_CREATOR_GAMES_WRITE", 30, 60 * 1000),
    uploadRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_CREATOR_GAMES_UPLOAD", 10, 60 * 60 * 1000),
    playRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_CREATOR_GAMES_PLAY", 120, 60 * 1000),
  },

  // 3D round V1: Vyapora 360° spin (see VyaporaSpinConfig).
  vyaporaSpin: {
    enabled: boolFromEnv(process.env.VYAPORA_SPIN_ENABLED, false),
    minFrames: Math.max(4, Math.min(36, parsePositiveInt(process.env.VYAPORA_SPIN_MIN_FRAMES, 12))),
    maxFrames: Math.max(4, Math.min(36, parsePositiveInt(process.env.VYAPORA_SPIN_MAX_FRAMES, 24))),
  },

  // Skrim Rail (see RailConfig).
  rail: {
    enabled: boolFromEnv(process.env.RAIL_ENABLED?.trim() || undefined, true),
    demoData: nodeEnv !== "production" && boolFromEnv(process.env.RAIL_DEMO_DATA, false),
    readRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_RAIL_READ", 120, 60 * 1000),
    mapPmtilesUrl: httpsUrlOrNull(process.env.RAIL_MAP_PMTILES_URL),
    mapGlyphsUrl: httpsUrlOrNull(process.env.RAIL_MAP_GLYPHS_URL),
    mapTerrainUrl: httpsUrlOrNull(process.env.RAIL_MAP_TERRAIN_URL),
    mapTerrainEncoding: terrainEncodingFromEnv(process.env.RAIL_MAP_TERRAIN_ENCODING),
    mapTerrainExaggeration: boundedFloatFromEnv(process.env.RAIL_MAP_TERRAIN_EXAGGERATION, 1.5, 1, 3),
    mapTerrainAttribution: (process.env.RAIL_MAP_TERRAIN_ATTRIBUTION ?? "").trim().slice(0, 300) || null,
    consentVersion: parsePositiveInt(process.env.RAIL_CONSENT_VERSION, 1),
    pointRetentionHours: parsePositiveInt(process.env.RAIL_POINT_RETENTION_HOURS, 24),
    maxPointsPerUpload: Math.min(100, parsePositiveInt(process.env.RAIL_MAX_POINTS_PER_UPLOAD, 20)),
    maxPointAgeMin: parsePositiveInt(process.env.RAIL_MAX_POINT_AGE_MIN, 360),
    journeyIdleMin: parsePositiveInt(process.env.RAIL_JOURNEY_IDLE_MIN, 180),
    journeyMaxHours: parsePositiveInt(process.env.RAIL_JOURNEY_MAX_HOURS, 48),
    retentionIntervalMs: parsePositiveInt(process.env.RAIL_RETENTION_INTERVAL_MS, 30 * 60 * 1000),
    writeRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_RAIL_WRITE", 30, 60 * 1000),
    pointsRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_RAIL_POINTS", 20, 60 * 1000),
    maxOffTrackM: parsePositiveInt(process.env.RAIL_MAX_OFF_TRACK_M, 1500),
    rejectLimit: parsePositiveInt(process.env.RAIL_REJECT_LIMIT, 30),
    lastKnownMin: parsePositiveInt(process.env.RAIL_LAST_KNOWN_MIN, 30),
    maxWatches: parsePositiveInt(process.env.RAIL_MAX_WATCHES, 10),
    alertIntervalMs: parsePositiveInt(process.env.RAIL_ALERT_INTERVAL_MS, 60 * 1000),
    maxShares: parsePositiveInt(process.env.RAIL_MAX_SHARES, 10),
    reportRetentionDays: parsePositiveInt(process.env.RAIL_REPORT_RETENTION_DAYS, 7),
    reportsRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_RAIL_REPORTS", 12, 60 * 1000),
    adminUserIds: csv(process.env.RAIL_ADMIN_USER_IDS),
  },

  // Jyotish Mitra round 1 (see JyotishConfig).
  jyotish: {
    chartRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_JYOTISH_CHART", 60, 60 * 1000),
    placesRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_JYOTISH_PLACES", 60, 60 * 1000),
    defaultNodeType: process.env.JYOTISH_DEFAULT_NODE === "true" ? "true" : "mean",
    textsReadRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_JYOTISH_TEXTS", 120, 60 * 1000),
    editorWriteRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_JYOTISH_EDITOR_WRITE", 120, 60 * 1000),
    editorUserIds: csv(env.JYOTISH_EDITOR_USER_IDS),
    approverUserIds: csv(env.JYOTISH_APPROVER_USER_IDS),
    profilesReadRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_JYOTISH_PROFILES_READ", 120, 60 * 1000),
    profilesWriteRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_JYOTISH_PROFILES_WRITE", 30, 60 * 1000),
    maxProfilesPerUser: parsePositiveInt(process.env.JYOTISH_MAX_PROFILES, 25),
    panchangRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_JYOTISH_PANCHANG", 60, 60 * 1000),
    panchangMonthRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_JYOTISH_PANCHANG_MONTH", 10, 60 * 1000),
    calendarRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_JYOTISH_CALENDAR", 6, 60 * 1000),
    dashaRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_JYOTISH_DASHA", 30, 60 * 1000),
    horoscopeRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_JYOTISH_HOROSCOPE", 60, 60 * 1000),
    dailyPushIntervalMs: parsePositiveInt(process.env.JYOTISH_DAILY_PUSH_INTERVAL_MS, 60 * 60 * 1000),
    muhuratRateLimit: rateLimitRuleFromEnv("RATE_LIMIT_JYOTISH_MUHURAT", 6, 60 * 1000),
    liveLanguages: csv(env.JYOTISH_LIVE_LANGUAGES),
    languageMinCoverage: Math.min(100, parsePositiveInt(process.env.JYOTISH_LANGUAGE_MIN_COVERAGE, 90)),
  },

  // Not read via the zod-validated `env` object, same as every RATE_LIMIT_*
  // bucket above — read directly from process.env via parsePositiveInt, so
  // no schema entry is needed for these two either.
  // Hourly now: each run only sends what's due and not sent yet (calendar_reminders_sent).
  calendarReminderJobIntervalMs: parsePositiveInt(process.env.CALENDAR_REMINDER_JOB_INTERVAL_MS, 60 * 60 * 1000),
  calendarTimezone: process.env.CALENDAR_TIMEZONE || "Asia/Kolkata",
  calendarReminderHour: Math.min(23, Math.max(0, Number.parseInt(process.env.CALENDAR_REMINDER_HOUR ?? "9", 10) || 0)),
  calendarReminderJobJitterMs: parsePositiveInt(process.env.CALENDAR_REMINDER_JOB_JITTER_MS, 2 * 60 * 1000),

  // Coin Wallet: read (30/60s) matches calendarRateLimits.read's magnitude,
  // write (20/60s) matches calendarRateLimits.write's magnitude — see
  // CoinsRateLimitConfig's doc comment for the full reasoning.
  coinsRateLimits: {
    read: rateLimitRuleFromEnv("RATE_LIMIT_COINS_READ", 30, 60 * 1000),
    write: rateLimitRuleFromEnv("RATE_LIMIT_COINS_WRITE", 20, 60 * 1000),
  },

  // Not read via the zod-validated `env` object — same as calendarReminder*
  // above, read directly from process.env via parseCoinPacksFromEnv, so no
  // schema entry is needed either (COIN_PACKS_JSON is optional, with a
  // built-in default catalog).
  coinPacks: parseCoinPacksFromEnv(process.env.COIN_PACKS_JSON),

  // Engagement stats: read (30/60s) matches coinsRateLimits.read's
  // magnitude, write (20/60s) matches coinsRateLimits.write's magnitude —
  // see UserStatsRateLimitConfig's doc comment for the full reasoning.
  userStatsRateLimits: {
    read: rateLimitRuleFromEnv("RATE_LIMIT_USER_STATS_READ", 30, 60 * 1000),
    write: rateLimitRuleFromEnv("RATE_LIMIT_USER_STATS_WRITE", 20, 60 * 1000),
  },

  // Creator Ratings: read (30/60s) matches userStatsRateLimits.read's
  // magnitude, write (20/60s) matches userStatsRateLimits.write's
  // magnitude — see CreatorRatingsRateLimitConfig's doc comment for the
  // full reasoning.
  creatorRatingsRateLimits: {
    read: rateLimitRuleFromEnv("RATE_LIMIT_CREATOR_RATINGS_READ", 30, 60 * 1000),
    write: rateLimitRuleFromEnv("RATE_LIMIT_CREATOR_RATINGS_WRITE", 20, 60 * 1000),
  },

  // Feature: Veil invite protocol — see VeilInvitesRateLimitConfig's doc
  // comment for the full magnitude reasoning.
  veilInvitesRateLimits: {
    create: rateLimitRuleFromEnv("RATE_LIMIT_VEIL_INVITES_CREATE", 10, 60 * 1000),
    manage: rateLimitRuleFromEnv("RATE_LIMIT_VEIL_INVITES_MANAGE", 30, 60 * 1000),
  },

  // Real Privacy & Safety backend — see PrivacySettingsRateLimitConfig's
  // doc comment for the full magnitude reasoning.
  privacySettingsRateLimits: {
    read: rateLimitRuleFromEnv("RATE_LIMIT_PRIVACY_SETTINGS_READ", 30, 60 * 1000),
    write: rateLimitRuleFromEnv("RATE_LIMIT_PRIVACY_SETTINGS_WRITE", 20, 60 * 1000),
  },

  // Keyword Filters / Hidden Words — see KeywordFilterRateLimitConfig's
  // doc comment for why this one bucket pair covers both resources.
  keywordFilterRateLimits: {
    read: rateLimitRuleFromEnv("RATE_LIMIT_KEYWORD_FILTERS_READ", 30, 60 * 1000),
    write: rateLimitRuleFromEnv("RATE_LIMIT_KEYWORD_FILTERS_WRITE", 20, 60 * 1000),
  },

  // Data Retention settings — see DataRetentionRateLimitConfig's doc
  // comment for the full magnitude reasoning.
  dataRetentionRateLimits: {
    read: rateLimitRuleFromEnv("RATE_LIMIT_DATA_RETENTION_READ", 30, 60 * 1000),
    write: rateLimitRuleFromEnv("RATE_LIMIT_DATA_RETENTION_WRITE", 20, 60 * 1000),
  },
  dataRetentionJobIntervalMs: parsePositiveInt(process.env.DATA_RETENTION_JOB_INTERVAL_MS, 24 * 60 * 60 * 1000),
  dataRetentionJobJitterMs: parsePositiveInt(process.env.DATA_RETENTION_JOB_JITTER_MS, 15 * 60 * 1000),

  // Feature: real media upload backend — see MediaRateLimitConfig's doc
  // comment for the magnitude reasoning.
  mediaRateLimits: {
    presign: rateLimitRuleFromEnv("RATE_LIMIT_MEDIA_PRESIGN", 40, 60 * 1000),
    gifSearch: rateLimitRuleFromEnv("RATE_LIMIT_MEDIA_GIF_SEARCH", 90, 60 * 1000),
    trendingSongs: rateLimitRuleFromEnv("RATE_LIMIT_MEDIA_TRENDING_SONGS", 30, 60 * 1000),
  },

  webauthn: buildWebauthnConfig(env),
  veilWebauthnChallengeTtlSeconds: parsePositiveInt(env.VEIL_WEBAUTHN_CHALLENGE_TTL_SECONDS, 300),
  veilUnlockTokenTtlSeconds: parsePositiveInt(env.VEIL_UNLOCK_TOKEN_TTL_SECONDS, 60),

  // Feature: real WebAuthn biometric unlock for Veil — see
  // VeilWebauthnRateLimitConfig's doc comment for the full magnitude
  // reasoning (authenticateVerify is deliberately this repo's
  // second-tightest bucket, matching orbitRateLimits.report).
  veilWebauthnRateLimits: {
    registerOptions: rateLimitRuleFromEnv("RATE_LIMIT_VEIL_WEBAUTHN_REGISTER_OPTIONS", 10, 60 * 1000),
    registerVerify: rateLimitRuleFromEnv("RATE_LIMIT_VEIL_WEBAUTHN_REGISTER_VERIFY", 10, 60 * 1000),
    authenticateOptions: rateLimitRuleFromEnv("RATE_LIMIT_VEIL_WEBAUTHN_AUTHENTICATE_OPTIONS", 20, 60 * 1000),
    authenticateVerify: rateLimitRuleFromEnv("RATE_LIMIT_VEIL_WEBAUTHN_AUTHENTICATE_VERIFY", 5, 60 * 1000),
    manage: rateLimitRuleFromEnv("RATE_LIMIT_VEIL_WEBAUTHN_MANAGE", 30, 60 * 1000),
  },

  // Feature: real Panic Lock for Veil — see VeilPanicLockRateLimitConfig's
  // doc comment for the full magnitude reasoning.
  veilPanicLockRateLimits: {
    settings: rateLimitRuleFromEnv("RATE_LIMIT_VEIL_PANIC_LOCK_SETTINGS", 20, 60 * 1000),
    trigger: rateLimitRuleFromEnv("RATE_LIMIT_VEIL_PANIC_LOCK_TRIGGER", 10, 60 * 1000),
  },

  // Connect real-features pass — see GiphyConfig's doc comment for why this
  // is optional.
  giphy: buildGiphyConfig(env),

  // Not read via the zod-validated `env` object — same as coinPacks above,
  // read directly from process.env via parseTrendingSongsFromEnv, so no
  // schema entry is needed either (TRENDING_SONGS_JSON is optional, with a
  // built-in default catalog).
  trendingSongs: parseTrendingSongsFromEnv(process.env.TRENDING_SONGS_JSON),

  // Connect real-features pass — Game Challenge delivery. See
  // GameChallengesRateLimitConfig's doc comment for the full magnitude
  // reasoning.
  gameChallengesRateLimits: {
    create: rateLimitRuleFromEnv("RATE_LIMIT_GAME_CHALLENGES_CREATE", 10, 60 * 1000),
    manage: rateLimitRuleFromEnv("RATE_LIMIT_GAME_CHALLENGES_MANAGE", 30, 60 * 1000),
  },

  // Real solo-game score persistence (src/gamesRegistry.ts). See
  // GamesRateLimitConfig's doc comment for the full magnitude reasoning.
  gamesRateLimits: {
    start: rateLimitRuleFromEnv("RATE_LIMIT_GAMES_START", 20, 60 * 1000),
    submit: rateLimitRuleFromEnv("RATE_LIMIT_GAMES_SUBMIT", 20, 60 * 1000),
    read: rateLimitRuleFromEnv("RATE_LIMIT_GAMES_READ", 30, 60 * 1000),
  },

  // See GamesRewardConfig's doc comment for the full formula reasoning.
  gamesReward: {
    coinsPerPoint: parsePositiveInt(process.env.GAMES_COINS_PER_POINT, 5),
    maxCoinsPerSession: parsePositiveInt(process.env.GAMES_MAX_COINS_PER_SESSION, 2_000),
    pulseScorePoints: parsePositiveInt(process.env.GAMES_PULSE_SCORE_POINTS, 3),
    levelRewardBase: parsePositiveInt(process.env.GAMES_LEVEL_REWARD_BASE, 20),
    levelRewardStep: parsePositiveInt(process.env.GAMES_LEVEL_REWARD_STEP, 2),
    awaazDailyCoinLimit: parsePositiveInt(process.env.GAMES_AWAAZ_DAILY_COIN_LIMIT, 2_000),
    vanaraDailyCoinLimit: parsePositiveInt(process.env.GAMES_VANARA_DAILY_COIN_LIMIT, 2_000),
    mittiDailyCoinLimit: parsePositiveInt(process.env.GAMES_MITTI_DAILY_COIN_LIMIT, 2_000),
    teerDailyCoinLimit: parsePositiveInt(process.env.GAMES_TEER_DAILY_COIN_LIMIT, 2_000),
    betaalDailyCoinLimit: parsePositiveInt(process.env.GAMES_BETAAL_DAILY_COIN_LIMIT, 1_000),
    vanikDailyCoinLimit: parsePositiveInt(process.env.GAMES_VANIK_DAILY_COIN_LIMIT, 2_000),
    scamDailyCoinLimit: parsePositiveInt(process.env.GAMES_SCAM_DAILY_COIN_LIMIT, 2_000),
    gullyDailyCoinLimit: parsePositiveInt(process.env.GAMES_GULLY_DAILY_COIN_LIMIT, 2_000),
    dharmaDailyCoinLimit: parsePositiveInt(process.env.GAMES_DHARMA_DAILY_COIN_LIMIT, 2_000),
    sanjDailyCoinLimit: parsePositiveInt(process.env.GAMES_SANJ_DAILY_COIN_LIMIT, 2_000),
    unboundDailyCoinLimit: parsePositiveInt(process.env.GAMES_UNBOUND_DAILY_COIN_LIMIT, 2_000),
    plateDailyCoinLimit: parsePositiveInt(process.env.GAMES_PLATE_DAILY_COIN_LIMIT, 2_000),
    plateDailyPlateCoins: parsePositiveInt(process.env.GAMES_PLATE_DAILY_PLATE_COINS, 120),
    trainDailyCoinLimit: parsePositiveInt(process.env.GAMES_TRAIN_DAILY_COIN_LIMIT, 2_000),
    bulletDailyCoinLimit: parsePositiveInt(process.env.GAMES_BULLET_DAILY_COIN_LIMIT, 2_000),
    rideDailyCoinLimit: parsePositiveInt(process.env.GAMES_RIDE_DAILY_COIN_LIMIT, 2_000),
    autoDailyCoinLimit: parsePositiveInt(process.env.GAMES_AUTO_DAILY_COIN_LIMIT, 2_000),
    parkDailyCoinLimit: parsePositiveInt(process.env.GAMES_PARK_DAILY_COIN_LIMIT, 2_000),
    chaiDailyCoinLimit: parsePositiveInt(process.env.GAMES_CHAI_DAILY_COIN_LIMIT, 2_000),
    indusDailyCoinLimit: parsePositiveInt(process.env.GAMES_INDUS_DAILY_COIN_LIMIT, 2_000),
    dockDailyCoinLimit: parsePositiveInt(process.env.GAMES_DOCK_DAILY_COIN_LIMIT, 2_000),
    roverDailyCoinLimit: parsePositiveInt(process.env.GAMES_ROVER_DAILY_COIN_LIMIT, 2_000),
    cityDailyCoinLimit: parsePositiveInt(process.env.GAMES_CITY_DAILY_COIN_LIMIT, 2_000),
    trainDailyRushCoins: parsePositiveInt(process.env.GAMES_TRAIN_DAILY_RUSH_COINS, 120),
    bulletDailyLineCoins: parsePositiveInt(process.env.GAMES_BULLET_DAILY_LINE_COINS, 120),
    rideDailyRideCoins: parsePositiveInt(process.env.GAMES_RIDE_DAILY_RIDE_COINS, 120),
    autoDailyShiftCoins: parsePositiveInt(process.env.GAMES_AUTO_DAILY_SHIFT_COINS, 120),
    parkDailySpotCoins: parsePositiveInt(process.env.GAMES_PARK_DAILY_SPOT_COINS, 120),
    chaiDailyRushCoins: parsePositiveInt(process.env.GAMES_CHAI_DAILY_RUSH_COINS, 120),
    indusDailyPuzzleCoins: parsePositiveInt(process.env.GAMES_INDUS_DAILY_PUZZLE_COINS, 120),
    dockDailyDockingCoins: parsePositiveInt(process.env.GAMES_DOCK_DAILY_DOCKING_COINS, 120),
    roverDailyDriveCoins: parsePositiveInt(process.env.GAMES_ROVER_DAILY_DRIVE_COINS, 120),
    cityDailyCityCoins: parsePositiveInt(process.env.GAMES_CITY_DAILY_CITY_COINS, 120),
    unboundDailyCaseCoins: parsePositiveInt(process.env.GAMES_UNBOUND_DAILY_CASE_COINS, 150),
    unboundWeeklyCoins: parsePositiveInt(process.env.GAMES_UNBOUND_WEEKLY_COINS, 400),
    dharmaChakraCoins: parsePositiveInt(process.env.GAMES_DHARMA_CHAKRA_COINS, 100),
    sanjOutbreakCoins: parsePositiveInt(process.env.GAMES_SANJ_OUTBREAK_COINS, 100),
    betaalRiddleCoins: parsePositiveInt(process.env.GAMES_BETAAL_RIDDLE_COINS, 50),
    betaalStartDate: /^\d{4}-\d{2}-\d{2}$/.test(process.env.BETAAL_START_DATE ?? "") ? process.env.BETAAL_START_DATE! : "2027-01-01",
    mittiLessonsChecked: (process.env.MITTI_LESSONS_CHECKED ?? "").split(",").map((x) => x.trim()).filter((x) => /^[a-zA-Z0-9_-]{1,40}$/.test(x)).slice(0, 500),
    mittiLessonsShowDrafts: process.env.MITTI_LESSONS_SHOW_DRAFTS ? process.env.MITTI_LESSONS_SHOW_DRAFTS === "true" : nodeEnv !== "production",
    dharmaStoryChecked: (process.env.DHARMA_STORY_CHECKED ?? "").split(",").map((x) => x.trim()).filter((x) => /^[a-zA-Z0-9_-]{1,40}$/.test(x)).slice(0, 1000),
    dharmaStoryShowDrafts: process.env.DHARMA_STORY_SHOW_DRAFTS ? process.env.DHARMA_STORY_SHOW_DRAFTS === "true" : nodeEnv !== "production",
    indusNotesChecked: (process.env.INDUS_NOTES_CHECKED ?? "").split(",").map((x) => x.trim()).filter((x) => /^[a-zA-Z0-9_-]{1,40}$/.test(x)).slice(0, 1000),
    indusNotesShowDrafts: process.env.INDUS_NOTES_SHOW_DRAFTS ? process.env.INDUS_NOTES_SHOW_DRAFTS === "true" : nodeEnv !== "production",
    spaceNotesChecked: (process.env.SPACE_NOTES_CHECKED ?? "").split(",").map((x) => x.trim()).filter((x) => /^[a-zA-Z0-9_-]{1,40}$/.test(x)).slice(0, 1000),
    spaceNotesShowDrafts: process.env.SPACE_NOTES_SHOW_DRAFTS ? process.env.SPACE_NOTES_SHOW_DRAFTS === "true" : nodeEnv !== "production",
  },
  gamesSessionTtlSeconds: parsePositiveInt(process.env.GAMES_SESSION_TTL_SECONDS, 600),
  gamesAwaazSessionTtlSeconds: parsePositiveInt(process.env.GAMES_AWAAZ_SESSION_TTL_SECONDS, 1800),
  coinsClientEarn: {
    maxPerCall: parsePositiveInt(process.env.COINS_CLIENT_EARN_MAX_PER_CALL, 5),
    dailyCap: parsePositiveInt(process.env.COINS_CLIENT_EARN_DAILY_CAP, 200),
  },

  // Worlds Voice Rooms REST layer. See WorldVoiceRateLimitConfig's doc
  // comment for the full magnitude reasoning — no new LiveKit config here,
  // this reuses the existing `livekit` field above.
  worldVoiceRateLimits: {
    create: rateLimitRuleFromEnv("RATE_LIMIT_WORLD_VOICE_CREATE", 10, 60 * 1000),
    manage: rateLimitRuleFromEnv("RATE_LIMIT_WORLD_VOICE_MANAGE", 30, 60 * 1000),
  },

  // Feature: real Web Push — see WebPushConfig's doc comment for why this
  // is optional.
  webPush: buildWebPushConfig(env),
  nativePush: buildNativePushConfig(),

  // See PushSubscriptionsRateLimitConfig's doc comment for the full
  // magnitude reasoning.
  pushSubscriptionsRateLimits: {
    subscribe: rateLimitRuleFromEnv("RATE_LIMIT_PUSH_SUBSCRIBE", 20, 60 * 1000),
    manage: rateLimitRuleFromEnv("RATE_LIMIT_PUSH_MANAGE", 30, 60 * 1000),
  },

  // Real, server-authoritative multiplayer (src/multiplayerGamesRegistry.ts).
  // See MultiplayerRateLimitConfig's doc comment for the full magnitude
  // reasoning.
  multiplayerRateLimits: {
    queue: rateLimitRuleFromEnv("RATE_LIMIT_MULTIPLAYER_QUEUE", 20, 60 * 1000),
    move: rateLimitRuleFromEnv("RATE_LIMIT_MULTIPLAYER_MOVE", 30, 60 * 1000),
    manage: rateLimitRuleFromEnv("RATE_LIMIT_MULTIPLAYER_MANAGE", 30, 60 * 1000),
  },

  // See MultiplayerRewardConfig's doc comment for the full formula
  // reasoning.
  multiplayerReward: {
    coinsForWin: parsePositiveInt(process.env.MULTIPLAYER_COINS_FOR_WIN, 200),
    coinsForDraw: parsePositiveInt(process.env.MULTIPLAYER_COINS_FOR_DRAW, 50),
    pulseScorePoints: parsePositiveInt(process.env.MULTIPLAYER_PULSE_SCORE_POINTS, 5),
  },

  // See QuizBattleConfig's doc comment for why these are env-tunable but
  // the question bank/Snakes & Ladders board itself is not.
  quizBattle: {
    questionsPerRoom: parsePositiveInt(process.env.QUIZ_BATTLE_QUESTIONS_PER_ROOM, 5),
    roundDurationSeconds: parsePositiveInt(process.env.QUIZ_BATTLE_ROUND_DURATION_SECONDS, 20),
    pointsPerCorrectAnswer: parsePositiveInt(process.env.QUIZ_BATTLE_POINTS_PER_CORRECT_ANSWER, 10),
  },

  // Phase 17A — real Promote/Ads backend. See AdPricingConfig's doc
  // comment for the full pricing-table reasoning.
  adPricing: {
    scopePricePerDayPaise: parseAdPricePerDayFromEnv(process.env.AD_PRICE_PER_DAY_JSON),
    durationMultipliers: parseAdDurationMultipliersFromEnv(process.env.AD_DURATION_MULTIPLIERS_JSON),
    gstPercent: parsePositiveInt(process.env.AD_GST_PERCENT, 18),
  },
  adCoinsPerRupee: parsePositiveInt(process.env.AD_COINS_PER_RUPEE, 100_000),

  promoteRateLimits: {
    eligibility: rateLimitRuleFromEnv("RATE_LIMIT_PROMOTE_ELIGIBILITY", 30, 60 * 1000),
    estimate: rateLimitRuleFromEnv("RATE_LIMIT_PROMOTE_ESTIMATE", 30, 60 * 1000),
    campaignCreate: rateLimitRuleFromEnv("RATE_LIMIT_PROMOTE_CAMPAIGN_CREATE", 10, 60 * 1000),
    campaignManage: rateLimitRuleFromEnv("RATE_LIMIT_PROMOTE_CAMPAIGN_MANAGE", 30, 60 * 1000),
    click: rateLimitRuleFromEnv("RATE_LIMIT_PROMOTE_CLICK", 20, 60 * 1000),
  },

  // Phase 17B — see the AdFeedInjectionConfig block's doc comment above.
  adFeedInjection: {
    insertAfterOrganicItems: parsePositiveInt(process.env.AD_FEED_INSERT_AFTER_ITEMS, 5),
  },
  adClickDedupWindowMs: parsePositiveInt(process.env.AD_CLICK_DEDUP_WINDOW_MS, 60 * 60 * 1000),
  adCampaignExpiryJobIntervalMs: parsePositiveInt(process.env.AD_CAMPAIGN_EXPIRY_JOB_INTERVAL_MS, 24 * 60 * 60 * 1000),
  adCampaignExpiryJobJitterMs: parsePositiveInt(process.env.AD_CAMPAIGN_EXPIRY_JOB_JITTER_MS, 15 * 60 * 1000),
};
