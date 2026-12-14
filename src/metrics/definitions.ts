// -----------------------------------------------------------------------------
// src/metrics/definitions.ts
//
// Signaling Phase 5: every application-level metric this service exposes,
// all registered against the single shared registry (src/metrics/registry.ts).
// Wired into existing code at natural points (WS connect/disconnect/message
// handlers, HTTP middleware, Redis/Postgres call sites) in src/server.ts
// and a handful of other files — this file only DEFINES the metrics, it
// doesn't instrument anything itself.
//
// See README.md's "Signaling Phase 5" section for what each metric means
// operationally and recommended alert thresholds — this file's comments
// stay focused on WHAT each metric is, not on alerting policy.
// -----------------------------------------------------------------------------

import { Counter, Gauge, Histogram } from "prom-client";
import { registry } from "./registry.js";

// -----------------------------------------------------------------------------
// Gauges — all "local to this instance" (a value only this process can
// observe about itself; aggregate across instances at query time via
// Prometheus's `sum()` over the `instance` label `registry.ts` sets).
// -----------------------------------------------------------------------------

export const activeWebSocketConnections = new Gauge({
  name: "skrimchat_active_websocket_connections",
  help: "Number of currently-open WebSocket connections on this instance.",
  registers: [registry],
});

export const activeRooms = new Gauge({
  name: "skrimchat_active_rooms",
  help: "Number of rooms with at least one locally-connected member on this instance.",
  registers: [registry],
});

export const activeCalls = new Gauge({
  name: "skrimchat_active_calls",
  help: "Number of calls (1:1 or group) with at least one locally-connected participant currently in the 'connected' phase (post offer/answer) on this instance.",
  registers: [registry],
});

export const activeStreams = new Gauge({
  name: "skrimchat_active_streams",
  help: "Number of streams (rooms.status = 'live') with at least one locally-connected viewer/host on this instance.",
  registers: [registry],
});

// -----------------------------------------------------------------------------
// Signaling Phase 10: LiveKit SFU. Unlike activeWebSocketConnections/
// activeRooms/activeCalls above, these are NOT "this instance's local
// members" gauges — they're driven entirely by LiveKit's webhook deliveries
// (src/livekitWebhook.ts), which can land on ANY instance regardless of
// which instance actually holds a given room's WS connections (the ALB
// routes webhook POSTs like any other HTTP request, with no session
// affinity to a room). This is still safe to sum() across instances at
// query time: each webhook event is delivered once cluster-wide, and each
// instance's own inc()/dec() calls only ever reflect the specific events
// THIS instance happened to receive — the SUM across all instances still
// equals the true global total, the same way it would if one process
// handled every webhook. See README.md's Phase 5 metrics table convention
// for why per-instance-then-summed is this codebase's standard approach.
// -----------------------------------------------------------------------------

export const sfuActiveSessions = new Gauge({
  name: "skrimchat_sfu_active_sessions",
  help: "Number of currently-active LiveKit SFU rooms cluster-wide (incremented on the 'room_started' webhook, decremented on 'room_finished'; sum() across instances for the true total — see module comment).",
  registers: [registry],
});

export const sfuActiveParticipants = new Gauge({
  name: "skrimchat_sfu_active_participants",
  help: "Number of currently-connected LiveKit SFU participants cluster-wide (incremented on 'participant_joined', decremented on 'participant_left'/'participant_connection_aborted'; sum() across instances for the true total — see module comment).",
  registers: [registry],
});

export const sfuWebhookEventsTotal = new Counter({
  name: "skrimchat_sfu_webhook_events_total",
  help: "Total LiveKit webhook deliveries received, by event type and outcome (valid, invalid_signature, unrecognized_event).",
  labelNames: ["event", "outcome"] as const,
  registers: [registry],
});

export const sfuJoinBlockedTotal = new Counter({
  name: "skrimchat_sfu_join_blocked_total",
  help: "Total room joins rejected because the client didn't declare Insertable Streams support for a room that requires the SFU (mandatory E2EE for SFU-routed calls — see media/mediaServerAdapter.ts).",
  registers: [registry],
});

// -----------------------------------------------------------------------------
// Counters
// -----------------------------------------------------------------------------

export const wsMessagesTotal = new Counter({
  name: "skrimchat_ws_messages_total",
  help: "Total WS messages processed, by message type and direction.",
  labelNames: ["type", "direction"] as const,
  registers: [registry],
});

export const httpRequestsTotal = new Counter({
  name: "skrimchat_http_requests_total",
  help: "Total HTTP requests, by route (Express route pattern, not raw path) and status code.",
  labelNames: ["route", "method", "status"] as const,
  registers: [registry],
});

export const authFailuresTotal = new Counter({
  name: "skrimchat_auth_failures_total",
  help: "Total JWT authentication failures (invalid/expired/malformed token), by surface (ws, http).",
  labelNames: ["surface", "reason"] as const,
  registers: [registry],
});

export const authorizationFailuresTotal = new Counter({
  name: "skrimchat_authorization_failures_total",
  help: "Total authorization rejections (authenticated, but not permitted this action) — room join, host/moderator actions, stream host actions, etc.",
  labelNames: ["action"] as const,
  registers: [registry],
});

export const validationErrorsTotal = new Counter({
  name: "skrimchat_validation_errors_total",
  help: "Total request/message payload validation failures (zod schema rejections), by surface and message/route.",
  labelNames: ["surface", "type"] as const,
  registers: [registry],
});

export const rateLimitViolationsTotal = new Counter({
  name: "skrimchat_rate_limit_violations_total",
  help: "Total rate-limit rejections, by surface (ws, http) and rule/bucket name.",
  labelNames: ["surface", "rule"] as const,
  registers: [registry],
});

export const iceEventsTotal = new Counter({
  name: "skrimchat_ice_events_total",
  help: "Total ICE-restart and renegotiation events, by type and outcome.",
  labelNames: ["type", "outcome"] as const,
  registers: [registry],
});

export const reconnectsTotal = new Counter({
  name: "skrimchat_reconnects_total",
  help: "Total client reconnects (rejoin-stream, duplicate-connection replacement, ICE-restart-triggered reconnects).",
  labelNames: ["kind"] as const,
  registers: [registry],
});

// Phase 8 part 3: QR login pairing state transitions. One counter with an
// `event` label (same shape as sfuWebhookEventsTotal above) rather than a
// separate counter per event — bounded, small label cardinality (started,
// claimed, approved, rejected, options_submitted, attestation_submitted,
// completed, failed, expired), and keeps this one metric name as the single
// place to look for QR-pairing funnel visibility (e.g. a sustained
// non-zero "failed" or "expired" rate relative to "started" likely means a
// UX or client-capability problem — see CLAUDE.md's Phase 8 part 3 section
// on the platform-authenticator constraint).
export const qrPairingEventsTotal = new Counter({
  name: "skrimchat_qr_pairing_events_total",
  help: "Total QR-login pairing state transitions, by event (started, claimed, approved, rejected, options_submitted, attestation_submitted, completed, failed, expired).",
  labelNames: ["event"] as const,
  registers: [registry],
});

// GET /users/resolve (src/userResolveRegistry.ts). One counter with a
// bounded `outcome` label, same shape as qrPairingEventsTotal above — a
// sustained high `not_found` or `rate_limited` rate relative to `success`
// is the operational signal that this endpoint is being scraped for
// enumeration rather than used for its intended one-lookup-per-call-setup
// purpose.
export const userResolveRequestsTotal = new Counter({
  name: "skrimchat_user_resolve_requests_total",
  help: "Total GET /users/resolve requests, by outcome (success, not_found, rate_limited).",
  labelNames: ["outcome"] as const,
  registers: [registry],
});

// Payments (src/paymentsRegistry.ts). `purchase_type` on
// paymentOrdersCreatedTotal is a client-influenced value
// (validators/paymentSchemas.ts deliberately allows an open, not fixed-enum,
// set — see that schema's doc comment) — using it as a label RAW would let
// an authenticated caller blow up this metric's cardinality by sending many
// distinct purchaseType strings. paymentsRegistry.ts maps any value outside
// a small known set to "other" before incrementing this counter, the same
// "bounded cardinality over raw client input" principle db/pool.ts's
// operationLabelFor already applies to raw SQL text.
export const paymentOrdersCreatedTotal = new Counter({
  name: "skrimchat_payment_orders_created_total",
  help: "Total Razorpay orders created via POST /payments/create-order, by purchase_type (bounded — an unrecognized purchase_type is labeled 'other').",
  labelNames: ["purchase_type"] as const,
  registers: [registry],
});

export const paymentVerificationsTotal = new Counter({
  name: "skrimchat_payment_verifications_total",
  help: "Total POST /payments/verify attempts, by outcome (success, order_not_found, already_verified, invalid_signature, rate_limited).",
  labelNames: ["outcome"] as const,
  registers: [registry],
});

// Group-chat membership (src/groupChatRegistry.ts). `action` is bounded
// (create, add_member, remove_member, get_members); `outcome` is bounded
// (success, forbidden, not_found, conflict, rate_limited) — max 20
// combinations, well within Prometheus cardinality norms for this repo.
export const groupChatRequestsTotal = new Counter({
  name: "skrimchat_group_chat_requests_total",
  help: "Total group-chat-membership requests, by action (create, add_member, remove_member, get_members) and outcome (success, forbidden, not_found, conflict, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Phase 14 — worlds membership/roles (src/worldsRegistry.ts). `action` is
// bounded (create, communities, join, request_join, cancel_request, leave,
// approve, deny, pending, status, branding, delete, role_change, plus
// Monetization Pass A's earnings/disable_paid_access below); `outcome` is
// bounded (success, forbidden, not_found, conflict, pending,
// rate_limited) — well within Prometheus cardinality norms for this repo,
// same shape as groupChatRequestsTotal above.
export const worldsRequestsTotal = new Counter({
  name: "skrimchat_worlds_requests_total",
  help: "Total worlds membership/roles requests, by action (create, communities, join, request_join, cancel_request, leave, approve, deny, pending, status, branding, delete, role_change, earnings, disable_paid_access) and outcome (success, pending, forbidden, not_found, conflict, payment_required, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Phase 15 — world posts/channels + events/RSVP (src/worldPostsRegistry.ts).
// `action` is bounded (create, list, get, delete, vote, rsvp); `outcome`
// is bounded (success, forbidden, not_found, channel_locked, invalid,
// rate_limited) — same bounded-cardinality shape as worldsRequestsTotal
// above.
export const worldPostsRequestsTotal = new Counter({
  name: "skrimchat_world_posts_requests_total",
  help: "Total world-posts/events/RSVP requests, by action (create, list, get, delete, vote, rsvp) and outcome (success, forbidden, not_found, channel_locked, invalid, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Phase 17a — world wiki (src/worldWikiRegistry.ts). `action` is bounded
// (get, update); `outcome` is bounded (success, forbidden, not_found,
// rate_limited) — same bounded-cardinality shape as worldPostsRequestsTotal
// above.
export const worldWikiRequestsTotal = new Counter({
  name: "skrimchat_world_wiki_requests_total",
  help: "Total world-wiki requests, by action (get, update) and outcome (success, forbidden, not_found, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Phase 0a — notifications backend (src/notificationsRegistry.ts). `action`
// is bounded (list, unread_count, mark_read, mark_all_read; notifications
// completeness pass added get_preferences, update_preferences); `outcome`
// is bounded (success, not_found, rate_limited) — same bounded-cardinality
// shape as worldWikiRequestsTotal above.
export const notificationsRequestsTotal = new Counter({
  name: "skrimchat_notifications_requests_total",
  help: "Total notifications requests, by action (list, unread_count, mark_read, mark_all_read, get_preferences, update_preferences) and outcome (success, not_found, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Orbit v1, Phases 1-2 — safety-critical backend + icebreaker requests
// (src/orbitRegistry.ts). `action` is bounded (profile_get,
// profile_update, presence_update, nearby, safety_mode_get,
// safety_mode_set, block, unblock, report, request_create, request_list,
// request_accept, request_decline); `outcome` is bounded (success,
// not_found, invalid, forbidden, conflict, rate_limited) — same
// bounded-cardinality shape as worldWikiRequestsTotal above. `forbidden`
// covers both Phase 2's block-list/nobody_first rejections on
// request_create and the "not the real recipient" rejection on
// request_accept/request_decline; `conflict` covers a request that's
// already been responded to.
export const orbitRequestsTotal = new Counter({
  name: "skrimchat_orbit_requests_total",
  help: "Total Orbit requests, by action (profile_get, profile_update, presence_update, nearby, safety_mode_get, safety_mode_set, block, unblock, report, request_create, request_list, request_accept, request_decline, preferences_get, preferences_set) and outcome (success, not_found, invalid, forbidden, conflict, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Phase 0b, Part 1 — content persistence backend (src/contentRegistry.ts:
// pulse posts, sparks, vibes). `contentType` is bounded (pulse_post,
// spark, vibe); `action` is bounded (create, list, get, delete,
// collab_respond — the last only ever emitted for contentType=spark);
// `outcome` is bounded (success, not_found, forbidden, invalid,
// rate_limited) — same bounded-cardinality shape as orbitRequestsTotal
// above (3 x 5 x 5 = 75 possible combinations, well within Prometheus
// cardinality norms).
export const contentRequestsTotal = new Counter({
  name: "skrimchat_content_requests_total",
  help: "Total content-persistence requests, by contentType (pulse_post, spark, vibe), action (create, list, get, delete, collab_respond, list_viewers, highlight, unhighlight, list_highlights — the last four Sparks-only) and outcome (success, not_found, forbidden, invalid, rate_limited).",
  labelNames: ["contentType", "action", "outcome"] as const,
  registers: [registry],
});

// Phase 1 (Reactions) — src/reactionsRegistry.ts. `action` is bounded
// (set, remove); `outcome` is bounded (success, not_found, rate_limited) —
// contentType is deliberately NOT a label here (unlike
// contentRequestsTotal above): this counter tracks the reaction backend
// itself, which is content-agnostic by design (see
// reactionsService.ts's module doc comment) — a per-contentType
// breakdown isn't needed for this counter's purpose and would only add
// cardinality.
export const reactionsRequestsTotal = new Counter({
  name: "skrimchat_reactions_requests_total",
  help: "Total reaction requests, by action (set, remove) and outcome (success, not_found, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Phase 2 (Comments) — src/commentsRegistry.ts. Same "content-agnostic by
// design" reasoning as reactionsRequestsTotal above (no contentType label —
// commentsService.ts never branches on content type either): `action` is
// bounded (create, list, get_count, delete), `outcome` is bounded (success,
// not_found, forbidden, invalid, rate_limited).
export const commentsRequestsTotal = new Counter({
  name: "skrimchat_comments_requests_total",
  help: "Total comment requests, by action (create, list, get_count, delete) and outcome (success, not_found, forbidden, invalid, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Phase 3 (Reshare), mechanism #1 — src/repostsRegistry.ts. Same
// "content-agnostic by design" reasoning as commentsRequestsTotal above
// (no originalContentType label — repostsService.ts never branches on
// content type either): `action` is bounded (create, list, delete),
// `outcome` is bounded (success, not_found, conflict, forbidden, rate_limited).
export const repostsRequestsTotal = new Counter({
  name: "skrimchat_reposts_requests_total",
  help: "Total repost requests, by action (create, list, delete) and outcome (success, not_found, conflict, forbidden, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// User profile backend — src/userProfileRegistry.ts. `action` is bounded
// (get_me, update_me, get_by_username); `outcome` is bounded (success,
// not_found, conflict, rate_limited) — same bounded-cardinality shape as
// repostsRequestsTotal above.
export const userProfileRequestsTotal = new Counter({
  name: "skrimchat_user_profile_requests_total",
  help: "Total user profile requests, by action (get_me, update_me, get_by_username, verification_status, update_mood, get_mood) and outcome (success, not_found, conflict, forbidden, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Follow graph — src/userProfileRegistry.ts. A separate counter from
// userProfileRequestsTotal above (a distinct resource — the follow graph,
// not profile metadata — even though both live in the same registry file).
// `action` is bounded (follow, unfollow, followers_list, following_list,
// follow_status); `outcome` is bounded (success, not_found, invalid,
// rate_limited) — `invalid` covers the self-follow rejection (400).
export const followsRequestsTotal = new Counter({
  name: "skrimchat_follows_requests_total",
  help: "Total follow-graph requests, by action (follow, unfollow, followers_list, following_list, follow_status, follow_requests_list, follow_request_approve, follow_request_deny) and outcome (success, pending, not_found, forbidden, conflict, invalid, rate_limited). Fix: Private Account approval-gating added the three follow_request_* actions and the 'pending' outcome for 'follow' (a follow against a private, not-yet-followed target creates a follow_requests row instead of an instant follow).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Conversation list — src/conversationsRegistry.ts. `action` is bounded
// (list, create, mark_read); `outcome` is bounded (success, invalid,
// requires_request — the MESSAGE_REQUEST_REQUIRED 403 — not_found,
// forbidden, rate_limited).
export const conversationsRequestsTotal = new Counter({
  name: "skrimchat_conversations_requests_total",
  help: "Total conversation-list requests, by action (list, create, mark_read, get_streak) and outcome (success, invalid, requires_request, not_found, forbidden, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Message requests (first-contact gate) — src/conversationsRegistry.ts.
// `action` is bounded (create, list, accept, decline); `outcome` is
// bounded (success, invalid, not_found, forbidden, conflict, rate_limited).
export const messageRequestsRequestsTotal = new Counter({
  name: "skrimchat_message_requests_requests_total",
  help: "Total message-request requests, by action (create, list, accept, decline) and outcome (success, invalid, not_found, forbidden, conflict, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Feature: Veil invite protocol — src/veilInvitesRegistry.ts. `action` is
// bounded (create, list_pending, list_sent, accept, decline); `outcome` is
// bounded (success, invalid, already_connected, not_found, forbidden,
// conflict, rate_limited).
export const veilInvitesRequestsTotal = new Counter({
  name: "skrimchat_veil_invites_requests_total",
  help: "Total Veil invite requests, by action (create, list_pending, list_sent, accept, decline) and outcome (success, invalid, already_connected, not_found, forbidden, conflict, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Discover — src/discoverRegistry.ts. `action` is bounded (search,
// suggested_creators); `outcome` is bounded (success, rate_limited) — a
// search with zero matches is still a `success` (an empty result set is
// not an error), same posture as every other list endpoint in this repo.
export const discoverRequestsTotal = new Counter({
  name: "skrimchat_discover_requests_total",
  help: "Total discover requests, by action (search, suggested_creators) and outcome (success, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Saved items (bookmarks) — src/savedItemsRegistry.ts. `action` is
// bounded (list, save, unsave); `outcome` is bounded (success, not_found —
// save against a postId that doesn't resolve to any real pulse
// post/spark/vibe — rate_limited).
export const savedItemsRequestsTotal = new Counter({
  name: "skrimchat_saved_items_requests_total",
  help: "Total saved-items (bookmarks) requests, by action (list, save, unsave) and outcome (success, not_found, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Social Calendar — src/calendarRegistry.ts. `action` is bounded (list,
// create, update, delete); `outcome` is bounded (success, not_found,
// invalid — an update's merged eventMonth/eventDay combination is
// invalid, e.g. day 31 for a month that doesn't have one — rate_limited).
export const calendarRequestsTotal = new Counter({
  name: "skrimchat_calendar_requests_total",
  help: "Total Social Calendar requests, by action (list, create, update, delete) and outcome (success, not_found, invalid, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Coin Wallet — src/coinsRegistry.ts. `action` is bounded (balance,
// transactions, earn, spend); `outcome` is bounded (success,
// insufficient_balance — spend only — invalid, rate_limited).
export const coinsRequestsTotal = new Counter({
  name: "skrimchat_coins_requests_total",
  help: "Total Coin Wallet requests, by action (balance, transactions, earn, spend) and outcome (success, insufficient_balance, invalid, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Coin Wallet ledger — src/services/coinsService.ts's creditCoins/debitCoins.
// `direction` is bounded (credit, debit) — deliberately no `reason` label
// (an open, free-text string — see coin_transactions.reason's own doc
// comment in the migration — would blow up cardinality the same way an
// unbounded purchase_type would, see paymentOrdersCreatedTotal's doc
// comment above for the same reasoning applied to a different field).
export const coinsLedgerTotal = new Counter({
  name: "skrimchat_coins_ledger_total",
  help: "Total coin_balances ledger mutations, by direction (credit, debit).",
  labelNames: ["direction"] as const,
  registers: [registry],
});

// Engagement stats — src/userStatsRegistry.ts. `action` is bounded (me,
// missions_list, missions_claim); `outcome` is bounded (success, not_found,
// not_completed, already_claimed, invalid, rate_limited).
export const userStatsRequestsTotal = new Counter({
  name: "skrimchat_user_stats_requests_total",
  help: "Total engagement-stats requests, by action (me, missions_list, missions_claim) and outcome (success, not_found, not_completed, already_claimed, invalid, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Engagement stats — src/services/userStatsService.ts's checkAndUnlockBadges.
// `badge_key` is bounded to the fixed 5-value badge set (see that file's
// BADGE_KEYS) — never open-ended.
export const userBadgesUnlockedTotal = new Counter({
  name: "skrimchat_user_badges_unlocked_total",
  help: "Total badge unlocks, by badge_key (week_warrior, loved, 10k_squad, flame_creator, blaze_creator).",
  labelNames: ["badge_key"] as const,
  registers: [registry],
});

// Creator Dashboard — src/creatorAnalyticsRegistry.ts. `action` is bounded
// (overview, content, audience, live, earnings); `outcome` is bounded
// (success, rate_limited).
export const creatorAnalyticsRequestsTotal = new Counter({
  name: "skrimchat_creator_analytics_requests_total",
  help: "Total Creator Dashboard requests, by action (overview, content, audience, live, earnings) and outcome (success, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Phase 8B follow-up — src/services/userStatsService.ts's
// recordProfileView. `outcome` is bounded (counted, deduped) — the
// self-view case never reaches this counter at all (filtered before
// recordProfileView is ever called, see userProfileRegistry.ts).
export const profileViewsRecordedTotal = new Counter({
  name: "skrimchat_profile_views_recorded_total",
  help: "Total profile-view increments attempted, by outcome (counted, deduped).",
  labelNames: ["outcome"] as const,
  registers: [registry],
});

// Creator Ratings — src/creatorRatingsRegistry.ts. `action` is bounded
// (rate, unrate, get); `outcome` is bounded (success, invalid,
// rate_limited).
export const creatorRatingsRequestsTotal = new Counter({
  name: "skrimchat_creator_ratings_requests_total",
  help: "Total creator-rating requests, by action (rate, unrate, get) and outcome (success, invalid, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Real Privacy & Safety backend — src/privacySettingsRegistry.ts. `action`
// is bounded (set_private, block, unblock, list_blocked, mute, unmute,
// list_muted, restrict, unrestrict, list_restricted, add_close_friend,
// remove_close_friend, list_close_friends — the last three added by
// Feature: real Spark "Who can see" + Close Friends); `outcome` is bounded
// (success, invalid, rate_limited).
export const privacySettingsRequestsTotal = new Counter({
  name: "skrimchat_privacy_settings_requests_total",
  help: "Total Privacy & Safety requests, by action (set_private, block, unblock, list_blocked, mute, unmute, list_muted, restrict, unrestrict, list_restricted, add_close_friend, remove_close_friend, list_close_friends) and outcome (success, invalid, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Feature: real content Report action — src/contentReportsRegistry.ts.
// `outcome` is bounded (success, invalid, rate_limited). No `contentType`
// label — a report can target any of the three content types, but this
// counter tracks the reporting mechanism itself, which is content-agnostic
// (see src/services/contentReportsService.ts's module doc comment) — a
// per-contentType breakdown isn't needed here and would only add
// cardinality, same reasoning reactionsRequestsTotal's own doc comment
// already gives for itself.
export const contentReportsRequestsTotal = new Counter({
  name: "skrimchat_content_reports_requests_total",
  help: "Total content-report requests, by outcome (success, invalid, rate_limited). No admin/moderation dashboard exists yet to act on these reports — see src/contentReportsRegistry.ts's module doc comment.",
  labelNames: ["outcome"] as const,
  registers: [registry],
});

// Keyword Filters / Hidden Words — src/privacySettingsRegistry.ts. `action`
// is bounded (add_keyword, remove_keyword, list_keywords, add_hidden_word,
// remove_hidden_word, list_hidden_words); `outcome` is bounded (success,
// invalid, rate_limited).
export const keywordFilterRequestsTotal = new Counter({
  name: "skrimchat_keyword_filter_requests_total",
  help: "Total Keyword Filters/Hidden Words requests, by action (add_keyword, remove_keyword, list_keywords, add_hidden_word, remove_hidden_word, list_hidden_words) and outcome (success, invalid, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Data Retention settings — src/dataRetentionRegistry.ts. `action` is
// bounded (get_settings, update_setting); `outcome` is bounded (success,
// invalid, rate_limited).
export const dataRetentionRequestsTotal = new Counter({
  name: "skrimchat_data_retention_requests_total",
  help: "Total Data Retention settings requests, by action (get_settings, update_setting) and outcome (success, invalid, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Data Retention deletion job — src/jobs/dataRetentionJob.ts.
// `content_type` is bounded to the 7 DATA_RETENTION_CONTENT_TYPES literals
// (tags_mentions/connect_messages never increment this — see those two
// sweep functions' own doc comments for why they have no real rows to
// delete). Incremented by the real per-run deleted count, not by 1 per
// call.
export const dataRetentionDeletedTotal = new Counter({
  name: "skrimchat_data_retention_deleted_total",
  help: "Total rows deleted by the daily Data Retention sweep, by content_type.",
  labelNames: ["content_type"] as const,
  registers: [registry],
});

// Feature: real media upload backend (src/mediaRegistry.ts). `outcome`:
// success, invalid (malformed/unauthorized path or content type),
// not_configured (config.s3 unset in this environment — see
// s3PresignedUrlService.ts's S3NotConfiguredError), rate_limited.
export const mediaPresignedUrlRequestsTotal = new Counter({
  name: "skrimchat_media_presigned_url_requests_total",
  help: "Total POST /media/presigned-url requests, by outcome (success, invalid, not_configured, rate_limited).",
  labelNames: ["outcome"] as const,
  registers: [registry],
});

// Feature: real WebAuthn biometric unlock for Veil (src/veilWebauthnRegistry.ts).
// `action`: register_options, register_verify, authenticate_options,
// authenticate_verify, list_credentials, delete_credential, unlock_status.
// `outcome`: success, invalid, not_configured (config.webauthn unset in
// this environment), no_credentials (authenticate_options with zero
// registered devices), not_found (delete_credential), rate_limited.
export const veilWebauthnRequestsTotal = new Counter({
  name: "skrimchat_veil_webauthn_requests_total",
  help: "Total Veil WebAuthn requests, by action and outcome.",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Feature: real Panic Lock for Veil (src/veilPanicLockRegistry.ts).
// `action`: get_settings, update_settings, trigger. `outcome`: success,
// invalid, rate_limited.
export const veilPanicLockRequestsTotal = new Counter({
  name: "skrimchat_veil_panic_lock_requests_total",
  help: "Total Veil Panic Lock requests, by action and outcome.",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Connect real-features pass — GET /media/gif-search, GET
// /media/trending-songs (src/mediaRegistry.ts). A separate counter from
// mediaPresignedUrlRequestsTotal above — a distinct resource (a search
// proxy / a curated catalog, not an upload). `action`: gif_search,
// trending_songs. `outcome`: success, invalid, not_configured (gif_search
// only — config.giphy unset in this environment), rate_limited.
export const mediaCatalogRequestsTotal = new Counter({
  name: "skrimchat_media_catalog_requests_total",
  help: "Total GET /media/gif-search and GET /media/trending-songs requests, by action (gif_search, trending_songs) and outcome (success, invalid, not_configured, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Connect real-features pass — Game Challenge delivery
// (src/gameChallengesRegistry.ts). `action`: create, list, accept, decline.
// `outcome`: success, invalid, not_found, forbidden, conflict, rate_limited.
export const gameChallengesRequestsTotal = new Counter({
  name: "skrimchat_game_challenges_requests_total",
  help: "Total Game Challenge requests, by action (create, list, accept, decline) and outcome (success, invalid, not_found, forbidden, conflict, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Real solo-game score persistence (src/gamesRegistry.ts). `action`:
// start, submit_score, leaderboard, my_best. `outcome`: success, invalid,
// not_found, forbidden, conflict (session already consumed/expired),
// rate_limited.
export const gamesRequestsTotal = new Counter({
  name: "skrimchat_games_requests_total",
  help: "Total real solo-game score requests, by action (start, submit_score, leaderboard, my_best) and outcome (success, invalid, not_found, forbidden, conflict, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Real, server-authoritative multiplayer (src/multiplayerGamesRegistry.ts).
// `action`: queue_join, queue_leave, queue_status, from_challenge,
// get_room, move, forfeit. `outcome`: success, invalid, not_found,
// forbidden, room_not_active, not_your_turn, state_out_of_date,
// rate_limited.
export const multiplayerGamesRequestsTotal = new Counter({
  name: "skrimchat_multiplayer_games_requests_total",
  help: "Total real multiplayer requests, by action (queue_join, queue_leave, queue_status, from_challenge, get_room, move, forfeit) and outcome (success, invalid, not_found, forbidden, room_not_active, not_your_turn, state_out_of_date, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Worlds Voice Rooms REST layer (src/worldVoiceRegistry.ts). `action`:
// start, active, join, leave, end, mute, promote. `outcome`: success,
// forbidden, not_found, conflict, unavailable, already_active,
// rate_limited. The underlying WS/LiveKit voice-room system this REST
// layer sits on top of has no dedicated metric series of its own (see that
// system's own module doc comments — voiceRoomState.ts wraps every Redis
// call in the generic redisCommandLatencySeconds histogram instead); this
// Counter covers only the REST surface added here.
export const worldVoiceRequestsTotal = new Counter({
  name: "skrimchat_world_voice_requests_total",
  help: "Total Worlds Voice Rooms REST requests, by action (start, active, join, leave, end, mute, promote) and outcome (success, forbidden, not_found, conflict, unavailable, already_active, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Feature: real Web Push (src/pushSubscriptionsRegistry.ts). `action`:
// get_vapid_key, subscribe, unsubscribe, list. `outcome`: success, invalid,
// not_found (unsubscribe only), not_configured (config.webPush unset in
// this environment), rate_limited.
export const pushSubscriptionsRequestsTotal = new Counter({
  name: "skrimchat_push_subscriptions_requests_total",
  help: "Total Web Push subscription-management requests, by action (get_vapid_key, subscribe, unsubscribe, list) and outcome (success, invalid, not_found, not_configured, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Feature: real Web Push — the actual delivery side, driven from
// notificationsService.ts's createNotification via
// src/services/pushSubscriptionsService.ts's deliverWebPush (NOT the REST
// layer above, which only covers subscribe/unsubscribe/list). `outcome`:
// success, expired (the subscription was found dead and self-cleaned —
// see that function's own doc comment), error (any other send failure,
// subscription left in place).
export const webPushDeliveryTotal = new Counter({
  name: "skrimchat_web_push_delivery_total",
  help: "Total real Web Push send attempts (one per registered subscription per notification), by outcome (success, expired, error).",
  labelNames: ["outcome"] as const,
  registers: [registry],
});

// Phase 17A — real Promote/Ads backend (src/promoteRegistry.ts). `action`:
// eligibility, estimate_reach, calculate_cost, campaign_create,
// campaign_list, campaign_pay, campaign_pause, campaign_resume. `outcome`:
// success, invalid, not_found, forbidden, conflict, not_eligible,
// insufficient_coins, rate_limited.
export const promoteRequestsTotal = new Counter({
  name: "skrimchat_promote_requests_total",
  help: "Total real Promote/Ads requests, by action (eligibility, estimate_reach, calculate_cost, campaign_create, campaign_list, campaign_pay, campaign_pause, campaign_resume, campaign_click, campaign_dashboard) and outcome (success, invalid, not_found, forbidden, conflict, not_eligible, insufficient_coins, rate_limited).",
  labelNames: ["action", "outcome"] as const,
  registers: [registry],
});

// Phase 17B — real ad delivery. `placement`: pulse_feed, spark_stories (see
// promoteService.ts's PLACEMENT_TO_FORMATS doc comment). Incremented once
// per real ad_impressions row actually written (selection-time recording,
// not a separate client confirmation call — see selectAdForUser's doc
// comment for why).
export const adImpressionsRecordedTotal = new Counter({
  name: "skrimchat_ad_impressions_recorded_total",
  help: "Total real ad impressions recorded (one per ad_impressions row written), by placement (pulse_feed, spark_stories).",
  labelNames: ["placement"] as const,
  registers: [registry],
});

// `outcome`: recorded (a genuine new ad_clicks row was written), deduped
// (within adClickDedupWindowMs of a prior click on the same campaign by
// the same viewer — see recordAdClick's doc comment).
export const adClicksRecordedTotal = new Counter({
  name: "skrimchat_ad_clicks_recorded_total",
  help: "Total POST /ad-campaigns/:id/click calls, by outcome (recorded, deduped).",
  labelNames: ["outcome"] as const,
  registers: [registry],
});

// src/jobs/adCampaignExpiryJob.ts's daily sweep. `transition`: completed
// (an active or pending_start campaign whose end_date has passed),
// activated (a pending_start — already-paid — campaign whose start_date
// has arrived). Incremented by the real per-run transitioned count, not by
// 1 per call — same convention as dataRetentionDeletedTotal above.
export const adCampaignExpiryTransitionsTotal = new Counter({
  name: "skrimchat_ad_campaign_expiry_transitions_total",
  help: "Total ad_campaigns rows transitioned by the daily expiry/activation sweep, by transition (completed, activated).",
  labelNames: ["transition"] as const,
  registers: [registry],
});

// -----------------------------------------------------------------------------
// Histograms
// -----------------------------------------------------------------------------

export const httpRequestDurationSeconds = new Histogram({
  name: "skrimchat_http_request_duration_seconds",
  help: "HTTP request duration in seconds, by route and status code.",
  labelNames: ["route", "method", "status"] as const,
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

export const wsRoomJoinLatencySeconds = new Histogram({
  name: "skrimchat_ws_room_join_latency_seconds",
  help: "Time from receiving a 'join'/'rejoin-stream' message to sending the 'joined' response.",
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2],
  registers: [registry],
});

export const callSetupTimeSeconds = new Histogram({
  name: "skrimchat_call_setup_time_seconds",
  help: "Time from a room join to that connection's first successful offer/answer exchange (createAnswer/applyRemoteAnswer completing) — the user-perceived 'how long until the call connects' latency.",
  buckets: [0.1, 0.25, 0.5, 1, 2, 3, 5, 10, 20],
  registers: [registry],
});

export const redisCommandLatencySeconds = new Histogram({
  name: "skrimchat_redis_command_latency_seconds",
  help: "Redis command latency in seconds, by command name.",
  labelNames: ["command"] as const,
  buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1],
  registers: [registry],
});

export const postgresQueryLatencySeconds = new Histogram({
  name: "skrimchat_postgres_query_latency_seconds",
  help: "Postgres query latency in seconds, by a short operation label (not the raw SQL text, to keep cardinality bounded).",
  labelNames: ["operation"] as const,
  buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
  registers: [registry],
});
