import { retryAfterHeader } from "./middleware/retryAfter.js";
import { allowSilentAttachment } from "./services/silentAttachmentGuard.js";
import "dotenv/config";
import cors from "cors";
import express from "express";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { keyRegistryRouter } from "./keyRegistry.js";
import { groupKeyRegistryRouter } from "./groupKeyRegistry.js";
import { backupCodeRouter } from "./backupCodeRegistry.js";
import { qrPairingRouter } from "./qrPairingRegistry.js";
import { userResolveRouter } from "./userResolveRegistry.js";
import { paymentsRouter } from "./paymentsRegistry.js";
import { groupChatRouter } from "./groupChatRegistry.js";
import { worldsRouter } from "./worldsRegistry.js";
import { worldVoiceRouter } from "./worldVoiceRegistry.js";
import { worldPostsRouter } from "./worldPostsRegistry.js";
import { worldExtrasRouter } from "./worldExtrasRegistry.js";
import { connectExtrasRouter } from "./connectExtrasRegistry.js";
import { worldWikiRouter } from "./worldWikiRegistry.js";
import { notificationsRouter } from "./notificationsRegistry.js";
import { orbitRouter } from "./orbitRegistry.js";
import { contentRouter } from "./contentRegistry.js";
import { booksRouter } from "./booksRegistry.js";
import { postSettingsRouter } from "./postSettingsRegistry.js";
import { presenceRouter } from "./presenceRegistry.js";
import { creatorRouter } from "./creatorRegistry.js";
import { groupsRouter } from "./groupsRegistry.js";
import { inboxRouter } from "./inboxRegistry.js";
import { storeInboxFrames, sweepInbox } from "./services/inboxService.js";
import { notifyDueMentions } from "./services/pulsePostsService.js";
import { notifyDueWorldPosts } from "./services/worldPostsService.js";
import { contentReportsRouter } from "./contentReportsRegistry.js";
import { reactionsRouter } from "./reactionsRegistry.js";
import { commentsRouter } from "./commentsRegistry.js";
import { repostsRouter } from "./repostsRegistry.js";
import { userProfileRouter } from "./userProfileRegistry.js";
import { conversationsRouter } from "./conversationsRegistry.js";
import { gameChallengesRouter } from "./gameChallengesRegistry.js";
import { gamesRouter } from "./gamesRegistry.js";
import { multiplayerGamesRouter } from "./multiplayerGamesRegistry.js";
import { discoverRouter } from "./discoverRegistry.js";
import { savedItemsRouter } from "./savedItemsRegistry.js";
import { calendarRouter } from "./calendarRegistry.js";
import { startCalendarReminderScheduler } from "./jobs/calendarReminderJob.js";
import { startJyotishDailyPushScheduler } from "./jobs/jyotishDailyPushJob.js";
import { startBetaalReminderScheduler } from "./jobs/betaalReminderJob.js";
import { startRailRetentionScheduler } from "./jobs/railRetentionJob.js";
import { startRailAlertScheduler } from "./jobs/railAlertJob.js";
import { seedRailDemo } from "./services/rail/demoData.js";
import { seedRailDemoNetwork } from "./services/rail/demoNetwork.js";
import { startBlazeReminderScheduler } from "./jobs/blazeReminderJob.js";
import { startStaleDevicesScheduler, touchDevice } from "./jobs/staleDevicesJob.js";
import { startVeilSafetyWipeScheduler } from "./jobs/veilSafetyWipeJob.js";
import { coinsRouter } from "./coinsRegistry.js";
import { userStatsRouter } from "./userStatsRegistry.js";
import { creatorAnalyticsRouter } from "./creatorAnalyticsRegistry.js";
import { creatorRatingsRouter } from "./creatorRatingsRegistry.js";
import { veilInvitesRouter } from "./veilInvitesRegistry.js";
import { veilAccountRouter } from "./veilAccountRegistry.js";
import { veilWebauthnRouter } from "./veilWebauthnRegistry.js";
import { veilPanicLockRouter } from "./veilPanicLockRegistry.js";
import { privacySettingsRouter } from "./privacySettingsRegistry.js";
import { accountSettingsRouter } from "./accountSettingsRegistry.js";
import { typingAllowedFor } from "./services/accountSettingsService.js";
import { dataRetentionRouter } from "./dataRetentionRegistry.js";
import { startDataRetentionScheduler } from "./jobs/dataRetentionJob.js";
import { mediaRouter } from "./mediaRegistry.js";
import { pushSubscriptionsRouter } from "./pushSubscriptionsRegistry.js";
import { promoteRouter } from "./promoteRegistry.js";
import { identityExtrasRouter } from "./identityExtrasRegistry.js";
import { loveRouter } from "./loveRegistry.js";
import { vyaporaRouter } from "./vyaporaRegistry.js";
import { geoRouter } from "./geoRegistry.js";
import { jyotishRouter } from "./jyotishRegistry.js";
import { jyotishTextsRouter } from "./jyotishTextsRegistry.js";
import { jyotishProfilesRouter } from "./jyotishProfilesRegistry.js";
import { jyotishPanchangRouter } from "./jyotishPanchangRegistry.js";
import { jyotishDashaRouter } from "./jyotishDashaRegistry.js";
import { jyotishHoroscopeRouter } from "./jyotishHoroscopeRegistry.js";
import { jyotishMatchRouter } from "./jyotishMatchRegistry.js";
import { jyotishMuhuratRouter } from "./jyotishMuhuratRegistry.js";
import { jyotishOtherRouter } from "./jyotishOtherRegistry.js";
import { jyotishExtrasRouter } from "./jyotishExtrasRegistry.js";
import { jyotishNamesRouter } from "./jyotishNamesRegistry.js";
import { jyotishAskRouter } from "./jyotishAskRegistry.js";
import { jyotishPalmRouter } from "./jyotishPalmRegistry.js";
import { appErrorReportsRouter } from "./appErrorReportsRegistry.js";
import { pulseExtrasRouter } from "./pulseExtrasRegistry.js";
import { gameLevelsRouter } from "./gameLevelsRegistry.js";
import { betaalRouter } from "./betaalRegistry.js";
import { replayDailyRouter } from "./replayDailyRegistry.js";
import { dharmaRouter } from "./dharmaRegistry.js";
import { creatorGamesRouter } from "./creatorGamesRegistry.js";
import { couplesGamesRouter } from "./couplesGamesRegistry.js";
import { railRouter } from "./railRegistry.js";
import { nativePushRouter } from "./nativePushRegistry.js";
import { mountCreatorGameFiles } from "./creatorGameFilesServe.js";
import { createAdminSystemRouter } from "./adminSystemRegistry.js";
import { snlPartyRouter } from "./snlPartyRegistry.js";
import { ludoPartyRouter } from "./ludoPartyRegistry.js";
import { tttPartyRouter } from "./tttPartyRegistry.js";
import { quizPartyRouter } from "./quizPartyRegistry.js";
import { emojiPartyRouter } from "./emojiPartyRegistry.js";
import { bluffPartyRouter } from "./bluffPartyRegistry.js";
import { truthdarePartyRouter } from "./truthdarePartyRegistry.js";
import { wordchainPartyRouter } from "./wordchainPartyRegistry.js";
import { localTestLoginRouter } from "./localTestLoginRegistry.js";
import { startAdCampaignExpiryScheduler } from "./jobs/adCampaignExpiryJob.js";
import { recordDailyActivity } from "./services/userStatsService.js";
import { livekitWebhookRouter } from "./livekitWebhook.js";
import { config } from "./config.js";
import { logError, logInfo, logWarn, logAudit } from "./logger.js";
import { applyHttpSecurity } from "./middleware/httpSecurity.js";
import { requestContext } from "./middleware/requestContext.js";
import { centralizedErrorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { JwtVerifier } from "./auth/jwtVerifier.js";
import { PostgresRevocationChecker, sessionKeyOf } from "./auth/revocation.js";
import { authSessionRouter } from "./authSessionRegistry.js";
import { makeSigningKeySource } from "./auth/localTestLogin.js";
import { PostgresRoomAuthorizationService, type RoomMemberRole } from "./services/authorizationService.js";
import { isDatabaseReachable, closePool, pool } from "./db/pool.js";
import { isRedisReachable, closeRedis, INSTANCE_ID, redis } from "./redis/client.js";
import {
  type Role,
  type ClientInfo,
  addClientToRoom,
  removeClientFromRoom,
  getRoomMemberIds,
  getClientInfo,
  countRoleInRoom,
  getLastSeq,
  setLastSeq,
  send,
  broadcastToRoom,
  relayToRoomMember,
  getLocalActiveRoomCount,
  updateClientRole,
  updateRoomMemberRole,
  relayToRoomMembers,
  broadcastToRoomSkipping,
  getLocalSocketsInRoom,
  isRoomMember,
  hasRoleInRoom,
} from "./redis/roomState.js";
import { isVeilRoomActive, veilPeerFromRoom, veilRoomId } from "./services/veilInvitesService.js";
import { maybeQuietVeilPush } from "./services/veilQuietPush.js";
import { setRoomEvictionHandler } from "./redis/roomEviction.js";
import { markRemovedFromRoom } from "./redis/roomModeration.js";
import { canManageStreamChat, listStreamManagerIds } from "./services/streamAuthorizationService.js";
import { broadcastViewerCount } from "./services/viewerCountBroadcaster.js";
import {
  authorizationFailuresTotal,
  validationErrorsTotal,
  wsRoomJoinLatencySeconds,
  reconnectsTotal,
  iceEventsTotal,
  activeCalls,
  callSetupTimeSeconds,
  rateLimitViolationsTotal,
  wsMessagesTotal,
  activeWebSocketConnections,
} from "./metrics/definitions.js";
import { registry } from "./metrics/registry.js";
import { trace, type Span } from "@opentelemetry/api";
import { shutdownTelemetry } from "./telemetry/otel.js";

const tracer = trace.getTracer("skrimchat-signaling-ws");
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { streamRegistryRouter } from "./streamRegistry.js";
import { setPresence, refreshPresence, getPresence, CLIENT_SETTABLE_PRESENCE_STATUSES } from "./redis/presence.js";
import { registerUserSocket, unregisterUserSocket, pushToUser } from "./redis/userNotify.js";
import { createNotification } from "./services/notificationsService.js";
import { oneToOneConversationId } from "./services/conversationsService.js";
import { isChatMuted } from "./services/connectExtrasService.js";
import { recordConversationActivity } from "./services/conversationStreakService.js";
import { areBlockedEitherDirection } from "./services/privacyService.js";
import { getGroupChat, getMember as getGroupMember } from "./services/groupChatService.js";
import { isGroupMember, recordMentions, groupSendRules } from "./services/groupsService.js";
import { checkSlowMode } from "./redis/groupSlowMode.js";
import {
  startPairing,
  approvePairing,
  rejectPairing,
  submitRegistrationOptions,
  completeRegistration,
  failRegistration,
  cleanupPairingForConnection,
} from "./redis/qrPairing.js";
import { resolveUsernameForSub } from "./services/cognitoAdminService.js";
import {
  registerConnection,
  touchConnectionHeartbeat,
  setConnectionRoom,
  removeConnection,
} from "./redis/connectionRegistry.js";
import { authenticateUpgrade } from "./ws/authenticateUpgrade.js";
import { ConnectionRegistry } from "./ws/connectionRegistry.js";
import { initDuplicateJoinGuard, disconnectExistingConnection, disconnectAllConnectionsForUser } from "./ws/duplicateJoinGuard.js";
import { WsMessageRateLimiter } from "./ratelimit/wsRateLimiter.js";
import { validateMessage, type KnownMessageType } from "./validators/messageSchemas.js";
import type { AuthenticatedUser } from "./types/auth.types.js";
import { createLiveKitMediaServerAdapter, selectMediaServerAdapter, kickFromSfuRoom } from "./media/mediaServerAdapter.js";
import { sfuJoinBlockedTotal, qrPairingEventsTotal } from "./metrics/definitions.js";
import { parseWorldVoiceRoomId, STREAM_ROOM_TYPES } from "./types/room.types.js";
import { pairRoomPeer } from "./services/pairRoomId.js";
import { endActiveSessionForRoomIfAny } from "./services/worldVoiceService.js";
import {
  raiseHand,
  lowerHand,
  teardownVoiceRoomState,
  isSpeaker as isVoiceRoomSpeaker,
  addSpeaker as addVoiceRoomSpeaker,
  removeSpeaker as removeVoiceRoomSpeaker,
  setLocked as setVoiceRoomLocked,
} from "./redis/voiceRoomState.js";

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

interface JoinMessage {
  type: "join";
  roomId: string;
  role?: Role;
  deviceId?: string;
  supportsInsertableStreams?: boolean;
  asHost?: boolean;
  inviteeIds?: string[];
  callType?: "audio" | "video";
}

interface RelayMessage {
  type:
    | "offer"
    | "answer"
    | "ice-candidate"
    | "call-decline"
    | "hangup"
    | "ice-restart"
    | "renegotiate-offer"
    | "renegotiate-answer"
    | "call-busy"
    | "call-timeout"
    | "call-cancel";
  seq: number;
  timestamp: string;
  targetId?: string;
  [key: string]: unknown;
}

interface LiveChatMessage {
  type: "live-chat-message";
  text?: string;
  envelope?: Record<string, unknown>;
  id?: string;
  viewOnce?: boolean;
  /** Veil: destructive-timer generalization of viewOnce — see messageSchemas.ts's doc comment. */
  expiresInSeconds?: number;
  senderDeviceId?: string;
  targetDeviceId?: string;
  /** Notifications completeness pass — see messageSchemas.ts's recipientRoutingFieldSchema doc comment. */
  recipientUserId?: string;
}

interface MessageRecallMessage {
  type: "message-recall";
  envelope: Record<string, unknown>;
  senderDeviceId?: string;
  targetDeviceId?: string;
}

interface MessageEditMessage {
  type: "message-edit";
  envelope: Record<string, unknown>;
  senderDeviceId?: string;
  targetDeviceId?: string;
}

interface ViewOnceOpenedMessage {
  type: "view-once-opened";
  envelope: Record<string, unknown>;
  senderDeviceId?: string;
  targetDeviceId?: string;
}

/** Fix: see messageSchemas.ts's "live-chat-attachment"/"message-read" doc comments. */
interface LiveChatAttachmentMessage {
  type: "live-chat-attachment";
  envelope?: Record<string, unknown>;
  payload?: Record<string, unknown>;
  id?: string;
  viewOnce?: boolean;
  /** Veil: destructive-timer generalization of viewOnce — see messageSchemas.ts's doc comment. */
  expiresInSeconds?: number;
  senderDeviceId?: string;
  targetDeviceId?: string;
  /** Notifications completeness pass — see messageSchemas.ts's recipientRoutingFieldSchema doc comment. */
  recipientUserId?: string;
  /** Not a new message (e.g. an encrypted poll vote) — see messageSchemas.ts. */
  silent?: boolean;
}

/** See messageSchemas.ts's historySyncMessageSchema. */
interface HistorySyncMessage {
  type: "history-sync";
  envelope: Record<string, unknown>;
  senderDeviceId: string;
  targetDeviceId: string;
}

interface MessageReadMessage {
  type: "message-read";
  envelope: Record<string, unknown>;
  senderDeviceId?: string;
  targetDeviceId?: string;
}

/** Feature: content-share — see messageSchemas.ts's "content-share" doc comment. */
interface ContentShareMessage {
  type: "content-share";
  envelope?: Record<string, unknown>;
  contentType?: "pulse_post" | "spark" | "vibe";
  contentId?: string;
  snapshot?: Record<string, unknown>;
  id?: string;
  senderDeviceId?: string;
  targetDeviceId?: string;
}

/** Group messages Part 2 — see messageSchemas.ts's groupEnvelopesMessageSchema. */
interface GroupEnvelopesMessage {
  type: "group-envelopes";
  senderDeviceId: string;
  silent?: boolean;
  /** Round 1 (CON-I27): user ids this message @mentions. */
  mentions?: string[];
  envelopes: { targetUserId: string; targetDeviceId: string; envelope: Record<string, unknown> }[];
}

interface ReactionMessage {
  type: "reaction";
  emoji: string;
}

// Feature: per-message reactions — see messageSchemas.ts's module-section
// doc comment above messageReactionFieldsSchema for the 1:1-envelope
// (real E2EE) vs. group-plaintext (matching group text's own current
// plaintext boundary) split. Exactly one of `envelope` or
// `messageId`+`emoji` is populated per send, decided client-side by which
// kind of chat it's sending into.
interface MessageReactionAddedMessage {
  type: "message-reaction-added";
  envelope?: Record<string, unknown>;
  messageId?: string;
  emoji?: string;
  senderDeviceId?: string;
  targetDeviceId?: string;
}

interface MessageReactionRemovedMessage {
  type: "message-reaction-removed";
  envelope?: Record<string, unknown>;
  messageId?: string;
  emoji?: string;
  senderDeviceId?: string;
  targetDeviceId?: string;
}

interface PresenceUpdateMessage {
  type: "presence-update";
  status: "busy" | "away";
}

// Signaling Phase 3b: host/moderator-only room-control actions.
interface HostMuteParticipantMessage {
  type: "host-mute-participant";
  targetId: string;
  muted: boolean;
}

interface HostRemoveParticipantMessage {
  type: "host-remove-participant";
  targetId: string;
}

interface HostLockRoomMessage {
  type: "host-lock-room";
}

interface HostUnlockRoomMessage {
  type: "host-unlock-room";
}

// Signaling Phase 4: stream lifecycle, chat/reactions, guest flow.
interface StreamChatMessage {
  type: "stream-chat-message";
  text: string;
  messageId?: string;
}

interface PinMessageMessage {
  type: "pin-message";
  messageId: string;
}

interface UnpinMessageMessage {
  type: "unpin-message";
}

interface SetSlowModeMessage {
  type: "set-slow-mode";
  seconds: number;
}

interface ReactionBurstMessage {
  type: "reaction-burst";
  emoji: string;
}

interface GuestRequestMessage {
  type: "guest-request";
}

interface GuestApproveMessage {
  type: "guest-approve";
  requestId: string;
}

interface GuestRejectMessage {
  type: "guest-reject";
  requestId: string;
}

interface RejoinStreamMessage {
  type: "rejoin-stream";
  roomId: string;
}

interface RaiseHandMessage {
  type: "raise-hand";
  raised: boolean;
}

interface MediaStateMessage {
  type: "media-state";
  muted: boolean;
  cameraOff: boolean;
}

interface TypingMessage {
  type: "typing";
  isTyping: boolean;
}

// Phase 16: worlds voice rooms.
interface VoiceRoomApproveSpeakerMessage {
  type: "voice-room-approve-speaker";
  targetId: string;
}

interface VoiceRoomDemoteSpeakerMessage {
  type: "voice-room-demote-speaker";
  targetId: string;
}

interface VoiceRoomTransferHostMessage {
  type: "voice-room-transfer-host";
  targetId: string;
}

interface PollOptionInput {
  id: string;
  text: string;
}

interface PollStartMessage {
  type: "poll-start";
  question: string;
  options: PollOptionInput[];
  multiSelect?: boolean;
  endsAt?: string;
}

interface PollVoteMessage {
  type: "poll-vote";
  pollId: string;
  optionId: string;
}

interface PollEndMessage {
  type: "poll-end";
  pollId: string;
}

// Signaling Phase 12 (main-app Universal Collaboration Room): shared
// task/checklist messages. See messageSchemas.ts's doc comment on why
// these are NOT canManageStreamChat-gated the way poll-start/poll-end are.
interface TaskCreateMessage {
  type: "task-create";
  text: string;
  assigneeId?: string;
}

interface TaskToggleMessage {
  type: "task-toggle";
  taskId: string;
  completed: boolean;
}

interface TaskDeleteMessage {
  type: "task-delete";
  taskId: string;
}

// -----------------------------------------------------------------------------
// Phase 8 part 3: QR login pairing (Device A's side only). See
// src/redis/qrPairing.ts's module doc comment for the full state machine.
// -----------------------------------------------------------------------------

interface QrPairingApproveMessage {
  type: "qr-pairing-approve";
  pairingId: string;
}

interface QrPairingRejectMessage {
  type: "qr-pairing-reject";
  pairingId: string;
}

interface QrPairingRegistrationOptionsMessage {
  type: "qr-pairing-registration-options";
  pairingId: string;
  creationOptions: Record<string, unknown>;
}

interface QrPairingRegistrationCompleteMessage {
  type: "qr-pairing-registration-complete";
  pairingId: string;
}

interface QrPairingRegistrationFailedMessage {
  type: "qr-pairing-registration-failed";
  pairingId: string;
  reason?: string;
}

// -----------------------------------------------------------------------------
// Phase 1 (security) additions to per-connection state.
//
// These are deliberately kept SEPARATE from the room/client state in
// src/redis/roomState.ts: that module only holds an entry once a
// connection has successfully joined a room, whereas a socket is
// authenticated (and needs auth/lifecycle bookkeeping) from the moment the
// WebSocket connection itself is accepted — before any `join` message has
// been sent. This state is inherently local to the instance that owns the
// socket (same reasoning as roomState.ts's local maps), so it stays a
// plain in-memory Map here — there's nothing to share across instances.
// -----------------------------------------------------------------------------

interface ConnectionMeta {
  connectionId: string;
  ip: string;
  isAlive: boolean;
  lastActivityAt: number;
  rateLimitViolations: number;
  /** Signaling Phase 6: from the JWT's optional `device_id` claim, if present — see resolveDeviceId's doc comment for how this interacts with a join message's own `deviceId`. */
  claimedDeviceId?: string;
}

const connectionAuth = new Map<WebSocket, AuthenticatedUser>();
const connectionMeta = new Map<WebSocket, ConnectionMeta>();

const cognitoJwksClient = makeSigningKeySource(); // Cognito JWKS (or the local test login key — localTestLogin.ts)
const jwtVerifier = new JwtVerifier(config.jwt, new PostgresRevocationChecker(), cognitoJwksClient);
// Phase 6b: Postgres-backed authorization (rooms/room_members-driven),
// replacing the claims-based placeholder. See src/services/authorizationService.ts;
// the claims-based class remains in src/auth/roomAuthorization.ts, unused, as a
// documented fallback reference.
const roomAuthorizationService = new PostgresRoomAuthorizationService();
const connectionRegistry = new ConnectionRegistry();
const wsRateLimiter = new WsMessageRateLimiter();

// Signaling Phase 10: `undefined` unless LiveKit is actually configured in
// this environment — see config.ts's LiveKitConfig doc comment and
// mediaServerAdapter.ts's selectMediaServerAdapter for what happens when
// it's not (graceful degradation to mesh, never a crash).
const liveKitMediaServerAdapter = createLiveKitMediaServerAdapter(config.livekit);

function sendError(socket: WebSocket, message: string, code = "VALIDATION_ERROR"): void {
  // Signaling Phase 5: every WS-layer rejection (join/host-action/guest-
  // flow/etc.) funnels through this ONE function, so instrumenting here
  // covers all of them without touching each individual call site (over
  // 20 of them as of this phase).
  if (code === "UNAUTHORIZED") {
    authorizationFailuresTotal.inc({ action: "ws" });
  } else if (code === "VALIDATION_ERROR") {
    validationErrorsTotal.inc({ surface: "ws", type: "message" });
  }
  send(socket, { type: "error", code, message });
}

// -----------------------------------------------------------------------------
// Message handlers
// -----------------------------------------------------------------------------

/**
 * Signaling Phase 5: call-setup time (join -> first successful
 * offer/answer exchange). Keyed by roomId, set on that room's first
 * locally-observed join and cleared on the first "answer" relayed for
 * it — deliberately only measures the FIRST call-setup per room (matching
 * the metric's own definition), not every renegotiation or reconnect
 * inside an already-connected call. Also carries a manual OTel span for
 * the same "call-setup flow" (per this phase's explicit instruction to
 * add one) — a span here necessarily starts in one WS message handler
 * (`handleJoin`) and ends in a LATER, logically-separate one
 * (`handleRelay`'s "answer" branch), so the `Span` object itself (not
 * just a timestamp) has to be carried across that gap explicitly, rather
 * than relying on `tracer.startActiveSpan`'s usual same-callback
 * start/end pattern (which assumes the unit of work is one contiguous
 * call, which "join to answer" isn't).
 */
const roomJoinStartedAt = new Map<string, number>();
const roomJoinSpans = new Map<string, Span>();

/**
 * Signaling Phase 6: resolves which of userId's devices this connection
 * represents, for room-membership/relay routing purposes. Precedence,
 * highest first:
 *   1. The join message's own `deviceId` (client-supplied, e.g. main-app
 *      sending the same deviceId it already registered via
 *      POST /devices/register) — the most reliable source, since the
 *      client is the one that actually knows its own device identity.
 *   2. The JWT's `device_id` claim, if the auth provider populates one.
 *   3. `legacy-{userId}` — the SAME synthetic id keyRegistry.ts's
 *      `defaultDeviceId` uses for pre-E1 clients that have never heard of
 *      devices. This is the backward-compatibility anchor: an old client
 *      that never sends a deviceId and has no device_id claim always
 *      resolves to this one fixed value, so it always occupies the same
 *      single device-slot it always has — the pre-Phase-6 "one connection
 *      per user per room" behavior is EXACTLY preserved for such clients
 *      (a second tab/reconnect from the same old client still resolves to
 *      the same legacy deviceId, so duplicateJoinGuard's device-scoped
 *      replace logic still fires for it, same as before this phase).
 *
 * Not a security boundary — unlike userId, deviceId is only a routing
 * identity (which local socket-slot a connection occupies), never used for
 * authorization, so accepting it from the client here carries no more risk
 * than MESSAGE_ID_RE-style client-supplied ids elsewhere in this codebase.
 */
function resolveDeviceId(userId: string, messageDeviceId: string | undefined, claimedDeviceId: string | undefined): string {
  if (messageDeviceId && messageDeviceId.trim().length > 0) return messageDeviceId;
  if (claimedDeviceId && claimedDeviceId.trim().length > 0) return claimedDeviceId;
  return `legacy-${userId}`;
}

/**
 * Phase 16 step 7: the LiveKit publish-grant role for a world-voice room
 * participant — 'host' if they hold this room's `room_members` host row,
 * else 'speaker' if voiceRoomState.ts's Redis SET says so (an already-
 * approved speaker from earlier in this session, including one reconnecting
 * — this is what makes a rejoin correctly re-mint with elevated grants
 * without needing a live LiveKit permission push), else 'listener' (the
 * default a newly-joined, never-approved participant gets — matches
 * VoiceRoom.tsx's own "You will join as: Listener" default).
 *
 * Deliberately does NOT fold in the world-owner/admin MODERATION override
 * (isHostOrModerator/canTransferVoiceRoomHost) — that's a capability to
 * CONTROL the room, not a claim about whether this user is the room's
 * actual session host or an approved speaker; an admin who never claimed
 * host and was never approved to speak still joins as a plain listener on
 * the media path, exactly like any other listener.
 */
async function resolveVoiceRoomParticipantRole(roomId: string, userId: string): Promise<"host" | "speaker" | "listener"> {
  const memberRole = await roomAuthorizationService.getRoomMemberRole(roomId, userId);
  if (memberRole === "host") return "host";
  if (await isVoiceRoomSpeaker(roomId, userId)) return "speaker";
  return "listener";
}

/**
 * Fix round 2 (CALL-B11): the LiveKit grant for someone already in a room
 * when it moves to LiveKit. Undefined (the old "everyone can publish"
 * default) for anything that isn't a live stream, and for the stream's
 * hosts; "speaker" for an approved guest; "listener" for everyone else.
 */
async function resolveStreamMediaRole(roomId: string, userId: string): Promise<"speaker" | "listener" | undefined> {
  const status = await roomAuthorizationService.getStreamHostStatus(roomId, userId);
  if (!status || status.isHost) return undefined;
  return (await hasRoleInRoom(roomId, userId, "streamer")) ? "speaker" : "listener";
}

async function handleJoin(
  socket: WebSocket,
  message: JoinMessage,
  authUser: AuthenticatedUser,
  options: { allowAdHocProvision?: boolean } = {},
): Promise<void> {
  const endJoinTimer = wsRoomJoinLatencySeconds.startTimer();
  const { roomId } = message;
  if (!roomJoinStartedAt.has(roomId)) {
    roomJoinStartedAt.set(roomId, Date.now());
    roomJoinSpans.set(roomId, tracer.startSpan("call.setup", { attributes: { roomId } }));
  }
  let role: Role = message.role === "streamer" ? "streamer" : message.role === "viewer" ? "viewer" : "normal";

  // Phase 1 (security): identity comes ONLY from the verified JWT (`sub`
  // claim, resolved at connection time — see wss.on("connection") below).
  // A client-supplied `userId` field, if present on the wire, is ignored.
  const userId = authUser.userId;

  const meta = connectionMeta.get(socket);
  if (!meta) {
    // Invariant violation, not a normal user error: connectionMeta is
    // populated for every socket at connection-accept time, before any
    // message is ever processed (see wss.on("connection") below) — a
    // missing entry here means this socket somehow reached handleJoin
    // without going through that path.
    logError("Rejected join: no connectionMeta for socket", { userId, roomId });
    sendError(socket, "Internal error: connection not registered.", "INTERNAL_ERROR");
    return;
  }
  const connectionId = meta.connectionId;
  const deviceId = resolveDeviceId(userId, message.deviceId, meta.claimedDeviceId);
  // Devices & Sessions: this device was just used (best effort).
  touchDevice(userId, deviceId).catch(() => {});

  // Phase 6b: canJoinRoom is now a real Postgres room_members lookup (see
  // src/services/authorizationService.ts), hence the await — the rest of
  // this function's logic is unchanged from earlier phases.
  //
  // Ad hoc room-join fix: this is the ONE place that decides whether a
  // nonexistent `rooms` row is eligible to be auto-provisioned instead of
  // rejected. Deliberate default: role "normal" (the ad hoc call default —
  // 1:1 calls, group call grid, GroupCollabCallPanel never set role at
  // all) auto-provisions; "streamer"/"viewer" never does, since those
  // roles imply a real `POST /streams` room is expected to already exist,
  // and a missing one there is a genuine error (bad link, deleted stream,
  // typo), not an ad hoc call. `options.allowAdHocProvision` lets a
  // specific caller override this default explicitly — handleRejoinStream
  // below always passes `false`, because "rejoin an existing stream
  // session" must never silently vivify a room that isn't actually there
  // anymore, regardless of what role its synthetic join message resolves
  // to.
  const allowAdHocProvision = options.allowAdHocProvision ?? role === "normal";
  // Fix P1.1e: threaded through unconditionally — canJoinRoom only ever
  // consumes this for the exact join that creates the ad hoc room (see its
  // doc comment), so passing it on every join is safe; it's simply ignored
  // otherwise.
  // Fix round 2 (CON-B17): two people who blocked each other (either way)
  // can't open their 1:1 chat or call room at all.
  if (await isPairRoomBlocked(roomId, userId)) {
    logWarn("Rejected room join: blocked pair", { userId, roomId });
    sendError(socket, "You cannot message this user.", "USER_BLOCKED");
    return;
  }
  if (!(await roomAuthorizationService.canJoinRoom(authUser, roomId, { allowAdHocProvision, inviteeIds: message.inviteeIds }))) {
    logWarn("Rejected room join: not authorized", { userId, roomId });
    sendError(socket, "You don't have access to this chat.", "UNAUTHORIZED");
    return;
  }

  // Fix round 2 (CALL-B11): in a live stream, only the streamer, accepted
  // co-hosts and guests the host approved may send video and sound. Anyone
  // else watches: a self-claimed "streamer" role is dropped to "viewer",
  // and on the LiveKit path they get a watch-only token (see
  // streamMediaRole below). An approved guest keeps "streamer" across a
  // rejoin, because handleGuestApprove already recorded it in this room.
  const streamHostStatus = await roomAuthorizationService.getStreamHostStatus(roomId, userId);
  let streamMediaRole: "speaker" | "listener" | undefined;
  if (streamHostStatus && !streamHostStatus.isHost) {
    const isApprovedGuest = await hasRoleInRoom(roomId, userId, "streamer");
    if (isApprovedGuest) {
      role = "streamer";
      streamMediaRole = "speaker";
    } else {
      // Round 12 (CALL-B19, JRN-B53): everyone else in a live stream is a
      // viewer, whatever role the app sent. The viewer count reads this
      // role, and the host's app skips calling viewers by it.
      role = "viewer";
      streamMediaRole = "listener";
    }
  }

  // Room-join fix (2026-07-16): the mesh-vs-SFU decision and its
  // SFU_ENCRYPTION_UNSUPPORTED capability gate now run HERE — right after
  // the canJoinRoom authorization check, and deliberately BEFORE
  // ensureRoomMembership/disconnectExistingConnection below (which used to
  // run first). Those two have real, persisted side effects (a
  // room_members row — possibly claiming the room's one 'host' slot — and
  // force-closing the caller's own prior connection in this room,
  // respectively); running them before this gate meant a join that was
  // ultimately BLOCKED here still left a "half-registered" state behind: a
  // persisted room_members row for a user never actually admitted into
  // live room state (never reached addClientToRoom, so getClientInfo(socket)
  // stays undefined for that socket) — silently consuming a capacity slot
  // and polluting the roster — and, separately, could force-close a
  // client's own perfectly-good EXISTING connection to this room via
  // disconnectExistingConnection moments before rejecting the very join
  // that was supposed to replace it. Confirmed live before this fix (a
  // room already at the mesh/SFU threshold, a 9th joiner without
  // supportsInsertableStreams: their blocked join still produced a real
  // `room_members` row). Every message-type handler already responds to a
  // never-joined socket with a clear, consistent
  // "You must join a room before sending this message type." error via
  // getClientInfo (confirmed live, unaffected by this reorder) — the actual
  // gap was these DB/Redis side effects running ahead of the final
  // rejection gate, not the subsequent-send error path itself.
  //
  // Signaling Phase 10: decide mesh vs. SFU for this room BEFORE actually
  // admitting the new participant (see media/mediaServerAdapter.ts's
  // selectMediaServerAdapter for the exact threshold — currently a room
  // crosses to the LiveKit SFU the moment it would exceed 8 participants,
  // and never crosses back).
  //
  // Phase 6c: room membership lives in Redis (src/redis/roomState.ts),
  // shared across every instance, so this reflects members connected to
  // ANY instance — not just this one. Signaling Phase 6: this returns
  // DISTINCT userIds — if this same user already has another device in
  // the room, that userId legitimately appears here (this is a roster of
  // users, not devices); `participantsAfterJoin` dedupes rather than
  // double-counting that case.
  //
  // Fix P2.4b: `persistedTopology` (read BEFORE this join is decided) is
  // this room's already-committed decision, if any — see
  // authorizationService.ts's getRoomMediaTopology doc comment.
  // selectMediaServerAdapter treats 'sfu' as sticky (ignores participant
  // count entirely once persisted), so a room that shrank back under the
  // mesh threshold after crossing over still resolves every subsequent
  // joiner to the SAME topology its existing members are already on,
  // instead of re-deriving a possibly-different answer from the room's
  // current (smaller) live headcount.
  const members = await getRoomMemberIds(roomId);
  const participantsAfterJoin = members.includes(userId) ? members : [...members, userId];
  const persistedTopology = await roomAuthorizationService.getRoomMediaTopology(roomId);
  const mediaAdapter = selectMediaServerAdapter(participantsAfterJoin.length, liveKitMediaServerAdapter, persistedTopology);

  // Phase 16 (worlds voice rooms) decision #2: mandatory Insertable Streams
  // frame encryption does NOT apply to world voice rooms — scoped to calls
  // only. World voice rooms are unencrypted audio: open, continuously-
  // changing membership makes per-session Sender Keys impractical, and
  // who's in the room is already visible metadata (the world roster
  // itself). A world-voice roomId is deterministic and recognizable from
  // its shape alone (see room.types.ts's parseWorldVoiceRoomId), so this
  // never needs a DB round trip to decide.
  const isWorldVoiceRoom = parseWorldVoiceRoomId(roomId) !== null;

  // Mandatory E2EE for SFU-routed CALLS: a client that hasn't declared
  // Insertable Streams support is BLOCKED from joining an SFU-routed room
  // entirely — never silently downgraded to transport-only DTLS-SRTP (see
  // this repo's Phase 10 research/decision — CLAUDE.md). Checked BEFORE
  // ensureRoomMembership/disconnectExistingConnection/addClientToRoom (see
  // this block's own doc comment above), so a rejected client never
  // appears in room_members OR room state, never gets a "joined" response,
  // and never has an existing connection of its own force-closed by this
  // doomed join attempt. Mesh-routed rooms are unaffected: they're already
  // genuinely end-to-end via DTLS-SRTP alone (Encryption Phase E4) and
  // never consult this field. World voice rooms are ALSO unaffected, per
  // decision #2 above, even though they resolve to the "livekit" adapter.
  if (mediaAdapter.name === "livekit" && !isWorldVoiceRoom && message.supportsInsertableStreams !== true) {
    sfuJoinBlockedTotal.inc();
    logWarn("Rejected join: SFU-routed room requires Insertable Streams support", {
      userId,
      roomId,
      participantCount: participantsAfterJoin.length,
    });
    sendError(
      socket,
      "This call now requires end-to-end encrypted group calling, which your browser or app version doesn't support yet. Please update to join.",
      "SFU_ENCRYPTION_UNSUPPORTED",
    );
    return;
  }

  // Fix P2.4b: commit the SFU decision the moment an admitted join
  // actually resolves to it — a no-op (via getRoomMediaTopology's WHERE
  // media_topology IS NULL guard) if this room already persisted 'sfu'
  // from an earlier join. Deliberately AFTER the SFU_ENCRYPTION_UNSUPPORTED
  // block/return above: a BLOCKED join must never commit the room to SFU —
  // it leaves no trace anywhere else (room state, member count), so it
  // must not leave one here either.
  if (mediaAdapter.name === "livekit") {
    await roomAuthorizationService.setRoomMediaTopology(roomId, "sfu");
  }

  // Signaling Phase 3b: canJoinRoom authorizes two distinct cases — an
  // existing room_members row (a rejoin, already provisioned), or a new
  // user let in because the room is unlocked and under capacity (see that
  // method's doc comment). ensureRoomMembership is a no-op for the former
  // (ON CONFLICT DO NOTHING) and provisions a roster row for the latter, so
  // future rejoins/mute/remove targeting have a row to work with. Runs only
  // now, after every rejection gate above (canJoinRoom, SFU capability) —
  // see this function's "Room-join fix" comment above for why.
  //
  // Role-assignment-gap fix: `message.asHost` (join message field, wire-
  // optional) is this joiner's claim to be the initiator of an ad hoc call
  // room and should be granted 'host' — NOT trusted blindly; see
  // ensureRoomMembership's doc comment for the database-enforced
  // first-claim-wins tie-break that actually decides it. Only log an audit
  // entry when this call is the one that actually won the claim, so a
  // routine `asHost: true` from every participant in a group-call flow
  // (expected — main-app doesn't need to know who else already claimed it)
  // doesn't spam the audit log with no-ops.
  const requestedRole: RoomMemberRole = message.asHost === true ? "host" : "member";
  const hostGranted = await roomAuthorizationService.ensureRoomMembership(userId, roomId, requestedRole);
  if (hostGranted) {
    logAudit("room_host_granted", { roomId, actorUserId: userId, mechanism: "first_join_claim" }, false);
  }

  // Phase 6d: if this (roomId, userId, deviceId) already has an active
  // connection — a second tab, or a reconnect racing the old connection's
  // cleanup — close/replace it before registering the new one, so the old
  // socket doesn't linger open after its membership record gets
  // overwritten. Signaling Phase 6: scoped to the SAME device — a second
  // REAL device joining the same room is not a duplicate and must not be
  // force-disconnected; see src/ws/duplicateJoinGuard.ts's module doc. Runs
  // only now, after every rejection gate above — a join that's about to be
  // rejected must never force-close the caller's own still-good existing
  // connection to this room.
  const replacedExisting = await disconnectExistingConnection(roomId, userId, deviceId, connectionId);
  if (replacedExisting) {
    reconnectsTotal.inc({ kind: "duplicate_connection_replaced" });
  }

  await addClientToRoom(roomId, userId, deviceId, role, socket, connectionId);

  // Signaling Phase 2: presence + distributed connection registry, both
  // additive bookkeeping — neither changes the join response or the
  // broadcast below.
  void setPresence(userId, "in_call").catch((err: unknown) => {
    logError("Failed to set presence on room join", { userId, roomId, message: err instanceof Error ? err.message : String(err) });
  });
  void setConnectionRoom(connectionId, roomId).catch((err: unknown) => {
    logError("Failed to update connection registry on room join", {
      connectionId,
      userId,
      roomId,
      message: err instanceof Error ? err.message : String(err),
    });
  });

  // CALL-B14: say whether this person can use host controls here, so the
  // app only shows them to the real host or a moderator.
  const canModerate = await roomAuthorizationService.isHostOrModerator(userId, roomId).catch(() => false);
  send(socket, { type: "joined", roomId, userId, role, members, canModerate });
  // CALL-B13: a host mute survives rejoining — tell the rejoined person again.
  if (await redis.sismember(hostMutedKey(roomId), userId).catch(() => 0)) {
    send(socket, { type: "participant-mute-changed", targetId: userId, muted: true, changedBy: null });
  }
  endJoinTimer();
  await broadcastToRoom(roomId, { type: "user-joined", userId, role }, userId);
  if (message.inviteeIds?.length && !members.some((m) => m !== userId)) {
    void ringGroupCallMembers(roomId, userId, message.inviteeIds, message.callType);
  }
  broadcastViewerCount(roomId);

  // Signaling Phase 12: unlike polls (which have no sync-on-join and rely
  // on still being active when the next poll-vote-update broadcasts), a
  // task list is meant to be readable at a glance by someone who joins
  // mid-session — sending it nowhere would make the checklist pointless for
  // any late joiner. Sent to every joiner regardless of whether the room
  // has any tasks yet (an empty array is a valid, meaningful answer).
  const currentTasks = await getTaskList(roomId);
  send(socket, { type: "task-list-sync", tasks: currentTasks });

  // Signaling Phase 10: hand this participant its routing plan (mesh
  // peer-links, or an SFU credential — see mediaServerAdapter.ts). Sent to
  // the new joiner on EVERY join regardless of topology, so main-app always
  // has an explicit, authoritative answer instead of inferring "no message
  // = mesh."
  //
  // Phase 16 step 7: a world-voice room additionally resolves this
  // participant's publish role (host/speaker/listener — see
  // resolveVoiceRoomParticipantRole) so LiveKitMediaServerAdapter mints the
  // right canPublish grant. A CALL never computes this (isWorldVoiceRoom is
  // false), so mediaAdapter.planRoutingForRoom's role param stays omitted
  // there, preserving the exact pre-Phase-16 "everyone can publish"
  // behavior for calls.
  const ownRoutingPlan = isWorldVoiceRoom
    ? await mediaAdapter.planRoutingForRoom(roomId, participantsAfterJoin, userId, await resolveVoiceRoomParticipantRole(roomId, userId))
    : await mediaAdapter.planRoutingForRoom(roomId, participantsAfterJoin, userId, streamMediaRole);
  send(socket, { type: "media-routing-plan", ...ownRoutingPlan });

  // If THIS join is the one that crosses the mesh->SFU threshold, every
  // ALREADY-connected participant also needs its own freshly-minted SFU
  // credential (a participantCredential is inherently per-participant — see
  // MediaRoutingPlan's doc comment) so their clients can migrate off mesh.
  // Not re-sent on every subsequent join once the room is already SFU:
  // existing members already hold a valid credential and don't need a new
  // one just because someone else joined. Known, deliberate limitation
  // (out of this phase's signaling-side scope): this does not — and
  // cannot, from the server alone — retroactively verify that those
  // ALREADY-connected participants support Insertable Streams; they joined
  // under mesh's rules before this room needed encryption capability at
  // all. main-app is responsible for having each already-connected client
  // react to a "sfu" media-routing-plan by re-checking its own capability
  // and leaving gracefully if unsupported — see CLAUDE.md's Phase 10
  // section.
  if (mediaAdapter.name === "livekit") {
    // Fix P2.4b: driven by the PERSISTED decision read at the top of this
    // function (before this join could have set it) rather than a
    // participant-count heuristic — see this room's persistedTopology
    // above. A room that already persisted 'sfu' never needs its EXISTING
    // members re-sent a credential just because someone else joined; only
    // the join that actually FLIPS persistedTopology from null to 'sfu'
    // (this room crossing over right now) does.
    const roomWasAlreadySfu = persistedTopology === "sfu";
    if (!roomWasAlreadySfu) {
      await Promise.all(
        members.map(async (existingUserId) => {
          const theirRoutingPlan = isWorldVoiceRoom
            ? await mediaAdapter.planRoutingForRoom(
                roomId,
                participantsAfterJoin,
                existingUserId,
                await resolveVoiceRoomParticipantRole(roomId, existingUserId),
              )
            : await mediaAdapter.planRoutingForRoom(roomId, participantsAfterJoin, existingUserId, await resolveStreamMediaRole(roomId, existingUserId));
          await relayToRoomMember(roomId, existingUserId, { type: "media-routing-plan", ...theirRoutingPlan });
        }),
      );
    }
  }
}

async function handleLeave(socket: WebSocket): Promise<void> {
  const info = await removeClientFromRoom(socket);
  if (!info) return;

  // Signaling Phase 2: the user is still connected (a "leave" message
  // doesn't necessarily mean the socket itself is closing — see the
  // close/error handlers below, which also call handleLeave as cleanup),
  // so presence reverts to plain "online" rather than "offline". If the
  // socket really is closing, presence will simply expire naturally
  // shortly after (no more heartbeats will arrive to refresh it) — see
  // src/redis/presence.ts's module doc for why that's the intended design.
  void setPresence(info.userId, "online").catch((err: unknown) => {
    logError("Failed to set presence on room leave", {
      userId: info.userId,
      roomId: info.roomId,
      message: err instanceof Error ? err.message : String(err),
    });
  });
  const connectionId = connectionMeta.get(socket)?.connectionId;
  if (connectionId) {
    void setConnectionRoom(connectionId, undefined).catch((err: unknown) => {
      logError("Failed to update connection registry on room leave", {
        connectionId,
        userId: info.userId,
        message: err instanceof Error ? err.message : String(err),
      });
    });
  }

  await broadcastToRoom(info.roomId, { type: "user-left", userId: info.userId });
  broadcastViewerCount(info.roomId);

  // Phase 16 step 5 (worlds voice rooms): the moment a world-voice room
  // hits zero members ANYWHERE (info.roomNowEmpty — see roomState.ts's
  // removeClientFromRoom, cross-instance-accurate via the shared Redis
  // membership hash), tear its session state down so the world's NEXT
  // voice-room session starts fresh rather than inheriting a stale host
  // claim / speaker set / raised-hand queue / lock. Never runs for an
  // ordinary call/stream room (parseWorldVoiceRoomId returns null for
  // those), and never runs while the room still has other members left.
  const emptiedWorldVoiceWorldId = info.roomNowEmpty ? parseWorldVoiceRoomId(info.roomId) : null;
  if (emptiedWorldVoiceWorldId !== null) {
    await Promise.all([
      roomAuthorizationService.teardownVoiceRoomSession(info.roomId),
      teardownVoiceRoomState(info.roomId),
      // Worlds Voice Rooms REST layer (src/worldVoiceRegistry.ts): keeps
      // `world_voice_sessions` from going stale when a session's last
      // participant leaves via this ORDINARY WS path rather than that
      // layer's own REST `leave` — a no-op if no active session row exists
      // for this world (e.g. this room was only ever used over WS). See
      // endActiveSessionForRoomIfAny's own doc comment.
      endActiveSessionForRoomIfAny(emptiedWorldVoiceWorldId, info.roomId),
    ]);
  }
}

function isValidTimestamp(timestamp: unknown): timestamp is string {
  if (typeof timestamp !== "string") return false;
  const parsed = Date.parse(timestamp);
  if (Number.isNaN(parsed)) return false;
  const diffMs = Math.abs(Date.now() - parsed);
  return diffMs <= 30_000;
}

async function handleRelay(socket: WebSocket, message: RelayMessage): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  const { seq, timestamp, targetId, type } = message;

  if (typeof seq !== "number" || !Number.isFinite(seq)) {
    sendError(socket, "Message requires a numeric seq field.");
    return;
  }

  // Phase 6c: last-seq tracking lives in Redis (`seq:{userId}:{deviceId}`,
  // 1h TTL — src/redis/roomState.ts), shared across instances, so a stale/
  // duplicate seq is caught correctly even if the sender's messages happen
  // to hit different instances over time. Signaling Phase 6: keyed by
  // deviceId too — each of a user's devices relays using its own
  // independently-incrementing seq counter, so sharing one counter across
  // devices would cause spurious rejections the moment two devices'
  // sequences interleave (see roomState.ts's getLastSeq doc comment).
  const lastSeq = await getLastSeq(info.userId, info.deviceId);
  if (seq <= lastSeq) {
    sendError(socket, "Stale or duplicate seq; message dropped.");
    return;
  }

  if (!isValidTimestamp(timestamp)) {
    sendError(socket, "Message requires a valid timestamp within 30 seconds of server time.");
    return;
  }

  await setLastSeq(info.userId, info.deviceId, seq);

  // CALL-B13: people who block each other can't ring each other, even if
  // they share a room (checked for the first message of a call).
  if (type === "offer" && targetId && targetId !== info.userId && (await areBlockedEitherDirection(info.userId, targetId))) {
    send(socket, { type: "call-unavailable", targetId });
    return;
  }

  if (type === "ice-restart" || type === "renegotiate-offer" || type === "renegotiate-answer") {
    // Signaling Phase 5: this server only relays these (Phase 3a's
    // client-driven design — see config.ts's callRingTimeoutMs doc
    // comment for the same theme), so "outcome" here means "successfully
    // relayed," not "the ICE restart itself succeeded" — this server has
    // no visibility into actual ICE connectivity outcomes, only into
    // whether it delivered the signaling message. Still useful: a spike
    // in ice-restart volume is itself an operational signal (see
    // README's recommended alert thresholds).
    iceEventsTotal.inc({ type, outcome: "relayed" });
  } else if (type === "answer") {
    // Signaling Phase 5: a reasonable APPROXIMATION for "a call reached
    // connected state" — this server doesn't model "one call" as a first-
    // class entity (see mediaServerAdapter.ts's doc comment on why
    // topology decisions live outside this relay path), so this counts
    // per successfully-relayed "answer" message, which slightly
    // overcounts relative to "one call" in a group/mesh scenario (N-1
    // answers for one N-person call joining). Good enough for the
    // operational "is call volume climbing/crashing" signal this gauge is
    // for; not a precise business metric.
    activeCalls.inc();

    const joinStartedAt = roomJoinStartedAt.get(info.roomId);
    if (joinStartedAt !== undefined) {
      callSetupTimeSeconds.observe((Date.now() - joinStartedAt) / 1000);
      roomJoinStartedAt.delete(info.roomId);
      roomJoinSpans.get(info.roomId)?.end();
      roomJoinSpans.delete(info.roomId);
    }
  } else if (type === "hangup" || type === "call-decline") {
    activeCalls.dec();
  }

  const relayed = { ...message, type, senderId: info.userId };

  // Authorization: a sender may only relay to a target who is a member of
  // the SAME room the sender already (authorized-ly) joined — enforced by
  // checking Redis room membership (relayToRoomMember), never a global user
  // index. This is unchanged in spirit from earlier phases; what's new in
  // Phase 6c is that the target may be connected to a DIFFERENT instance
  // than the sender, so delivery goes through Redis pub/sub
  // (broadcastToRoom/relayToRoomMember) instead of a direct local socket
  // lookup. If unset, this falls back to a room-wide broadcast, which is
  // likewise scoped to the sender's own room.
  if (targetId) {
    const delivered = await relayToRoomMember(info.roomId, targetId, relayed);
    if (type === "offer" && !delivered) {
      // The person being called isn't connected anywhere, so nothing will
      // ring. Tell the caller right away instead of letting them wait for
      // the ring timeout, and leave the callee a missed-call notice.
      send(socket, { type: "call-unavailable", targetId });
      void recordMissedCall(info.userId, targetId, undefined);
    } else if (type === "call-timeout" || type === "call-cancel") {
      const callType = (message as { callType?: unknown }).callType;
      void recordMissedCall(info.userId, targetId, callType === "audio" || callType === "video" ? callType : undefined);
    }
    return;
  }

  await broadcastToRoom(info.roomId, relayed, info.userId);
}

/**
 * Rings the other members of a group chat when someone starts its group
 * call (the first person into an empty call room who names invitees).
 * Before this nobody was told a group call had started, so members only
 * found it by starting a call themselves. Only current members of a real
 * group chat are rung, never across a block, and one room rings at most
 * once a minute. Each member's open app gets a "group-call-ring" message
 * (it rings like a 1:1 call and answering joins the group call).
 */
async function ringGroupCallMembers(roomId: string, callerUserId: string, inviteeIds: readonly string[], callType: "audio" | "video" | undefined): Promise<void> {
  try {
    // Groups live in two places: the groups system ("gconv-…" ids) and the
    // older group chats. The caller must be a member of whichever it is.
    const isNewGroup = roomId.startsWith("gconv-");
    const isMember = async (userId: string) =>
      isNewGroup ? isGroupMember(roomId, userId) : Boolean(await getGroupMember(roomId, userId));
    if (!isNewGroup && !(await getGroupChat(roomId))) return;
    if (!(await isMember(callerUserId))) return;
    const fresh = await redis.set(`group-call-ring:${roomId}`, "1", "EX", 60, "NX");
    if (fresh !== "OK") return;
    for (const inviteeId of new Set(inviteeIds)) {
      if (inviteeId === callerUserId) continue;
      if (!(await isMember(inviteeId))) continue;
      if (await areBlockedEitherDirection(callerUserId, inviteeId)) continue;
      await pushToUser(inviteeId, { type: "group-call-ring", roomId, from: callerUserId, callType: callType ?? "video" });
    }
  } catch (err) {
    logError("Failed to ring group call members", {
      roomId,
      callerUserId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Leaves the callee a "missed_call" notification (shown in their
 * notifications and pushed to their phone when the app is closed), so a
 * call that rang out, was cancelled, or couldn't ring at all isn't lost.
 * At most one per caller/callee pair per 30 s: an unanswered call can send
 * both "call-unavailable" (here) and a later call-timeout/call-cancel from
 * the caller, and that is still one missed call. Never notifies across a
 * block. Fire-and-forget: it must never delay or fail the relay itself.
 */
async function recordMissedCall(callerUserId: string, calleeUserId: string, callType: "audio" | "video" | undefined): Promise<void> {
  if (callerUserId === calleeUserId) return;
  try {
    if (await areBlockedEitherDirection(callerUserId, calleeUserId)) return;
    const fresh = await redis.set(`missed-call:${callerUserId}:${calleeUserId}`, "1", "EX", 30, "NX");
    if (fresh !== "OK") return;
    const conversationId = oneToOneConversationId(callerUserId, calleeUserId);
    await createNotification({
      recipientUserId: calleeUserId,
      actorUserId: callerUserId,
      type: "missed_call",
      contentType: "conversation",
      contentId: conversationId,
      metadata: { conversationId, callType: callType ?? null },
    });
  } catch (err) {
    logError("Failed to record missed call", {
      callerUserId,
      calleeUserId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Broadcasts a hand-picked field set, NOT the raw or zod-validated message
 * object — every field a recipient needs (text OR envelope, plus id/
 * viewOnce/expiresInSeconds for the 1:1 encrypted case, plus senderDeviceId/targetDeviceId —
 * see messageSchemas.ts's deviceRoutingFieldsSchema doc comment for why
 * these two are relayed at all) must be listed explicitly here or it's
 * silently dropped before reaching the recipient, even though
 * messageSchemas.ts's liveChatMessageSchema already validated it.
 *
 * Verification-pass finding, investigated and confirmed INTENTIONAL, not a
 * bug: no excludeUserId here, so the sender receives its own broadcast back
 * (unlike message-recall/message-edit/view-once-opened just below, which DO
 * exclude the sender). Two independent reasons, checked before concluding
 * this: (1) there is no separate direct "sent" ack for this message type —
 * matches this codebase's dominant pattern (reaction, pin-message,
 * set-slow-mode, host-* actions, raise-hand, task-*, poll-*, reaction-burst-
 * update, guest-approved — see CLAUDE.md's Phase 11 section) of including
 * the actor whenever no dedicated ack exists; (2) unlike recall/edit/
 * view-once-opened (which only ever reference a message the sender already
 * fully knows about), this server stamps an authoritative `timestamp`
 * server-side that the sender does NOT otherwise learn — the broadcast copy
 * is the only way a client optimistically rendering its own sent message
 * gets the server's timestamp to reconcile against. This is also exactly
 * why no excludeUserId (or excludeConnectionId) is needed here for
 * multi-device fan-out: with NO exclusion at all, every socket in the
 * room — every OTHER member, every one of the sender's OWN other devices,
 * AND the originating connection itself — receives this broadcast, which
 * is the intended behavior for both halves of this: self-sync already
 * worked here even before the fix described on handleMessageRecall below
 * (see that comment for the type that genuinely needed a fix).
 */
/**
 * Notifications completeness pass (Part 3). Fire-and-forget from both
 * handleLiveChatMessage/handleLiveChatAttachment's call sites — this must
 * never delay or fail the actual chat relay above, which is the real,
 * time-sensitive delivery path.
 *
 * `recipientUserId` is optional/client-supplied (see messageSchemas.ts's
 * recipientRoutingFieldSchema doc comment for why) — a client that never
 * sends it (every client today, until main-app is updated) means this is
 * a no-op, same "not yet consumed by main-app" posture as Fix P1.1e's
 * inviteeIds field.
 *
 * CRITICAL: this NEVER reads or forwards any message content — not `text`,
 * not `envelope`, not `payload`. Only `conversationId` (a deterministic id
 * derived from the two participants' userIds, not decrypted from
 * anything) and `senderUserId` ever reach the notifications table. This
 * server has no plaintext to leak in the first place for the 1:1 envelope
 * path, but even for the plaintext-group `text` case this deliberately
 * still never inspects `message` beyond the two userIds — a notification
 * row is not the place to relax that boundary, regardless of which wire
 * shape happened to carry this particular message.
 *
 * Presence check: if the recipient currently has ANY active WebSocket
 * connection (status !== "offline" — busy/away/in_call all still mean a
 * live connection exists), real-time delivery already reached them via the
 * broadcast above, so creating a notification row here would be pure
 * redundant noise — same "don't notify what real-time already covered"
 * reasoning this repo already applies to not notifying users about their
 * own actions (recipientUserId === actorUserId in
 * notificationsService.ts's createNotification).
 */
async function maybeNotifyNewMessage(senderUserId: string, recipientUserId: string | undefined): Promise<void> {
  if (!recipientUserId || recipientUserId === senderUserId) return;

  try {
    const presence = await getPresence(recipientUserId);
    if (presence.status !== "offline") return;

    const conversationId = oneToOneConversationId(senderUserId, recipientUserId);
    // Muted chat -> no notification.
    if (await isChatMuted(conversationId, recipientUserId)) return;
    // One message is sent as one copy per device, so this ran once per copy
    // and people got several "new message" notifications for one message.
    // Now: at most one per chat per cooldown (same as groups).
    const fresh = await redis.set(`dm-msg-notify:${conversationId}:${recipientUserId}`, "1", "EX", config.inbox.groupNotifyCooldownSeconds, "NX");
    if (fresh !== "OK") return;
    await createNotification({
      recipientUserId,
      actorUserId: senderUserId,
      type: "new_message",
      contentType: "conversation",
      contentId: conversationId,
      metadata: { conversationId, senderUserId },
    });
  } catch (err) {
    logError("Failed to create new-message notification", {
      senderUserId,
      recipientUserId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Real Privacy & Safety backend — closes the "existing conversations
 * between now-blocked users should stop allowing NEW messages" gap.
 * `recipientUserId` is the SAME optional, client-supplied, "routing
 * identity only" field the notifications completeness pass added for
 * maybeNotifyNewMessage above — see messageSchemas.ts's
 * recipientRoutingFieldSchema doc comment. This server has no other way
 * to learn who a 1:1 chat's other participant is (broadcastToRoom is a
 * pure room broadcast with no server-side "the recipient" concept — see
 * that doc comment) — a client that never sends this field (every current
 * client, until main-app is updated, same as new_message notifications)
 * means this check is a no-op and the message still relays exactly as
 * before. Group rooms never populate this field at all (there's no single
 * "the recipient" in a group), so this never fires there either — a real,
 * known limitation, not silently pretended away.
 */
async function isMessageBlockedByRecipient(senderUserId: string, recipientUserId: string | undefined): Promise<boolean> {
  if (!recipientUserId || recipientUserId === senderUserId) return false;
  return areBlockedEitherDirection(senderUserId, recipientUserId);
}

/**
 * Connect real-features pass — real conversation streak tracking.
 * Fire-and-forget from both handleLiveChatMessage/handleLiveChatAttachment's
 * call sites, same posture as maybeNotifyNewMessage above (this must never
 * delay or fail the actual chat relay). Reuses the SAME `recipientUserId`
 * field (and the same derived deterministic conversationId,
 * `oneToOneConversationId`) that field's other two consumers
 * (maybeNotifyNewMessage, isMessageBlockedByRecipient) already established
 * — a client that never sends it (every client today, until main-app is
 * updated) means streak tracking is a no-op, same "not yet consumed by
 * main-app" posture as those two. See conversationStreakService.ts's
 * module doc comment for why this is scoped to 1:1 conversations only.
 */
function maybeRecordConversationActivity(senderUserId: string, recipientUserId: string | undefined): void {
  if (!recipientUserId || recipientUserId === senderUserId) return;

  const conversationId = oneToOneConversationId(senderUserId, recipientUserId);
  recordConversationActivity(conversationId, senderUserId).catch((err: unknown) => {
    logError("Failed to record conversation activity for streak tracking", {
      senderUserId,
      conversationId,
      message: err instanceof Error ? err.message : String(err),
    });
  });
}


// -----------------------------------------------------------------------------
// Group messages, Part 2
// -----------------------------------------------------------------------------


// -----------------------------------------------------------------------------
// Offline delivery (Part 3)
// -----------------------------------------------------------------------------

/** 1:1 chat types whose per-device encrypted copies are kept for offline devices. */
const INBOX_CHAT_TYPES = new Set([
  "live-chat-message",
  "live-chat-attachment",
  "content-share",
  "message-recall",
  "message-edit",
  "view-once-opened",
  "message-reaction-added",
  "message-reaction-removed",
]);

/** Veil rooms keep only what the Veil chat uses: messages and read signals (for "after read"). */
const INBOX_VEIL_TYPES = new Set(["live-chat-message", "message-read"]);

/** The 1:1 types that are real new messages (count as unread); the rest are silent. */
const INBOX_COUNTED_TYPES = new Set(["live-chat-message", "live-chat-attachment", "content-share"]);

/**
 * Same as broadcastToRoom, plus: an encrypted copy addressed to one device
 * in a 1:1 chat room ("chat_<a>_<b>") is also saved to that device's inbox
 * (only if the device belongs to one of the two people in that chat), and
 * the live copy carries `inboxId` so the device can confirm it got it.
 */
async function relayChatToRoom(
  roomId: string,
  payload: Record<string, unknown>,
  excludeUserId?: string,
  excludeConnectionId?: string,
): Promise<void> {
  let out = payload;
  const sender = typeof payload.userId === "string" ? payload.userId : "";
  const targetDeviceId = typeof payload.targetDeviceId === "string" ? payload.targetDeviceId : "";
  const isVeil = roomId.startsWith("veil-");
  // An ended (removed / blocked) Veil chat: nothing is relayed or stored.
  if (isVeil && sender && !(await isVeilRoomActive(roomId, sender))) return;
  const keepTypes = isVeil ? INBOX_VEIL_TYPES : INBOX_CHAT_TYPES;
  if (sender && targetDeviceId && payload.envelope && (roomId.startsWith("chat_") || isVeil) && keepTypes.has(String(payload.type))) {
    const silent = payload.silent === true || !INBOX_COUNTED_TYPES.has(String(payload.type));
    const ids = await storeInboxFrames(roomId, sender, [{ deviceId: targetDeviceId, frame: payload, silent }], (userId) =>
      userId === sender || (isVeil ? veilRoomId(sender, userId) === roomId : deriveChatPairRoomId(sender, userId) === roomId),
    );
    const inboxId = ids.get(targetDeviceId);
    if (inboxId) out = { ...payload, inboxId };
    if (!silent && !isVeil) {
      const other = (await pool.query<{ user_id: string }>(
        `SELECT DISTINCT user_id FROM devices WHERE device_id = $1 LIMIT 1`, [targetDeviceId],
      ).catch(() => ({ rows: [] as { user_id: string }[] }))).rows[0]?.user_id;
      if (other && other !== sender) void bumpConversationActivity(oneToOneConversationId(sender, other), sender);
    }
  }
  // Medium round 11 (SET-B12): in a group chat, a message isn't delivered
  // to members who blocked the sender or whom the sender blocked.
  if (sender && !isVeil && !roomId.startsWith("chat_")) {
    const members = (await getRoomMemberIds(roomId)).filter((id) => id !== sender);
    if (members.length > 0) {
      const blocked = new Set(
        (await pool.query<{ other: string }>(
          `SELECT CASE WHEN blocker_id = $1 THEN blocked_id ELSE blocker_id END AS other
             FROM blocked_users WHERE (blocker_id = $1 AND blocked_id = ANY($2)) OR (blocked_id = $1 AND blocker_id = ANY($2))`,
          [sender, members],
        ).catch(() => ({ rows: [] as { other: string }[] }))).rows.map((r) => r.other),
      );
      if (blocked.size > 0) {
        await broadcastToRoomSkipping(roomId, out, blocked, excludeUserId, excludeConnectionId);
        return;
      }
    }
  }
  await broadcastToRoom(roomId, out, excludeUserId, excludeConnectionId);
}

/**
 * The chat list is sorted by, and shows the time of, the last message. The
 * server never sees message text (end-to-end encrypted), only that a real
 * message went out — so it just moves the time forward. Throttled to one
 * write per conversation every few seconds. The sender has obviously seen
 * the chat, so their own read time moves up to the recorded last-message
 * time (otherwise your own message shows as unread to you) — never past it,
 * so a reply that landed inside the throttle window isn't hidden by it.
 */
async function bumpConversationActivity(conversationId: string, senderUserId: string): Promise<void> {
  try {
    await pool.query(
      `UPDATE conversations SET last_message_at = now()
       WHERE conversation_id = $1 AND last_message_at < now() - interval '3 seconds'`,
      [conversationId],
    );
    await pool.query(
      `UPDATE conversation_members m SET last_read_at = GREATEST(m.last_read_at, c.last_message_at)
         FROM conversations c
        WHERE c.conversation_id = m.conversation_id AND m.conversation_id = $1 AND m.user_id = $2`,
      [conversationId, senderUserId],
    );
  } catch (err) {
    logError("Failed to bump conversation activity", { conversationId, message: err instanceof Error ? err.message : String(err) });
  }
}

/** Same pair-room id main-app derives (src/lib/chatRoomId.ts) — sorted ids, capped at 128 chars. */
function deriveChatPairRoomId(userIdA: string, userIdB: string): string {
  const [first, second] = [userIdA, userIdB].sort();
  const raw = `chat_${first}_${second}`;
  return raw.length <= 128 ? raw : raw.slice(0, 128);
}

/** True when `userId` and the other person in this 1:1 room have blocked each other (either way). */
async function isPairRoomBlocked(roomId: string, userId: string): Promise<boolean> {
  const peer = pairRoomPeer(roomId, userId);
  return peer ? areBlockedEitherDirection(userId, peer) : false;
}

/**
 * Fix round 2 (CON-B17): every message kind that reaches the other person
 * in a 1:1 room. Checked once, centrally, in handleIncomingMessage, instead
 * of route by route (where shared posts, reactions, edits, read receipts
 * and typing used to slip through). Hang-up and decline still pass, so a
 * call that was already ringing when someone blocked can still end.
 */
const PAIR_BLOCK_LOUD_TYPES = new Set(["live-chat-message", "live-chat-attachment", "content-share", "offer", "answer", "ice-candidate", "ice-restart", "renegotiate-offer", "renegotiate-answer"]);
const PAIR_BLOCK_SILENT_TYPES = new Set([
  "message-recall",
  "message-edit",
  "view-once-opened",
  "message-read",
  "reaction",
  "message-reaction-added",
  "message-reaction-removed",
  "typing",
  "raise-hand",
  "media-state",
]);

/**
 * A group member who isn't in the chat right now gets one "new message"
 * notification per group per cooldown (default 5 min), not one per message.
 * No content — just who and which group.
 */
async function notifyOfflineGroupMembers(conversationId: string, senderUserId: string, userIds: string[], mentioned: Set<string> = new Set()): Promise<void> {
  // The group's name, so the notification says which group.
  let groupName: string | null = null;
  try {
    const g = await pool.query<{ name: string | null }>(`SELECT name FROM conversations WHERE conversation_id = $1`, [conversationId]);
    groupName = g.rows[0]?.name ?? null;
  } catch { /* the notification still goes without the name */ }
  for (const userId of userIds) {
    if (userId === senderUserId) continue;
    try {
      if (await isChatMuted(conversationId, userId)) continue;
      // Round 1 (CON-I27): a mention is told even inside the quiet gap between group notifications.
      const isMention = mentioned.has(userId);
      if (!isMention) {
        const fresh = await redis.set(`group-msg-notify:${conversationId}:${userId}`, "1", "EX", config.inbox.groupNotifyCooldownSeconds, "NX");
        if (fresh !== "OK") continue;
      }
      await createNotification({
        recipientUserId: userId,
        actorUserId: senderUserId,
        type: "new_message",
        contentType: "conversation",
        contentId: conversationId,
        metadata: { conversationId, senderUserId, isGroup: true, ...(isMention ? { mention: true } : {}), ...(groupName ? { groupName: groupName.slice(0, 80) } : {}) },
      });
    } catch (err) {
      logError("Failed to create group message notification", { conversationId, message: err instanceof Error ? err.message : String(err) });
    }
  }
}

const isRealGroupRoom = (roomId: string) => roomId.startsWith("gconv-");

/**
 * Chat types that carried group content in PLAINTEXT before Part 2 (or
 * broadcast a 1:1-style envelope to the whole room). In a real group room
 * ("gconv-…") all content must arrive as "group-envelopes" instead, so this
 * server never handles readable group messages.
 */
const LEGACY_GROUP_CONTENT_TYPES = new Set([
  "live-chat-message",
  "live-chat-attachment",
  "content-share",
  "message-recall",
  "message-edit",
  "view-once-opened",
  "message-read",
  "message-reaction-added",
  "message-reaction-removed",
]);

/**
 * Relays one group message's per-device encrypted copies. Each member only
 * receives the copies addressed to them (grouped into one frame per
 * member); members not currently in the room are skipped (no offline
 * delivery yet — same as 1:1 chat). Nothing is decrypted or stored here.
 */
async function handleGroupEnvelopes(socket: WebSocket, message: GroupEnvelopesMessage): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }
  if (!isRealGroupRoom(info.roomId)) {
    sendError(socket, "group-envelopes can only be sent in a group chat.", "VALIDATION_ERROR");
    return;
  }

  // Round 4 (CON-I34): admin-only groups and slow mode. Only new messages
  // count; reactions, edits, read receipts and poll votes are "silent".
  if (!message.silent) {
    const rules = await groupSendRules(info.roomId, info.userId);
    const isAdmin = rules.role === "owner" || rules.role === "admin";
    if (rules.role && !isAdmin) {
      if (rules.onlyAdminsSend) {
        sendError(socket, "Only admins can send messages in this group.", "GROUP_ADMINS_ONLY");
        return;
      }
      const wait = await checkSlowMode(info.roomId, info.userId, rules.slowModeSeconds);
      if (wait > 0) {
        sendError(socket, `Slow mode is on. You can send again in ${wait} second${wait === 1 ? "" : "s"}.`, "GROUP_SLOW_MODE");
        return;
      }
    }
  }

  const timestamp = new Date().toISOString();

  // Offline delivery: keep each copy for its device (current members only).
  // Fix round 2 (CON-B17): inside a group, a copy never goes to someone
  // the sender blocked or who blocked the sender.
  const members = new Set(
    (await pool.query<{ user_id: string }>(
      `SELECT m.user_id FROM conversation_members m
        WHERE m.conversation_id = $1 AND m.user_id = ANY($2)
          AND (m.user_id = $3 OR NOT EXISTS (
            SELECT 1 FROM blocked_users b
             WHERE (b.blocker_id = $3 AND b.blocked_id = m.user_id) OR (b.blocker_id = m.user_id AND b.blocked_id = $3)))`,
      [info.roomId, Array.from(new Set(message.envelopes.map((e) => e.targetUserId))), info.userId],
    )).rows.map((r) => r.user_id),
  );
  const inboxIds = await storeInboxFrames(
    info.roomId,
    info.userId,
    message.envelopes.map((entry) => ({
      deviceId: entry.targetDeviceId,
      expectUserId: entry.targetUserId,
      frame: { type: "group-envelopes", roomId: info.roomId, userId: info.userId, senderDeviceId: message.senderDeviceId, envelopes: [entry], timestamp },
      silent: !!message.silent,
    })),
    (userId) => members.has(userId),
  );
  if (!message.silent) void bumpConversationActivity(info.roomId, info.userId);
  // Round 1 (CON-I27): note who was @mentioned (only for a real new message).
  let mentioned = new Set<string>();
  if (!message.silent && message.mentions?.length) {
    try {
      mentioned = new Set(await recordMentions(info.roomId, info.userId, message.mentions));
    } catch (err) {
      logError("Failed to record mentions", { roomId: info.roomId, message: err instanceof Error ? err.message : String(err) });
    }
  }

  const byUser = new Map<string, (GroupEnvelopesMessage["envelopes"][number] & { inboxId?: string })[]>();
  for (const entry of message.envelopes) {
    if (!members.has(entry.targetUserId)) continue;
    const list = byUser.get(entry.targetUserId) ?? [];
    const inboxId = inboxIds.get(entry.targetDeviceId);
    list.push(inboxId ? { ...entry, inboxId } : entry);
    byUser.set(entry.targetUserId, list);
  }
  const payloads = new Map<string, unknown>();
  for (const [userId, envelopes] of byUser) {
    payloads.set(userId, {
      type: "group-envelopes",
      roomId: info.roomId,
      userId: info.userId,
      senderDeviceId: message.senderDeviceId,
      envelopes,
      timestamp,
    });
  }
  const delivered = await relayToRoomMembers(info.roomId, payloads);
  const missed = Array.from(byUser.keys()).filter((u) => !delivered.includes(u));
  if (missed.length && !message.silent) void notifyOfflineGroupMembers(info.roomId, info.userId, missed, mentioned);
  // Small ack so the sender can show "sent" (and how many people were online).
  send(socket, { type: "group-envelopes-ack", roomId: info.roomId, deliveredTo: delivered.filter((u) => u !== info.userId).length, timestamp });
}

/**
 * History sync: delivers an encrypted history chunk to ANOTHER device of the
 * sender's own account (live if that device is in the room, and kept in its
 * inbox otherwise). The target must be an active device of the sender.
 */
async function handleHistorySync(socket: WebSocket, message: HistorySyncMessage): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }
  const payload: Record<string, unknown> = {
    type: "history-sync",
    roomId: info.roomId,
    userId: info.userId,
    senderDeviceId: message.senderDeviceId,
    targetDeviceId: message.targetDeviceId,
    envelope: message.envelope,
    timestamp: new Date().toISOString(),
  };
  const ids = await storeInboxFrames(info.roomId, info.userId, [{ deviceId: message.targetDeviceId, frame: payload, silent: true }], (userId) => userId === info.userId);
  const inboxId = ids.get(message.targetDeviceId);
  if (!inboxId) {
    sendError(socket, "history-sync can only target another of your own active devices.", "VALIDATION_ERROR");
    return;
  }
  await relayToRoomMember(info.roomId, info.userId, { ...payload, inboxId });
}

/** Drops a removed/left member's live connections from a group room (see roomEviction.ts). */
setRoomEvictionHandler(async (roomId, userId, reason) => {
  for (const socket of getLocalSocketsInRoom(roomId, userId)) {
    send(socket, { type: "room-access-revoked", roomId, reason });
    await handleLeave(socket);
  }
});

async function handleLiveChatMessage(socket: WebSocket, message: LiveChatMessage): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  if (await isMessageBlockedByRecipient(info.userId, message.recipientUserId)) {
    sendError(socket, "You cannot message this user.", "USER_BLOCKED");
    return;
  }

  const isVeilRoom = info.roomId.startsWith("veil-");
  if (isVeilRoom && !(await isVeilRoomActive(info.roomId, info.userId))) {
    sendError(socket, "This Veil chat has ended.", "VEIL_ENDED");
    return;
  }

  await relayChatToRoom(info.roomId, {
    type: "live-chat-message",
    userId: info.userId,
    ...(message.text !== undefined ? { text: message.text } : {}),
    ...(message.envelope !== undefined ? { envelope: message.envelope } : {}),
    ...(message.id !== undefined ? { id: message.id } : {}),
    ...(message.viewOnce !== undefined ? { viewOnce: message.viewOnce } : {}),
    ...(message.expiresInSeconds !== undefined ? { expiresInSeconds: message.expiresInSeconds } : {}),
    ...(message.senderDeviceId !== undefined ? { senderDeviceId: message.senderDeviceId } : {}),
    ...(message.targetDeviceId !== undefined ? { targetDeviceId: message.targetDeviceId } : {}),
    timestamp: new Date().toISOString(),
  });

  // Veil stays out of the normal chat list and the Signal feed: no
  // "new message" notification and no chat-activity bump — only a private
  // Veil signal to the other person's own app (no name, no text).
  if (isVeilRoom) {
    void maybeSignalVeilMessage(info.roomId, info.userId);
    return;
  }
  void maybeNotifyNewMessage(info.userId, message.recipientUserId);
  maybeRecordConversationActivity(info.userId, message.recipientUserId);
}

/** Tells the other person's app a Veil message is waiting (only if they don't have the chat open; at most once per 30 s per chat). */
async function maybeSignalVeilMessage(roomId: string, senderUserId: string): Promise<void> {
  try {
    const peer = veilPeerFromRoom(roomId, senderUserId);
    if (!peer || (await isRoomMember(roomId, peer))) return;
    const fresh = await redis.set(`veil-msg-signal:${roomId}:${peer}`, "1", "EX", 30, "NX");
    if (fresh !== "OK") return;
    await pushToUser(peer, { type: "veil-message-waiting", roomId });
    // Connect & Veil round 3: app closed + setting on → one push saying only "Skrim".
    void maybeQuietVeilPush(peer);
  } catch (err) {
    logError("Failed to send Veil message signal", { message: err instanceof Error ? err.message : String(err) });
  }
}

/**
 * Fix (self-sync): previously excluded by `info.userId` (user-scoped —
 * see roomState.ts's broadcastToRoom/deliverLocally), which excluded
 * EVERY connection belonging to that user, including the sender's own
 * OTHER devices, not just the exact socket that sent this message — so
 * this account's other devices never received a self-sync copy of a
 * recall, even though main-app's broadcastEncryptedEnvelope sends one
 * addressed to them. That was previously treated as an accepted,
 * out-of-scope consequence of a prior verification pass's "exclude the
 * sender" finding; re-evaluated per this task and found NOT actually in
 * conflict with that finding, which is why this is fixed now rather than
 * left flagged: that finding was specifically about whether the
 * ORIGINATING CONNECTION sees its own recall echoed back (it shouldn't —
 * it already knows locally that it recalled its own message), which is a
 * different question from whether the sender's OTHER devices see it (they
 * should — same self-sync every other encrypted send gets). Now excludes
 * `info.connectionId` (the one specific socket that sent this) instead of
 * `info.userId` — the originating connection still gets no echo (the
 * prior finding's behavior is fully preserved), but this account's other
 * devices, and every other room member, now receive it exactly like a
 * peer would.
 */
async function handleMessageRecall(socket: WebSocket, message: MessageRecallMessage): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  await relayChatToRoom(
    info.roomId,
    {
      type: "message-recall",
      userId: info.userId,
      envelope: message.envelope,
      ...(message.senderDeviceId !== undefined ? { senderDeviceId: message.senderDeviceId } : {}),
      ...(message.targetDeviceId !== undefined ? { targetDeviceId: message.targetDeviceId } : {}),
      timestamp: new Date().toISOString(),
    },
    undefined,
    info.connectionId,
  );
}

/** See handleMessageRecall's doc comment — same self-sync fix (excludeConnectionId, not excludeUserId) applies here. */
async function handleMessageEdit(socket: WebSocket, message: MessageEditMessage): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  await relayChatToRoom(
    info.roomId,
    {
      type: "message-edit",
      userId: info.userId,
      envelope: message.envelope,
      ...(message.senderDeviceId !== undefined ? { senderDeviceId: message.senderDeviceId } : {}),
      ...(message.targetDeviceId !== undefined ? { targetDeviceId: message.targetDeviceId } : {}),
      timestamp: new Date().toISOString(),
    },
    undefined,
    info.connectionId,
  );
}

/** See handleMessageRecall's doc comment — same self-sync fix (excludeConnectionId, not excludeUserId) applies here. */
async function handleViewOnceOpened(socket: WebSocket, message: ViewOnceOpenedMessage): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  await relayChatToRoom(
    info.roomId,
    {
      type: "view-once-opened",
      userId: info.userId,
      envelope: message.envelope,
      ...(message.senderDeviceId !== undefined ? { senderDeviceId: message.senderDeviceId } : {}),
      ...(message.targetDeviceId !== undefined ? { targetDeviceId: message.targetDeviceId } : {}),
      timestamp: new Date().toISOString(),
    },
    undefined,
    info.connectionId,
  );
}

/**
 * Fix: "live-chat-attachment" — relays an attachment's small key/IV/CDN-
 * pointer metadata (never the file bytes themselves — see
 * messageSchemas.ts's doc comment), opaque either way (`envelope`,
 * encrypted, or `payload`, plaintext for group chats — see that schema's
 * doc comment for why group gets no envelope). Same include-the-sender
 * reasoning as handleLiveChatMessage (no dedicated ack, and the sender's
 * own other devices need the self-sync copy too) — deliberately no
 * exclusion at all, for the identical reason. Already correct for
 * self-sync from day one (no fix needed here — see handleMessageRecall's
 * doc comment for the type that actually needed one). Real Privacy &
 * Safety backend — same block check as handleLiveChatMessage (see
 * isMessageBlockedByRecipient's doc comment).
 */
async function handleLiveChatAttachment(socket: WebSocket, message: LiveChatAttachmentMessage): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  if (await isMessageBlockedByRecipient(info.userId, message.recipientUserId)) {
    sendError(socket, "You cannot message this user.", "USER_BLOCKED");
    return;
  }

  const silent = allowSilentAttachment(info.userId, message);
  await relayChatToRoom(info.roomId, {
    type: "live-chat-attachment",
    userId: info.userId,
    ...(message.envelope !== undefined ? { envelope: message.envelope } : {}),
    ...(message.payload !== undefined ? { payload: message.payload } : {}),
    ...(message.id !== undefined ? { id: message.id } : {}),
    ...(message.viewOnce !== undefined ? { viewOnce: message.viewOnce } : {}),
    ...(message.expiresInSeconds !== undefined ? { expiresInSeconds: message.expiresInSeconds } : {}),
    ...(message.senderDeviceId !== undefined ? { senderDeviceId: message.senderDeviceId } : {}),
    ...(message.targetDeviceId !== undefined ? { targetDeviceId: message.targetDeviceId } : {}),
    ...(silent ? { silent: true } : {}),
    timestamp: new Date().toISOString(),
  });

  if (silent) return; // e.g. a poll vote: not a new message
  void maybeNotifyNewMessage(info.userId, message.recipientUserId);
  maybeRecordConversationActivity(info.userId, message.recipientUserId);
}

/**
 * Feature: content-share — relays a Pulse post/Spark/Vibe share into a chat
 * thread's room (main-app's PulseSendSheet "Send in Connect" flow). Same
 * include-the-sender reasoning as handleLiveChatAttachment (no dedicated
 * ack, and the sender's own other devices need the self-sync copy too) —
 * deliberately no exclusion at all, for the identical reason. Same opaque
 * relay treatment as every other chat message type: for the 1:1 `envelope`
 * path this server never sees contentType/contentId/snapshot at all; for
 * the group `payload`-shaped path (contentType/contentId/snapshot as
 * top-level plaintext fields — see messageSchemas.ts's doc comment) it
 * relays the already-validated fields verbatim without interpreting them
 * further.
 */
async function handleContentShare(socket: WebSocket, message: ContentShareMessage): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  await relayChatToRoom(info.roomId, {
    type: "content-share",
    userId: info.userId,
    ...(message.envelope !== undefined ? { envelope: message.envelope } : {}),
    ...(message.contentType !== undefined ? { contentType: message.contentType } : {}),
    ...(message.contentId !== undefined ? { contentId: message.contentId } : {}),
    ...(message.snapshot !== undefined ? { snapshot: message.snapshot } : {}),
    ...(message.id !== undefined ? { id: message.id } : {}),
    ...(message.senderDeviceId !== undefined ? { senderDeviceId: message.senderDeviceId } : {}),
    ...(message.targetDeviceId !== undefined ? { targetDeviceId: message.targetDeviceId } : {}),
    timestamp: new Date().toISOString(),
  });
}

/**
 * Fix: "message-read" — relays an opaque read-receipt envelope
 * ({messageId, readAt}, encrypted, this server never sees the plaintext).
 * Excludes only `info.connectionId` (the self-sync fix — see
 * handleMessageRecall's doc comment for the full reasoning), not
 * `info.userId`: the reader's own ORIGINATING connection still gets no
 * echo (it already knows locally that it marked a message read, no ack
 * needed), but this account's OTHER devices now receive the same
 * self-sync copy main-app's broadcastEncryptedEnvelope already addresses
 * to them. main-app's current client code happens to have no use for that
 * copy today (it only ever applies an incoming "message-read" to a
 * message where `sender === 'me'`, i.e. one THIS account sent and the PEER
 * just read — see ChatThreadScreen.tsx) — but this server's job is
 * correct relay, not guessing which copies a particular client build
 * currently uses.
 */
async function handleMessageRead(socket: WebSocket, message: MessageReadMessage): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  await relayChatToRoom(
    info.roomId,
    {
      type: "message-read",
      userId: info.userId,
      envelope: message.envelope,
      ...(message.senderDeviceId !== undefined ? { senderDeviceId: message.senderDeviceId } : {}),
      ...(message.targetDeviceId !== undefined ? { targetDeviceId: message.targetDeviceId } : {}),
      timestamp: new Date().toISOString(),
    },
    undefined,
    info.connectionId,
  );
}

/**
 * Verification-pass finding, investigated and confirmed INTENTIONAL, not a
 * bug: no excludeUserId here, so the sender receives its own broadcast
 * back. There is no separate direct ack for "reaction" — matches this
 * codebase's dominant "no dedicated ack => include the actor" pattern
 * (pin-message, set-slow-mode, host-mute-participant, raise-hand, the
 * task- and poll- actions, reaction-burst-update, guest-approved all
 * follow the same rule — see CLAUDE.md's Phase 11 section, which
 * explicitly cites "reaction" itself as the established precedent this
 * pattern is named after).
 */
async function handleReaction(socket: WebSocket, message: ReactionMessage): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  await broadcastToRoom(info.roomId, {
    type: "reaction",
    userId: info.userId,
    emoji: message.emoji,
    timestamp: new Date().toISOString(),
  });
}

/**
 * Feature: per-message reactions. Excludes only `info.connectionId` (the
 * self-sync fix pattern — see handleMessageRecall's doc comment for the
 * full reasoning), not `info.userId`: the reacting connection already
 * knows locally that it just added this reaction (no ack needed), but this
 * account's OTHER devices need the same self-sync copy every other
 * encrypted-chat-lifecycle action now gets.
 *
 * Relays whichever shape the client sent, unmodified — this server treats
 * `envelope` exactly as opaquely as message-recall/message-edit's envelope
 * (never inspected, just relayed), and `messageId`/`emoji` as plaintext,
 * exactly as pin-message's messageId is. See messageSchemas.ts's
 * module-section doc comment above messageReactionFieldsSchema for the
 * full 1:1-envelope-vs-group-plaintext reasoning — this handler doesn't
 * need to know or care which shape it received; it's schema-validated
 * upstream to be one or the other (or both).
 */
async function handleMessageReactionAdded(socket: WebSocket, message: MessageReactionAddedMessage): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  await relayChatToRoom(
    info.roomId,
    {
      type: "message-reaction-added",
      userId: info.userId,
      ...(message.envelope !== undefined ? { envelope: message.envelope } : {}),
      ...(message.messageId !== undefined ? { messageId: message.messageId } : {}),
      ...(message.emoji !== undefined ? { emoji: message.emoji } : {}),
      ...(message.senderDeviceId !== undefined ? { senderDeviceId: message.senderDeviceId } : {}),
      ...(message.targetDeviceId !== undefined ? { targetDeviceId: message.targetDeviceId } : {}),
      timestamp: new Date().toISOString(),
    },
    undefined,
    info.connectionId,
  );
}

/** See handleMessageReactionAdded's doc comment — identical shape and self-sync behavior, for removing a reaction instead of adding one. */
async function handleMessageReactionRemoved(socket: WebSocket, message: MessageReactionRemovedMessage): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  await relayChatToRoom(
    info.roomId,
    {
      type: "message-reaction-removed",
      userId: info.userId,
      ...(message.envelope !== undefined ? { envelope: message.envelope } : {}),
      ...(message.messageId !== undefined ? { messageId: message.messageId } : {}),
      ...(message.emoji !== undefined ? { emoji: message.emoji } : {}),
      ...(message.senderDeviceId !== undefined ? { senderDeviceId: message.senderDeviceId } : {}),
      ...(message.targetDeviceId !== undefined ? { targetDeviceId: message.targetDeviceId } : {}),
      timestamp: new Date().toISOString(),
    },
    undefined,
    info.connectionId,
  );
}

// -----------------------------------------------------------------------------
// Signaling Phase 4: stream lifecycle, chat/reactions, guest flow.
// -----------------------------------------------------------------------------

/**
 * Redis-backed cache of a stream's `slow_mode_seconds` (Postgres is the
 * source of truth — `stream_chat_settings` — but this avoids a Postgres
 * round trip on every single chat message, which could otherwise be the
 * highest-frequency query this server makes in a busy stream). Short TTL
 * with proactive invalidation-by-overwrite on `handleSetSlowMode`, so a
 * change takes effect immediately for the instance that made it and
 * within the TTL window for every other instance.
 */
const STREAM_CHAT_SETTINGS_CACHE_TTL_SECONDS = 30;

function slowModeCacheKey(roomId: string): string {
  return `stream:${roomId}:slowModeSeconds`;
}

async function getSlowModeSeconds(roomId: string): Promise<number> {
  try {
    const cached = await redis.get(slowModeCacheKey(roomId));
    if (cached !== null) return Number(cached);
  } catch (err) {
    logError("Failed to read slow-mode cache; falling back to Postgres", {
      roomId,
      message: err instanceof Error ? err.message : String(err),
    });
  }

  const result = await pool.query<{ slow_mode_seconds: number }>(
    "SELECT slow_mode_seconds FROM stream_chat_settings WHERE room_id = $1",
    [roomId],
  );
  const seconds = result.rows[0]?.slow_mode_seconds ?? 0;

  redis.set(slowModeCacheKey(roomId), String(seconds), "EX", STREAM_CHAT_SETTINGS_CACHE_TTL_SECONDS).catch(() => {
    // Best-effort cache population; a miss just means the next call
    // re-queries Postgres, not a correctness problem.
  });

  return seconds;
}

async function setSlowModeSecondsCache(roomId: string, seconds: number): Promise<void> {
  try {
    await redis.set(slowModeCacheKey(roomId), String(seconds), "EX", STREAM_CHAT_SETTINGS_CACHE_TTL_SECONDS);
  } catch (err) {
    logError("Failed to update slow-mode cache", { roomId, message: err instanceof Error ? err.message : String(err) });
  }
}

// Per-(room, user) slow-mode enforcement — a SEPARATE Redis-backed bucket
// from the generic per-message-type wsRateLimiter (which still applies as
// a baseline floor regardless of slow mode — see wsRateLimiter.ts's
// comment on "stream-chat-message"). max:1 per window models "at most one
// message every N seconds" directly.
const slowModeLimiter = new TokenBucketRateLimiter("ws-stream-slowmode");

/**
 * Verification-pass finding, investigated and confirmed INTENTIONAL, not a
 * bug: no excludeUserId here, so the sender receives its own broadcast
 * back — same reasoning as "live-chat-message" above: no separate direct
 * ack exists, and the server-generated `messageId` (when the client omits
 * one) plus the server-stamped `timestamp` are only ever learned by the
 * sender through this broadcast. A sender who wants to later pin their own
 * message (pin-message needs the messageId) specifically depends on
 * receiving this copy.
 */
async function handleStreamChatMessage(socket: WebSocket, message: StreamChatMessage): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  const slowModeSeconds = await getSlowModeSeconds(info.roomId);
  if (slowModeSeconds > 0) {
    const allowed = await slowModeLimiter.consume(`${info.roomId}:${info.userId}`, {
      max: 1,
      windowMs: slowModeSeconds * 1000,
    });
    if (!allowed) {
      sendError(socket, `Slow mode is active: wait ${slowModeSeconds}s between messages.`, "SLOW_MODE");
      return;
    }
  }

  const messageId = message.messageId ?? randomUUID();

  await broadcastToRoom(info.roomId, {
    type: "stream-chat-message",
    userId: info.userId,
    text: message.text,
    messageId,
    timestamp: new Date().toISOString(),
  });
}

async function handlePinMessage(socket: WebSocket, message: PinMessageMessage, authUser: AuthenticatedUser): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  if (!(await canManageStreamChat(info.roomId, authUser.userId))) {
    logWarn("Rejected pin-message: not a stream host/co-host or room host/moderator", {
      userId: authUser.userId,
      roomId: info.roomId,
    });
    sendError(socket, "Only a stream host/co-host or room host/moderator can pin a message.", "UNAUTHORIZED");
    return;
  }

  await pool.query(
    `INSERT INTO stream_chat_settings (room_id, pinned_message_id) VALUES ($1, $2)
     ON CONFLICT (room_id) DO UPDATE SET pinned_message_id = EXCLUDED.pinned_message_id`,
    [info.roomId, message.messageId],
  );

  await broadcastToRoom(info.roomId, {
    type: "message-pinned",
    messageId: message.messageId,
    pinnedBy: authUser.userId,
  });
}

async function handleUnpinMessage(socket: WebSocket, authUser: AuthenticatedUser): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  if (!(await canManageStreamChat(info.roomId, authUser.userId))) {
    logWarn("Rejected unpin-message: not a stream host/co-host or room host/moderator", {
      userId: authUser.userId,
      roomId: info.roomId,
    });
    sendError(socket, "Only a stream host/co-host or room host/moderator can unpin a message.", "UNAUTHORIZED");
    return;
  }

  await pool.query(
    `INSERT INTO stream_chat_settings (room_id, pinned_message_id) VALUES ($1, NULL)
     ON CONFLICT (room_id) DO UPDATE SET pinned_message_id = NULL`,
    [info.roomId],
  );

  await broadcastToRoom(info.roomId, { type: "message-unpinned", unpinnedBy: authUser.userId });
}

async function handleSetSlowMode(socket: WebSocket, message: SetSlowModeMessage, authUser: AuthenticatedUser): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  if (!(await canManageStreamChat(info.roomId, authUser.userId))) {
    logWarn("Rejected set-slow-mode: not a stream host/co-host or room host/moderator", {
      userId: authUser.userId,
      roomId: info.roomId,
    });
    sendError(socket, "Only a stream host/co-host or room host/moderator can change slow mode.", "UNAUTHORIZED");
    return;
  }

  if (message.seconds > config.chatSlowModeMaxSeconds) {
    sendError(socket, `Slow mode cannot exceed ${config.chatSlowModeMaxSeconds} seconds.`, "VALIDATION_ERROR");
    return;
  }

  await pool.query(
    `INSERT INTO stream_chat_settings (room_id, slow_mode_seconds) VALUES ($1, $2)
     ON CONFLICT (room_id) DO UPDATE SET slow_mode_seconds = EXCLUDED.slow_mode_seconds`,
    [info.roomId, message.seconds],
  );
  await setSlowModeSecondsCache(info.roomId, message.seconds);

  await broadcastToRoom(info.roomId, {
    type: "slow-mode-changed",
    seconds: message.seconds,
    changedBy: authUser.userId,
  });
}

// -----------------------------------------------------------------------------
// "reaction-burst": ephemeral, aggregated. Every instance that receives one
// increments a shared Redis per-emoji counter for the CURRENT time bucket
// (config.reactionAggregationWindowMs-sized), then tries to claim a
// "flush guard" key for that (roomId, bucket) via SET NX — only the
// instance that wins the race actually schedules the flush/broadcast for
// that bucket, so a bucket is flushed EXACTLY ONCE cluster-wide no matter
// how many instances/senders contributed to it. Never persisted to
// Postgres anywhere.
// -----------------------------------------------------------------------------

function reactionBurstBucketKey(roomId: string, bucket: number): string {
  return `reaction-burst:${roomId}:${bucket}`;
}

function reactionBurstFlushGuardKey(roomId: string, bucket: number): string {
  return `reaction-burst-flush:${roomId}:${bucket}`;
}

async function flushReactionBurst(roomId: string, bucketKey: string): Promise<void> {
  try {
    const counts = await redis.hgetall(bucketKey);
    await redis.del(bucketKey);
    if (Object.keys(counts).length === 0) return;

    const numericCounts: Record<string, number> = {};
    for (const [emoji, count] of Object.entries(counts)) {
      numericCounts[emoji] = Number(count);
    }

    await broadcastToRoom(roomId, { type: "reaction-burst-update", counts: numericCounts });
  } catch (err) {
    logError("Failed to flush reaction-burst aggregate", {
      roomId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

async function handleReactionBurst(socket: WebSocket, message: ReactionBurstMessage): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  const windowMs = config.reactionAggregationWindowMs;
  const bucket = Math.floor(Date.now() / windowMs);
  const bucketKey = reactionBurstBucketKey(info.roomId, bucket);

  try {
    await redis.hincrby(bucketKey, message.emoji, 1);
    await redis.expire(bucketKey, Math.ceil(windowMs / 1000) + 5);
  } catch (err) {
    logError("Failed to increment reaction-burst counter", {
      roomId: info.roomId,
      message: err instanceof Error ? err.message : String(err),
    });
    return;
  }

  let acquiredFlushGuard = false;
  try {
    const result = await redis.set(
      reactionBurstFlushGuardKey(info.roomId, bucket),
      INSTANCE_ID,
      "EX",
      Math.ceil(windowMs / 1000) + 2,
      "NX",
    );
    acquiredFlushGuard = result === "OK";
  } catch (err) {
    logError("Failed to acquire reaction-burst flush guard", {
      roomId: info.roomId,
      message: err instanceof Error ? err.message : String(err),
    });
    return;
  }

  if (!acquiredFlushGuard) return; // another instance (or this one, for an earlier reaction) already scheduled this bucket's flush

  const bucketStartMs = bucket * windowMs;
  const delayMs = Math.max(0, bucketStartMs + windowMs - Date.now());
  setTimeout(() => {
    void flushReactionBurst(info.roomId, bucketKey);
  }, delayMs);
}

// -----------------------------------------------------------------------------
// Guest flow: a viewer requests to come on-stage; a host/co-host/moderator
// approves (promoting their Role from "viewer" to "streamer" — reusing the
// existing per-connection Role mechanic, not room_members' role) or
// rejects.
// -----------------------------------------------------------------------------

// Fix round 3 (JRN-B49): a guest request used to be broadcast to every
// viewer with the requester's account id, and the host answered by that id.
// Now each request gets a random requestId kept in Redis for this room.
// Only the hosts/co-hosts/moderators get the request (with the requester's
// public name), the requester gets "guest-request-sent", and approve/reject
// name the requestId. Every host's panel drops the row when any host answers.
const GUEST_REQUEST_TTL_SECONDS = 2 * 60 * 60;

function guestRequestsKey(roomId: string): string {
  return `stream-guest-requests:${roomId}`;
}

async function sendToStreamManagers(roomId: string, payload: unknown): Promise<void> {
  const managers = await listStreamManagerIds(roomId);
  await relayToRoomMembers(roomId, new Map(managers.map((id) => [id, payload])));
}

async function takeGuestRequest(roomId: string, requestId: string): Promise<string | null> {
  const key = guestRequestsKey(roomId);
  const userId = await redis.hget(key, requestId);
  if (!userId) return null;
  const removed = await redis.hdel(key, requestId);
  return removed > 0 ? userId : null;
}

async function handleGuestRequest(socket: WebSocket, authUser: AuthenticatedUser): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  const key = guestRequestsKey(info.roomId);
  const open = await redis.hgetall(key);
  let requestId = Object.entries(open).find(([, uid]) => uid === authUser.userId)?.[0];
  const isNew = !requestId;
  if (!requestId) {
    requestId = randomUUID();
    await redis.hset(key, requestId, authUser.userId);
  }
  await redis.expire(key, GUEST_REQUEST_TTL_SECONDS);

  await relayToRoomMember(info.roomId, authUser.userId, { type: "guest-request-sent", requestId });
  if (!isNew) return;

  const profile = await pool.query<{ username: string | null; display_name: string | null; avatar_url: string | null }>(
    `SELECT username, display_name, avatar_url FROM users WHERE user_id = $1`,
    [authUser.userId],
  );
  const p = profile.rows[0];
  await sendToStreamManagers(info.roomId, {
    type: "guest-request-received",
    requestId,
    username: p?.username ?? null,
    displayName: p?.display_name ?? null,
    avatar: p?.avatar_url ?? null,
  });
}

async function handleGuestApprove(socket: WebSocket, message: GuestApproveMessage, authUser: AuthenticatedUser): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  if (!(await canManageStreamChat(info.roomId, authUser.userId))) {
    logWarn("Rejected guest-approve: not a stream host/co-host or room host/moderator", {
      userId: authUser.userId,
      roomId: info.roomId,
    });
    authorizationFailuresTotal.inc({ action: "guest_approve" });
    sendError(socket, "Only a stream host/co-host or room host/moderator can approve a guest.", "UNAUTHORIZED");
    return;
  }

  const targetId = await takeGuestRequest(info.roomId, message.requestId);
  if (!targetId) {
    sendError(socket, "That request is no longer open.", "NOT_FOUND");
    return;
  }

  logAudit("guest_approved", { roomId: info.roomId, actorUserId: authUser.userId, targetId }, false);

  // Authoritative, cross-instance-safe update — see roomState.ts's
  // updateRoomMemberRole doc comment for why this alone is sufficient for
  // correctness (countRoleInRoom/broadcastViewerCount below read this).
  await updateRoomMemberRole(info.roomId, targetId, "streamer");

  // Best-effort: refresh local ClientInfo immediately, rather than waiting
  // on the documented eventual-consistency path, for every one of the
  // target's devices that happens to be locally connected to THIS
  // instance (Signaling Phase 6: a userId may have several — no early
  // `break`, since stopping at the first match would leave that user's
  // OTHER local devices with a stale role).
  for (const client of wss.clients) {
    const targetInfo = getClientInfo(client);
    if (targetInfo && targetInfo.roomId === info.roomId && targetInfo.userId === targetId) {
      await updateClientRole(client, "streamer");
    }
  }

  await sendToStreamManagers(info.roomId, { type: "guest-approved", requestId: message.requestId });
  await relayToRoomMember(info.roomId, targetId, { type: "guest-approved", requestId: message.requestId, isMe: true });
  broadcastViewerCount(info.roomId);
}

async function handleGuestReject(socket: WebSocket, message: GuestRejectMessage, authUser: AuthenticatedUser): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  if (!(await canManageStreamChat(info.roomId, authUser.userId))) {
    logWarn("Rejected guest-reject: not a stream host/co-host or room host/moderator", {
      userId: authUser.userId,
      roomId: info.roomId,
    });
    sendError(socket, "Only a stream host/co-host or room host/moderator can reject a guest.", "UNAUTHORIZED");
    return;
  }

  const targetId = await takeGuestRequest(info.roomId, message.requestId);
  if (!targetId) {
    sendError(socket, "That request is no longer open.", "NOT_FOUND");
    return;
  }

  await sendToStreamManagers(info.roomId, { type: "guest-rejected", requestId: message.requestId });
  await relayToRoomMember(info.roomId, targetId, { type: "guest-rejected", requestId: message.requestId, isMe: true });
}

/**
 * Signaling Phase 4: explicit reconnect for a viewer/host resuming an
 * existing stream session. `handleJoin` ALREADY correctly resumes an
 * existing session cleanly (checked first, per this phase's instructions)
 * — `canJoinRoom` authorizes an existing `room_members` row unconditionally
 * (a rejoin), `getRoomMemberIds`/`addClientToRoom` are naturally idempotent,
 * and Phase 6d's `disconnectExistingConnection` already replaces a stale
 * prior connection for the same (roomId, userId, deviceId) — so this is a
 * thin, same-behavior wrapper around `handleJoin`, not new logic. It exists
 * so a reconnecting client can express that INTENT distinctly (for
 * logging/a future phase that might want reconnect-specific behavior)
 * rather than overloading plain "join" for both first-time joins and
 * reconnects.
 *
 * Note this doesn't currently forward a `deviceId` (RejoinStreamMessage
 * has none — see messageSchemas.ts) — a rejoining client resolves its
 * device the same way any deviceId-omitting join does (resolveDeviceId's
 * JWT-claim-then-legacy-id fallback). Adding a `deviceId` field here, if a
 * multi-device client needs its self-supplied id to survive a rejoin, is
 * unrelated follow-up scope, not part of this phase.
 *
 * Ad hoc room-join fix: explicitly passes `allowAdHocProvision: false` —
 * this handler's whole premise is "resuming an EXISTING stream session",
 * so a `rooms` row not being there anymore is a genuine error (the stream
 * ended/was deleted), never something to silently auto-create. Passing
 * `false` here matters specifically because the synthetic JoinMessage
 * below omits `role`, which would otherwise default to "normal" (handleJoin's
 * own ad hoc-provisioning default) and incorrectly treat a stream rejoin
 * like a call join.
 */
async function handleRejoinStream(socket: WebSocket, message: RejoinStreamMessage, authUser: AuthenticatedUser): Promise<void> {
  logInfo("Stream rejoin requested", { userId: authUser.userId, roomId: message.roomId });
  reconnectsTotal.inc({ kind: "explicit_rejoin" });
  await handleJoin(socket, { type: "join", roomId: message.roomId }, authUser, { allowAdHocProvision: false });
}

// Signaling Phase 2: explicit client-requested presence change. Doesn't
// require the sender to have joined a room (presence is per-user, not
// per-room) — just a verified connection, which is already guaranteed by
// the time any message reaches handleIncomingMessage.
async function handlePresenceUpdate(socket: WebSocket, message: PresenceUpdateMessage, authUser: AuthenticatedUser): Promise<void> {
  // Defense in depth: the zod schema already restricts `status` to
  // "busy"/"away" on the wire, but this keeps the set of client-settable
  // statuses defined in exactly one place (src/redis/presence.ts) rather
  // than needing to stay in sync with the schema by hand.
  if (!CLIENT_SETTABLE_PRESENCE_STATUSES.has(message.status)) {
    sendError(socket, `Presence status '${message.status}' cannot be set directly by a client.`, "VALIDATION_ERROR");
    return;
  }

  await setPresence(authUser.userId, message.status);
  send(socket, { type: "presence-ack", status: message.status });
}

// -----------------------------------------------------------------------------
// Phase 8 part 3: QR login pairing. Device A's side only — Device B has no
// JWT at any point in this flow, so it never touches this WS path (see
// src/qrPairingRegistry.ts for Device B's REST-only side). Every handler
// below operates directly on authUser.userId, same posture as
// handlePresenceUpdate above — no room membership required (QR pairing has
// nothing to do with a call/stream room). See src/redis/qrPairing.ts's
// module doc comment for the full state machine and the "server never
// mints or transports a Cognito token for Device B" design.
// -----------------------------------------------------------------------------

async function handleQrPairingStart(socket: WebSocket, authUser: AuthenticatedUser, connectionId: string): Promise<void> {
  let pairing;
  try {
    // Fix 1: resolve Device A's OWN canonical username server-side (from
    // its already-verified JWT sub, never a client-supplied field) so it
    // can be stored keyed to the pairingId and later handed to Device B —
    // never embedded in the QR payload itself. See qrPairing.ts's
    // startPairing doc comment.
    const username = await resolveUsernameForSub(authUser.userId);
    if (!username) {
      logError("Failed to resolve username for QR pairing start", { userId: authUser.userId, connectionId });
      sendError(socket, "Failed to start QR pairing. Please try again.", "INTERNAL_ERROR");
      return;
    }
    pairing = await startPairing(authUser.userId, connectionId, socket, username);
  } catch (err) {
    logError("Failed to start QR pairing", {
      userId: authUser.userId,
      connectionId,
      message: err instanceof Error ? err.message : String(err),
    });
    sendError(socket, "Failed to start QR pairing. Please try again.", "INTERNAL_ERROR");
    return;
  }

  qrPairingEventsTotal.inc({ event: "started" });
  logAudit("qr_pairing_started", { actorUserId: authUser.userId, pairingId: pairing.pairingId }, false);

  send(socket, {
    type: "qr-pairing-created",
    pairingId: pairing.pairingId,
    pairingToken: pairing.pairingToken,
    expiresAt: pairing.expiresAt,
  });
}

/** Only valid once Device B has scanned the QR (qrPairing.ts's approvePairing enforces state === "scanned"). */
async function handleQrPairingApprove(socket: WebSocket, message: QrPairingApproveMessage, authUser: AuthenticatedUser): Promise<void> {
  const ok = await approvePairing(message.pairingId, authUser.userId);
  if (!ok) {
    sendError(socket, "This pairing request is no longer valid.", "QR_PAIRING_NOT_FOUND");
    return;
  }
  qrPairingEventsTotal.inc({ event: "approved" });
  logAudit("qr_pairing_approved", { actorUserId: authUser.userId, pairingId: message.pairingId }, false);
  send(socket, { type: "qr-pairing-approve-ack", pairingId: message.pairingId });
}

/** Explicit deny — surfaces a terminal state to Device B's poll immediately rather than making it wait out the pairing's TTL (see qrPairing.ts's module doc comment on why silence is instead left to the TTL). */
async function handleQrPairingReject(socket: WebSocket, message: QrPairingRejectMessage, authUser: AuthenticatedUser): Promise<void> {
  const ok = await rejectPairing(message.pairingId, authUser.userId);
  if (!ok) {
    sendError(socket, "This pairing request is no longer valid.", "QR_PAIRING_NOT_FOUND");
    return;
  }
  qrPairingEventsTotal.inc({ event: "rejected" });
  logAudit("qr_pairing_rejected", { actorUserId: authUser.userId, pairingId: message.pairingId }, false);
  send(socket, { type: "qr-pairing-reject-ack", pairingId: message.pairingId });
}

/** Relays Cognito's StartWebAuthnRegistration response (opaque blob, called by Device A's own client using its own access token — never this server) to Device B via qrPairing.ts's Redis-backed state, for Device B's next status poll to pick up. */
async function handleQrPairingRegistrationOptions(
  socket: WebSocket,
  message: QrPairingRegistrationOptionsMessage,
  authUser: AuthenticatedUser,
): Promise<void> {
  const ok = await submitRegistrationOptions(message.pairingId, authUser.userId, message.creationOptions);
  if (!ok) {
    sendError(socket, "This pairing request is no longer valid.", "QR_PAIRING_NOT_FOUND");
    return;
  }
  qrPairingEventsTotal.inc({ event: "options_submitted" });
}

/** Device A's own CompleteWebAuthnRegistration call (client-side, its own access token) succeeded. */
async function handleQrPairingRegistrationComplete(
  socket: WebSocket,
  message: QrPairingRegistrationCompleteMessage,
  authUser: AuthenticatedUser,
): Promise<void> {
  const ok = await completeRegistration(message.pairingId, authUser.userId);
  if (!ok) {
    sendError(socket, "This pairing request is no longer valid.", "QR_PAIRING_NOT_FOUND");
    return;
  }
  qrPairingEventsTotal.inc({ event: "completed" });
  logAudit("qr_pairing_completed", { actorUserId: authUser.userId, pairingId: message.pairingId }, false);
}

/** Device A's own CompleteWebAuthnRegistration call failed client-side — surfaces a clean terminal state to Device B instead of leaving it to time out. */
async function handleQrPairingRegistrationFailed(
  socket: WebSocket,
  message: QrPairingRegistrationFailedMessage,
  authUser: AuthenticatedUser,
): Promise<void> {
  const ok = await failRegistration(message.pairingId, authUser.userId, message.reason);
  if (!ok) {
    sendError(socket, "This pairing request is no longer valid.", "QR_PAIRING_NOT_FOUND");
    return;
  }
  qrPairingEventsTotal.inc({ event: "failed" });
  logAudit("qr_pairing_failed", { actorUserId: authUser.userId, pairingId: message.pairingId, reason: message.reason }, false);
}

// -----------------------------------------------------------------------------
// Signaling Phase 3b: host/moderator-only room-control actions.
//
// Unlike the relay path above, these are authorized via
// src/services/authorizationService.ts's role checks (room_members.role
// IN ('host','moderator')) rather than just "have you joined this room" —
// each handler rejects with a clear error if the sender isn't authorized,
// per this phase's explicit requirement, rather than silently dropping
// the action.
// -----------------------------------------------------------------------------

async function handleHostMuteParticipant(
  socket: WebSocket,
  message: HostMuteParticipantMessage,
  authUser: AuthenticatedUser,
): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  if (!(await roomAuthorizationService.canMuteParticipant(authUser.userId, info.roomId))) {
    logWarn("Rejected host-mute-participant: not host/moderator", { userId: authUser.userId, roomId: info.roomId });
    authorizationFailuresTotal.inc({ action: "host_mute_participant" });
    sendError(socket, "Only a host or moderator can mute a participant.", "UNAUTHORIZED");
    return;
  }

  logAudit("participant_mute_changed", { roomId: info.roomId, actorUserId: authUser.userId, targetId: message.targetId, muted: message.muted }, false);
  // CALL-B13: remember the host mute so the target can't simply unmute
  // themselves (their "media-state" unmute is refused until a host lifts it).
  if (message.muted) await redis.sadd(hostMutedKey(info.roomId), message.targetId).then(() => redis.expire(hostMutedKey(info.roomId), 24 * 3600));
  else await redis.srem(hostMutedKey(info.roomId), message.targetId);

  await broadcastToRoom(info.roomId, {
    type: "participant-mute-changed",
    targetId: message.targetId,
    muted: message.muted,
    changedBy: authUser.userId,
  });
}

async function handleHostRemoveParticipant(
  socket: WebSocket,
  message: HostRemoveParticipantMessage,
  authUser: AuthenticatedUser,
): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  if (!(await roomAuthorizationService.canRemoveParticipant(authUser.userId, info.roomId))) {
    logWarn("Rejected host-remove-participant: not host/moderator", { userId: authUser.userId, roomId: info.roomId });
    authorizationFailuresTotal.inc({ action: "host_remove_participant" });
    sendError(socket, "Only a host or moderator can remove a participant.", "UNAUTHORIZED");
    return;
  }

  logAudit("participant_removed", { roomId: info.roomId, actorUserId: authUser.userId, targetId: message.targetId }, false);

  await roomAuthorizationService.removeRoomMember(info.roomId, message.targetId);
  // CALL-B13: a removed person can't rejoin on their old invite, and their
  // SFU (LiveKit) connection is closed now, not whenever it drops by itself.
  await pool.query(
    `UPDATE call_invites SET status = 'revoked' WHERE room_id = $1 AND invitee_id = $2 AND status = ANY($3::text[])`,
    [info.roomId, message.targetId, ["pending", "accepted"]],
  ).catch(() => undefined);
  await kickFromSfuRoom(info.roomId, message.targetId);
  // Medium round 7 (WLD-B33): a removed person can't walk straight back into a World voice room.
  await markRemovedFromRoom(info.roomId, message.targetId).catch(() => undefined);

  // Reuses the SAME force-disconnect mechanism Phase 6d built for the
  // duplicate-connection-on-join fix (src/ws/duplicateJoinGuard.ts) — their
  // room_members row is already gone regardless of connection timing.
  // Signaling Phase 6: uses the USER-scoped variant, not the device-scoped
  // one handleJoin uses — a host removing a participant means removing
  // that USER from the room entirely, i.e. every device they have
  // connected, not just one.
  await disconnectAllConnectionsForUser(info.roomId, message.targetId);

  await broadcastToRoom(info.roomId, {
    type: "participant-removed",
    targetId: message.targetId,
    removedBy: authUser.userId,
  });
  broadcastViewerCount(info.roomId);
}

async function handleHostSetRoomLock(socket: WebSocket, authUser: AuthenticatedUser, locked: boolean): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  if (!(await roomAuthorizationService.canLockRoom(authUser.userId, info.roomId))) {
    logWarn(`Rejected host-${locked ? "lock" : "unlock"}-room: not host/moderator`, {
      userId: authUser.userId,
      roomId: info.roomId,
    });
    authorizationFailuresTotal.inc({ action: "host_set_room_lock" });
    sendError(socket, `Only a host or moderator can ${locked ? "lock" : "unlock"} this room.`, "UNAUTHORIZED");
    return;
  }

  logAudit("room_lock_changed", { roomId: info.roomId, actorUserId: authUser.userId, locked }, false);

  // Phase 16 (worlds voice rooms, step 6): this message TYPE and its
  // authorization (canLockRoom -> isHostOrModerator, decision #1-aware) are
  // reused completely unmodified against a world-voice roomId — only WHERE
  // the lock state is written branches, since a world-voice room's lock
  // must reset per session (voiceRoomState.ts's Redis flag, cleared at
  // teardown), unlike an ordinary room's `rooms.locked`, which persists
  // indefinitely. See canJoinWorldVoiceRoom (authorizationService.ts) for
  // the join-time consumer of this same Redis flag.
  if (parseWorldVoiceRoomId(info.roomId) !== null) {
    await setVoiceRoomLocked(info.roomId, locked);
  } else {
    await roomAuthorizationService.setRoomLocked(info.roomId, locked);
  }

  await broadcastToRoom(info.roomId, {
    type: "room-lock-changed",
    locked,
    changedBy: authUser.userId,
  });
}

// -----------------------------------------------------------------------------
// Signaling Phase 11: raise-hand (calls) and live stream polls.
//
// Both are room-scoped actions/broadcasts over this SAME WS connection —
// there is no topology-specific handling anywhere below, so both work
// identically whether the room is mesh- or SFU-routed (Phase 10 only
// changes the MEDIA path; this signaling connection and its room state are
// unaffected either way).
// -----------------------------------------------------------------------------

/**
 * No excludeUserId: the raiser needs their own hand-raised state reflected
 * back too (there's no separate direct ack the way "join" has "joined"),
 * matching this file's existing "reaction"/"participant-mute-changed"
 * broadcasts rather than "user-joined"'s exclude-the-actor pattern — see
 * this phase's CLAUDE.md notes for the excludeUserId decision spelled out
 * per message type.
 *
 * Phase 16 (worlds voice rooms, step 4): the wire message/broadcast are
 * reused COMPLETELY UNMODIFIED (still works exactly as before for calls,
 * which never persist raise-hand state anywhere) — the only addition is a
 * side-effect that persists the raised/lowered state into
 * voiceRoomState.ts's Redis SET, but ONLY for a world-voice roomId
 * (parseWorldVoiceRoomId returns non-null); a call room's raise-hand never
 * touches Redis voice-room state at all. This is what gives
 * voice-room-approve-speaker/-demote-speaker (server.ts, below) a real
 * "who currently has their hand raised" list to work from, and what lets a
 * host's raised-hands queue survive being read by a late-arriving host.
 */
async function handleRaiseHand(socket: WebSocket, message: RaiseHandMessage, authUser: AuthenticatedUser): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  if (parseWorldVoiceRoomId(info.roomId) !== null) {
    if (message.raised) {
      await raiseHand(info.roomId, authUser.userId);
    } else {
      await lowerHand(info.roomId, authUser.userId);
    }
  }

  await broadcastToRoom(info.roomId, {
    type: "raise-hand-update",
    userId: authUser.userId,
    raised: message.raised,
    timestamp: new Date().toISOString(),
  });
}

/** CALL-B09: tell everyone else in the call that this person's mic or camera changed. */
async function handleMediaState(socket: WebSocket, message: MediaStateMessage, authUser: AuthenticatedUser): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }
  // CALL-B13: someone a host muted can't announce themselves as unmuted.
  let muted = message.muted;
  if (!muted && (await redis.sismember(hostMutedKey(info.roomId), authUser.userId).catch(() => 0))) {
    muted = true;
    send(socket, { type: "participant-mute-changed", targetId: authUser.userId, muted: true, changedBy: null });
  }
  await broadcastToRoom(info.roomId, {
    type: "media-state-update",
    userId: authUser.userId,
    muted,
    cameraOff: message.cameraOff,
    timestamp: new Date().toISOString(),
  });
}

/** Real "typing…" indicator: tell everyone else in this chat room (not this same connection). */
async function handleTyping(socket: WebSocket, message: TypingMessage, authUser: AuthenticatedUser): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }
  // SET-B20: the typing setting is enforced here. If the sender has it off,
  // nothing is sent. Otherwise only members who also show typing, and who
  // haven't blocked (or been blocked by) the sender, get the indicator.
  const memberIds = (await getRoomMemberIds(info.roomId)).filter((id) => id !== authUser.userId);
  // Improvements round 4 (CON-I19): in a 1:1 chat, the other person also
  // sees "typing…" on their chat list when they aren't in the chat itself.
  const pairPeer = info.roomId.startsWith("chat_") ? pairRoomPeer(info.roomId, authUser.userId) : null;
  const inboxPeer = pairPeer && !memberIds.includes(pairPeer) ? pairPeer : null;
  const everyone = inboxPeer ? [...memberIds, inboxPeer] : memberIds;
  const allowed = await typingAllowedFor([authUser.userId, ...everyone]);
  if (allowed.get(authUser.userId) === false) return;
  if (everyone.length === 0) return;
  const blocked = new Set(
    (await pool.query<{ other: string }>(
      `SELECT CASE WHEN blocker_id = $1 THEN blocked_id ELSE blocker_id END AS other
         FROM blocked_users WHERE (blocker_id = $1 AND blocked_id = ANY($2)) OR (blocked_id = $1 AND blocker_id = ANY($2))`,
      [authUser.userId, everyone],
    )).rows.map((r) => r.other),
  );
  const payload = { type: "typing-update", userId: authUser.userId, isTyping: message.isTyping, timestamp: new Date().toISOString() };
  const byUser = new Map<string, unknown>();
  for (const id of memberIds) {
    if (allowed.get(id) === false || blocked.has(id)) continue;
    byUser.set(id, payload);
  }
  await relayToRoomMembers(info.roomId, byUser);
  if (inboxPeer && allowed.get(inboxPeer) !== false && !blocked.has(inboxPeer)) {
    await pushToUser(inboxPeer, { ...payload, type: "inbox-typing", roomId: info.roomId });
  }
}

// -----------------------------------------------------------------------------
// Phase 16: worlds voice rooms — approve/demote speaker, transfer host.
//
// All three are gated by canTransferVoiceRoomHost (authorizationService.ts)
// — "caller is this room's current host OR a world owner/admin for this
// world" (decision #1) — and, like the Phase 3b host-actions above, are
// rejected outright with a clear error for a caller who isn't authorized,
// rather than silently dropped. Also rejected (VALIDATION_ERROR, not
// UNAUTHORIZED — this is a wrong-room-type mistake, not an authorization
// one) if sent against a roomId that isn't actually a world-voice room, so
// a client bug can't accidentally target an ordinary call room with these.
// -----------------------------------------------------------------------------

async function handleVoiceRoomApproveSpeaker(
  socket: WebSocket,
  message: VoiceRoomApproveSpeakerMessage,
  authUser: AuthenticatedUser,
): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }
  if (parseWorldVoiceRoomId(info.roomId) === null) {
    sendError(socket, "voice-room-approve-speaker is only valid in a world voice room.", "VALIDATION_ERROR");
    return;
  }
  if (!(await roomAuthorizationService.canTransferVoiceRoomHost(authUser.userId, info.roomId))) {
    logWarn("Rejected voice-room-approve-speaker: not host or world manager", { userId: authUser.userId, roomId: info.roomId });
    authorizationFailuresTotal.inc({ action: "voice_room_approve_speaker" });
    sendError(socket, "Only this room's host or a world owner/admin can approve a speaker.", "UNAUTHORIZED");
    return;
  }

  await addVoiceRoomSpeaker(info.roomId, message.targetId);
  logAudit("voice_room_speaker_approved", { roomId: info.roomId, actorUserId: authUser.userId, targetId: message.targetId }, false);

  await broadcastToRoom(info.roomId, {
    type: "voice-room-speaker-approved",
    targetId: message.targetId,
    approvedBy: authUser.userId,
  });
}

async function handleVoiceRoomDemoteSpeaker(
  socket: WebSocket,
  message: VoiceRoomDemoteSpeakerMessage,
  authUser: AuthenticatedUser,
): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }
  if (parseWorldVoiceRoomId(info.roomId) === null) {
    sendError(socket, "voice-room-demote-speaker is only valid in a world voice room.", "VALIDATION_ERROR");
    return;
  }
  if (!(await roomAuthorizationService.canTransferVoiceRoomHost(authUser.userId, info.roomId))) {
    logWarn("Rejected voice-room-demote-speaker: not host or world manager", { userId: authUser.userId, roomId: info.roomId });
    authorizationFailuresTotal.inc({ action: "voice_room_demote_speaker" });
    sendError(socket, "Only this room's host or a world owner/admin can demote a speaker.", "UNAUTHORIZED");
    return;
  }

  await removeVoiceRoomSpeaker(info.roomId, message.targetId);
  logAudit("voice_room_speaker_demoted", { roomId: info.roomId, actorUserId: authUser.userId, targetId: message.targetId }, false);

  await broadcastToRoom(info.roomId, {
    type: "voice-room-speaker-demoted",
    targetId: message.targetId,
    demotedBy: authUser.userId,
  });
}

async function handleVoiceRoomTransferHost(
  socket: WebSocket,
  message: VoiceRoomTransferHostMessage,
  authUser: AuthenticatedUser,
): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }
  if (parseWorldVoiceRoomId(info.roomId) === null) {
    sendError(socket, "voice-room-transfer-host is only valid in a world voice room.", "VALIDATION_ERROR");
    return;
  }
  if (!(await roomAuthorizationService.canTransferVoiceRoomHost(authUser.userId, info.roomId))) {
    logWarn("Rejected voice-room-transfer-host: not host or world manager", { userId: authUser.userId, roomId: info.roomId });
    authorizationFailuresTotal.inc({ action: "voice_room_transfer_host" });
    sendError(socket, "Only this room's host or a world owner/admin can transfer host.", "UNAUTHORIZED");
    return;
  }

  const outcome = await roomAuthorizationService.transferRoomHost(info.roomId, authUser.userId, message.targetId);
  switch (outcome) {
    case "no_current_host":
      sendError(socket, "This room has no current host to transfer from.", "VALIDATION_ERROR");
      return;
    case "target_not_member":
      sendError(socket, "Cannot transfer host to someone who isn't currently in this room.", "VALIDATION_ERROR");
      return;
    case "transferred":
      await broadcastToRoom(info.roomId, {
        type: "voice-room-host-transferred",
        targetId: message.targetId,
        transferredBy: authUser.userId,
      });
      return;
  }
}

// -----------------------------------------------------------------------------
// Live stream polls: ephemeral, Redis-backed room state (no Postgres
// migration — same "ephemeral room sub-state lives in Redis, not
// Postgres" precedent as viewer counts/presence/slow-mode's cache, not the
// durable rooms/stream_chat_settings tables). At most ONE active poll per
// room at a time, same singular-per-room shape as stream_chat_settings'
// pinned_message_id/slow_mode_seconds above.
//
// Vote tallies are tracked as a Redis SET per (room, poll, option).
//
// Fix (confirmed live race, previously documented above as an accepted
// self-healing narrow race — that assessment was WRONG, not just
// pessimistic): SADD/SREM/SMEMBERS are each atomic individually, but the
// OLD `!multiSelect` vote-switch path ran them as two separate round
// trips (SREM-all-other-options, then SADD-the-new-one) with no atomicity
// across the pair. Confirmed live (not assumed) that this does NOT
// self-heal: a single user rapidly switching their vote between two
// options in a single-select poll fires two overlapping castVote calls
// whose SREM/SADD operations can interleave (call1's SREM(B) / call2's
// SREM(A) / call1's SADD(A) / call2's SADD(B)), leaving that user counted
// in BOTH options — and nothing about a LATER vote fixes this, since each
// subsequent vote is just another instance of the same two-step,
// non-atomic sequence, equally capable of interleaving with whatever's
// still in flight. See `CAST_VOTE_SCRIPT` below: castVote now performs the
// whole remove-from-every-other-option + add-to-the-chosen-option sequence
// as ONE Lua script (EVAL), which Redis always executes atomically —
// no interleaving is possible between two overlapping castVote calls for
// the same user, regardless of arrival order.
//
// Cluster-mode note: `CAST_VOTE_SCRIPT` is a multi-key EVAL (one KEY per
// poll option, up to MAX_POLL_OPTIONS), which requires every key to hash
// to the same Redis Cluster slot (see redis/client.ts's Cluster-mode
// readiness comment — not used by any current deployment, but a real,
// supported mode). `pollVotesKey` below wraps `roomId:pollId` in a `{...}`
// hash tag so every option's vote-set key for the same poll always lands
// on the same slot regardless of optionId — a no-op in the single-node
// mode every current deployment actually runs, and what makes the script
// cluster-safe if that mode is ever turned on.
// -----------------------------------------------------------------------------

interface PollMeta {
  pollId: string;
  question: string;
  options: PollOptionInput[];
  multiSelect: boolean;
  endsAt: string | undefined;
  startedBy: string;
  startedAt: string;
}

/** People a host muted in this room (CALL-B13). */
function hostMutedKey(roomId: string): string {
  return `room:${roomId}:host-muted`;
}

function pollMetaKey(roomId: string): string {
  return `poll:${roomId}:meta`;
}

function pollVotesKey(roomId: string, pollId: string, optionId: string): string {
  return `poll:{${roomId}:${pollId}}:votes:${optionId}`;
}

/**
 * Fix (poll-vote race): performs a single-select vote switch's
 * "SREM from every OTHER option, then SADD the chosen one, then refresh its
 * TTL" as one atomic unit — see the module doc comment above for why the
 * old two-round-trip version could double-count a user under rapid
 * vote-switching. `KEYS[1..#KEYS-1]` are every OTHER option's vote-set key
 * (SREM'd unconditionally — a no-op if the user wasn't a member); the
 * FINAL key, `KEYS[#KEYS]`, is the chosen option (SADD'd, then EXPIRE'd).
 * Matches tokenBucket.ts's existing convention for this codebase: a raw
 * `redis.eval(SCRIPT, numKeys, ...keys, ...args)` call rather than
 * `defineCommand`.
 */
const CAST_VOTE_SCRIPT = `
local chosenKey = KEYS[#KEYS]
local userId = ARGV[1]
local ttl = tonumber(ARGV[2])

for i = 1, #KEYS - 1 do
  redis.call("SREM", KEYS[i], userId)
end

redis.call("SADD", chosenKey, userId)
redis.call("EXPIRE", chosenKey, ttl)

return 1
`;

/** Default TTL for a poll with no `endsAt` (1h) and a hard ceiling (24h) for one that does — matches ROOM_TTL_SECONDS's "self-cleans if abandoned" philosophy rather than letting an unattended poll block new ones forever. A 5-minute grace period beyond a client-supplied `endsAt` gives a host a window to send "poll-end" right at the deadline without racing the TTL. */
const DEFAULT_POLL_TTL_SECONDS = 60 * 60;
const MAX_POLL_TTL_SECONDS = 24 * 60 * 60;
const POLL_END_GRACE_SECONDS = 5 * 60;

function computePollTtlSeconds(endsAt: string | undefined): number {
  if (!endsAt) return DEFAULT_POLL_TTL_SECONDS;
  const endsAtMs = Date.parse(endsAt);
  if (Number.isNaN(endsAtMs)) return DEFAULT_POLL_TTL_SECONDS;
  const secondsUntilEnd = Math.ceil((endsAtMs - Date.now()) / 1000) + POLL_END_GRACE_SECONDS;
  return Math.min(Math.max(secondsUntilEnd, 60), MAX_POLL_TTL_SECONDS);
}

async function getActivePoll(roomId: string): Promise<PollMeta | null> {
  const raw = await redis.hgetall(pollMetaKey(roomId));
  if (!raw || Object.keys(raw).length === 0) return null;
  try {
    return {
      pollId: raw.pollId,
      question: raw.question,
      options: JSON.parse(raw.optionsCatalog) as PollOptionInput[],
      multiSelect: raw.multiSelect === "1",
      endsAt: raw.endsAt ? raw.endsAt : undefined,
      startedBy: raw.startedBy,
      startedAt: raw.startedAt,
    };
  } catch (err) {
    logError("Failed to parse active poll state from Redis; treating as no active poll", {
      roomId,
      message: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

async function startPoll(
  roomId: string,
  userId: string,
  question: string,
  options: PollOptionInput[],
  multiSelect: boolean | undefined,
  endsAt: string | undefined,
): Promise<PollMeta> {
  const pollId = randomUUID();
  const startedAt = new Date().toISOString();
  const ttl = computePollTtlSeconds(endsAt);

  await redis
    .pipeline()
    .hset(pollMetaKey(roomId), {
      pollId,
      question,
      optionsCatalog: JSON.stringify(options),
      multiSelect: multiSelect ? "1" : "0",
      endsAt: endsAt ?? "",
      startedBy: userId,
      startedAt,
    })
    .expire(pollMetaKey(roomId), ttl)
    .exec();

  return { pollId, question, options, multiSelect: !!multiSelect, endsAt, startedBy: userId, startedAt };
}

async function getPollOptionsWithVotes(
  roomId: string,
  poll: PollMeta,
): Promise<Array<{ id: string; text: string; votes: string[] }>> {
  return Promise.all(
    poll.options.map(async (option) => ({
      id: option.id,
      text: option.text,
      votes: await redis.smembers(pollVotesKey(roomId, poll.pollId, option.id)),
    })),
  );
}

async function castVote(roomId: string, poll: PollMeta, userId: string, optionId: string): Promise<void> {
  const ttl = computePollTtlSeconds(poll.endsAt);
  const chosenKey = pollVotesKey(roomId, poll.pollId, optionId);

  if (!poll.multiSelect) {
    // Fix (poll-vote race): the remove-from-every-other-option +
    // add-to-chosen-option + refresh-TTL sequence now runs as ONE atomic
    // Lua script — see CAST_VOTE_SCRIPT's doc comment and this section's
    // module doc comment for why the old two-step version could
    // double-count a rapidly vote-switching user.
    const otherKeys = poll.options.filter((o) => o.id !== optionId).map((o) => pollVotesKey(roomId, poll.pollId, o.id));
    const keys = [...otherKeys, chosenKey];
    await redis.eval(CAST_VOTE_SCRIPT, keys.length, ...keys, userId, ttl);
    return;
  }

  // multiSelect: no cross-option removal happens at all (a user may be a
  // member of several options' sets simultaneously, by design), so there's
  // no multi-key sequence to make atomic — SADD+EXPIRE on the one chosen
  // key is already all this needs, unchanged from before.
  await redis.pipeline().sadd(chosenKey, userId).expire(chosenKey, ttl).exec();
}

async function endPollState(roomId: string, poll: PollMeta): Promise<void> {
  const keys = [pollMetaKey(roomId), ...poll.options.map((o) => pollVotesKey(roomId, poll.pollId, o.id))];
  await redis.del(...keys);
}

/**
 * CALL-B13: in a live STREAM, only hosts/moderators may start or end polls
 * (viewers shouldn't be able to take over the poll). Calls keep the
 * any-member rule described below.
 */
async function isStreamRoom(roomId: string): Promise<boolean> {
  const r = await pool.query<{ room_type: string }>("SELECT room_type FROM rooms WHERE room_id = $1", [roomId]).catch(() => ({ rows: [] as { room_type: string }[] }));
  return (STREAM_ROOM_TYPES as readonly string[]).includes(r.rows[0]?.room_type ?? "");
}
async function mayRunPoll(roomId: string, userId: string): Promise<boolean> {
  if (!(await isStreamRoom(roomId))) return true;
  return canManageStreamChat(roomId, userId);
}

/**
 * No host/moderator check — a poll is a chat-content action, not a
 * "who's in charge" one, same authorization posture as task-create/
 * task-toggle/task-delete: any already-joined room member (proven by
 * `getClientInfo` returning non-null, which only happens after this
 * connection's own `join` was itself authorized) may start a poll.
 * Deliberately NOT canManageStreamChat — see this repo's CLAUDE.md
 * "Fix: poll-authorization gap" section for why that check was wrong
 * here (it only let the one participant who happened to win an ad hoc
 * room's host-assignment race actually start/end polls, silently
 * rejecting every other real participant in a normal 1:1/group call).
 * No excludeUserId: the starter who started the poll needs to see it
 * rendered too — no separate direct ack exists, matching
 * "message-pinned"/"stream-chat-message"'s pattern rather than "join"'s.
 */
async function handlePollStart(socket: WebSocket, message: PollStartMessage, authUser: AuthenticatedUser): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }
  if (!(await mayRunPoll(info.roomId, authUser.userId))) {
    sendError(socket, "Only the stream's hosts can start or end polls.", "UNAUTHORIZED");
    return;
  }

  const existing = await getActivePoll(info.roomId);
  if (existing) {
    sendError(socket, "A poll is already active in this room. End it before starting a new one.", "POLL_ALREADY_ACTIVE");
    return;
  }

  const poll = await startPoll(info.roomId, authUser.userId, message.question, message.options, message.multiSelect, message.endsAt);

  await broadcastToRoom(info.roomId, {
    type: "poll-started",
    pollId: poll.pollId,
    question: poll.question,
    // main-app's existing PollMessage option shape is {id, text, votes} —
    // a freshly-started poll always has zero votes on every option (see
    // pollOptionInputSchema's doc comment on why the client can't seed
    // these).
    options: poll.options.map((o) => ({ id: o.id, text: o.text, votes: [] as string[] })),
    multiSelect: poll.multiSelect,
    endsAt: poll.endsAt,
    startedBy: poll.startedBy,
    startedAt: poll.startedAt,
  });
}

/** No host/moderator check: any room member may vote, same authorization posture as "reaction". No excludeUserId: the voter needs their own updated tally reflected, same reasoning as "reaction-burst-update". */
async function handlePollVote(socket: WebSocket, message: PollVoteMessage, authUser: AuthenticatedUser): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  const poll = await getActivePoll(info.roomId);
  if (!poll || poll.pollId !== message.pollId) {
    sendError(socket, "This poll is no longer active.", "POLL_NOT_FOUND");
    return;
  }

  if (!poll.options.some((o) => o.id === message.optionId)) {
    sendError(socket, "Unknown poll option.", "VALIDATION_ERROR");
    return;
  }

  await castVote(info.roomId, poll, authUser.userId, message.optionId);
  const optionsWithVotes = await getPollOptionsWithVotes(info.roomId, poll);

  await broadcastToRoom(info.roomId, {
    type: "poll-vote-update",
    pollId: poll.pollId,
    options: optionsWithVotes,
    votedBy: authUser.userId,
  });
}

/**
 * No host/moderator check, same reasoning and same precedent
 * (task-create/task-toggle/task-delete) as poll-start above — any
 * already-joined room member may end a poll. No excludeUserId: the
 * ender needs the final-tally confirmation broadcast too, same
 * reasoning as "message-unpinned"/"slow-mode-changed".
 */
async function handlePollEnd(socket: WebSocket, message: PollEndMessage, authUser: AuthenticatedUser): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }
  if (!(await mayRunPoll(info.roomId, authUser.userId))) {
    sendError(socket, "Only the stream's hosts can start or end polls.", "UNAUTHORIZED");
    return;
  }

  const poll = await getActivePoll(info.roomId);
  if (!poll || poll.pollId !== message.pollId) {
    sendError(socket, "This poll is no longer active.", "POLL_NOT_FOUND");
    return;
  }

  const optionsWithVotes = await getPollOptionsWithVotes(info.roomId, poll);
  await endPollState(info.roomId, poll);

  await broadcastToRoom(info.roomId, {
    type: "poll-ended",
    pollId: poll.pollId,
    options: optionsWithVotes,
    endedBy: authUser.userId,
  });
}

// -----------------------------------------------------------------------------
// Signaling Phase 12 (main-app Universal Collaboration Room): a lightweight
// shared task/checklist per room. Redis-backed and session-scoped, same
// storage philosophy as the poll state directly above (a single Redis hash
// per room, TTL-refreshed on every mutation, self-cleans if the room goes
// abandoned) rather than a Postgres table — this is deliberately NOT meant
// to survive beyond the call/room session, matching how ad hoc collab-room
// state (polls, reactions) already works. If main-app ever needs a task
// list that outlives the call, that's a real, bigger product decision
// (a Postgres table + REST layer, like stream_hosts) — not something to
// silently upgrade to here.
//
// Unlike polls, there's no "one active X per room" constraint — a room can
// have any number of tasks — so storage is a Redis HASH of
// taskId -> JSON-encoded task, not a single meta key.
// -----------------------------------------------------------------------------

interface TaskRecord {
  id: string;
  text: string;
  completed: boolean;
  assigneeId: string | undefined;
  createdBy: string;
  createdAt: string;
}

function taskListKey(roomId: string): string {
  return `task:${roomId}:list`;
}

// Generous ceiling relative to the poll TTLs above — a checklist is
// meant to live for the whole length of a call/collab session, which can
// reasonably run longer than a single poll's default 1h window. Refreshed
// (not just set once) on every create/toggle/delete so an actively-used
// checklist never expires mid-session.
const TASK_LIST_TTL_SECONDS = 24 * 60 * 60;

async function getTaskList(roomId: string): Promise<TaskRecord[]> {
  const raw = await redis.hgetall(taskListKey(roomId));
  if (!raw) return [];
  const tasks: TaskRecord[] = [];
  for (const value of Object.values(raw)) {
    try {
      tasks.push(JSON.parse(value) as TaskRecord);
    } catch (err) {
      logError("Failed to parse a task record from Redis; skipping it", {
        roomId,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return tasks.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

async function getTask(roomId: string, taskId: string): Promise<TaskRecord | null> {
  const raw = await redis.hget(taskListKey(roomId), taskId);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as TaskRecord;
  } catch (err) {
    logError("Failed to parse a task record from Redis", { roomId, taskId, message: err instanceof Error ? err.message : String(err) });
    return null;
  }
}

async function saveTask(roomId: string, task: TaskRecord): Promise<void> {
  await redis
    .pipeline()
    .hset(taskListKey(roomId), task.id, JSON.stringify(task))
    .expire(taskListKey(roomId), TASK_LIST_TTL_SECONDS)
    .exec();
}

async function deleteTaskState(roomId: string, taskId: string): Promise<void> {
  await redis.hdel(taskListKey(roomId), taskId);
}

/** No host/moderator check — see this file's Phase 12 doc comment above; any joined room member may create a task. */
async function handleTaskCreate(socket: WebSocket, message: TaskCreateMessage, authUser: AuthenticatedUser): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  const task: TaskRecord = {
    id: randomUUID(),
    text: message.text,
    completed: false,
    assigneeId: message.assigneeId,
    createdBy: authUser.userId,
    createdAt: new Date().toISOString(),
  };
  await saveTask(info.roomId, task);

  await broadcastToRoom(info.roomId, { type: "task-created", task });
}

/** No host/moderator check — any joined room member may toggle any task, same authorization posture as poll-vote. */
async function handleTaskToggle(socket: WebSocket, message: TaskToggleMessage): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  const existing = await getTask(info.roomId, message.taskId);
  if (!existing) {
    sendError(socket, "This task no longer exists.", "TASK_NOT_FOUND");
    return;
  }

  const updated: TaskRecord = { ...existing, completed: message.completed };
  await saveTask(info.roomId, updated);

  await broadcastToRoom(info.roomId, { type: "task-updated", task: updated });
}

/** No host/moderator check — see this file's Phase 12 doc comment above. */
async function handleTaskDelete(socket: WebSocket, message: TaskDeleteMessage): Promise<void> {
  const info = getClientInfo(socket);
  if (!info) {
    sendError(socket, "You must join a room before sending this message type.", "UNAUTHORIZED");
    return;
  }

  const existing = await getTask(info.roomId, message.taskId);
  if (!existing) {
    sendError(socket, "This task no longer exists.", "TASK_NOT_FOUND");
    return;
  }

  await deleteTaskState(info.roomId, message.taskId);
  await broadcastToRoom(info.roomId, { type: "task-deleted", taskId: message.taskId });
}

// Signaling Phase 3a: ice-restart/renegotiate-offer/renegotiate-answer/
// call-busy/call-timeout/call-cancel flow through the EXACT SAME
// handleRelay path as the original five types — no new relay mechanics,
// just additional message shapes recognized here.
const RELAY_TYPES = new Set([
  "offer",
  "answer",
  "ice-candidate",
  "call-decline",
  "hangup",
  "ice-restart",
  "renegotiate-offer",
  "renegotiate-answer",
  "call-busy",
  "call-timeout",
  "call-cancel",
]);

// -----------------------------------------------------------------------------
// Abuse protection: disconnect clients that keep hitting rate limits
// instead of just silently rejecting them forever.
// -----------------------------------------------------------------------------

function registerRateLimitViolation(socket: WebSocket, userId: string, connectionId: string): void {
  const meta = connectionMeta.get(socket);
  if (!meta) return;
  meta.rateLimitViolations += 1;

  if (meta.rateLimitViolations >= config.wsMaxRateLimitViolations) {
    logWarn("Disconnecting client for repeated rate limit violations", {
      connectionId,
      userId,
      violations: meta.rateLimitViolations,
    });
    socket.close(1008, "Rate limit abuse");
  }
}

/**
 * Validates, authorizes (where applicable), rate-limits, and dispatches a
 * single parsed WS message. Every branch that can fail responds with a
 * structured `{ type: "error", code, message }` frame instead of throwing —
 * see handleSocketMessage below for the outer try/catch that's the actual
 * "never crash on a malformed/unexpected message" backstop.
 */
async function handleIncomingMessage(
  socket: WebSocket,
  raw: unknown,
  authUser: AuthenticatedUser,
  connectionId: string,
): Promise<void> {
  const validation = validateMessage(raw);
  if (!validation.ok) {
    sendError(socket, validation.error, "VALIDATION_ERROR");
    return;
  }

  const message = validation.data;
  const type = message.type as KnownMessageType;

  // Phase 6c: wsRateLimiter.allow is now Redis-backed (shared across
  // instances), hence the await.
  const fanoutId = typeof (message as { fanoutId?: unknown }).fanoutId === "string" && (message as { targetDeviceId?: unknown }).targetDeviceId
    ? (message as { fanoutId: string }).fanoutId
    : undefined;
  if (!(await wsRateLimiter.allow(authUser.userId, type, fanoutId))) {
    logWarn("WS rate limit exceeded", { connectionId, userId: authUser.userId, type });
    sendError(socket, `Rate limit exceeded for message type "${type}".`, "RATE_LIMITED");
    rateLimitViolationsTotal.inc({ surface: "ws", rule: type });
    registerRateLimitViolation(socket, authUser.userId, connectionId);
    return;
  }

  wsMessagesTotal.inc({ type, direction: "inbound" });

  if (PAIR_BLOCK_LOUD_TYPES.has(type) || PAIR_BLOCK_SILENT_TYPES.has(type)) {
    const pairInfo = getClientInfo(socket);
    if (pairInfo && (await isPairRoomBlocked(pairInfo.roomId, pairInfo.userId))) {
      if (PAIR_BLOCK_LOUD_TYPES.has(type)) sendError(socket, "You cannot message this user.", "USER_BLOCKED");
      return;
    }
  }

  if (LEGACY_GROUP_CONTENT_TYPES.has(type)) {
    const roomInfo = getClientInfo(socket);
    if (roomInfo && isRealGroupRoom(roomInfo.roomId)) {
      sendError(socket, "Group messages must be end-to-end encrypted — please refresh the app.", "GROUP_E2E_REQUIRED");
      return;
    }
  }

  switch (type) {
    case "join":
      // Phase 6b: handleJoin is now async (awaits a Postgres authorization
      // check) — see roomAuthorizationService above.
      await handleJoin(socket, message as JoinMessage, authUser);
      return;
    case "leave":
      // Phase 6c: handleLeave is now async (awaits Redis room-state cleanup).
      await handleLeave(socket);
      return;
    case "live-chat-message":
      // Phase 6c: awaits Redis pub/sub delivery (broadcastToRoom).
      await handleLiveChatMessage(socket, message as LiveChatMessage);
      return;
    case "group-envelopes":
      await handleGroupEnvelopes(socket, message as GroupEnvelopesMessage);
      return;
    case "history-sync":
      await handleHistorySync(socket, message as HistorySyncMessage);
      return;
    case "message-recall":
      await handleMessageRecall(socket, message as MessageRecallMessage);
      return;
    case "message-edit":
      await handleMessageEdit(socket, message as MessageEditMessage);
      return;
    case "view-once-opened":
      await handleViewOnceOpened(socket, message as ViewOnceOpenedMessage);
      return;
    case "live-chat-attachment":
      await handleLiveChatAttachment(socket, message as LiveChatAttachmentMessage);
      return;
    case "content-share":
      await handleContentShare(socket, message as ContentShareMessage);
      return;
    case "message-read":
      await handleMessageRead(socket, message as MessageReadMessage);
      return;
    case "reaction":
      // Phase 6c: awaits Redis pub/sub delivery (broadcastToRoom).
      await handleReaction(socket, message as ReactionMessage);
      return;
    case "message-reaction-added":
      await handleMessageReactionAdded(socket, message as MessageReactionAddedMessage);
      return;
    case "message-reaction-removed":
      await handleMessageReactionRemoved(socket, message as MessageReactionRemovedMessage);
      return;
    case "heartbeat":
      // Signaling Phase 2: an app-level heartbeat is also a liveness
      // signal for presence and the distributed connection registry — both
      // are keyed off the same heartbeat cadence as the WS ping/pong
      // mechanism (see the "pong" handler below), so either signal alone
      // is enough to keep a connection's presence/registry entries alive.
      void refreshPresence(authUser.userId).catch((err: unknown) => {
        logError("Failed to refresh presence on heartbeat", {
          connectionId,
          userId: authUser.userId,
          message: err instanceof Error ? err.message : String(err),
        });
      });
      void touchConnectionHeartbeat(connectionId).catch((err: unknown) => {
        logError("Failed to touch connection registry on heartbeat", {
          connectionId,
          userId: authUser.userId,
          message: err instanceof Error ? err.message : String(err),
        });
      });
      send(socket, { type: "heartbeat-ack" });
      return;
    case "presence-update":
      await handlePresenceUpdate(socket, message as PresenceUpdateMessage, authUser);
      return;
    case "host-mute-participant":
      await handleHostMuteParticipant(socket, message as HostMuteParticipantMessage, authUser);
      return;
    case "host-remove-participant":
      await handleHostRemoveParticipant(socket, message as HostRemoveParticipantMessage, authUser);
      return;
    case "host-lock-room":
      await handleHostSetRoomLock(socket, authUser, true);
      return;
    case "host-unlock-room":
      await handleHostSetRoomLock(socket, authUser, false);
      return;
    case "stream-chat-message":
      await handleStreamChatMessage(socket, message as StreamChatMessage);
      return;
    case "pin-message":
      await handlePinMessage(socket, message as PinMessageMessage, authUser);
      return;
    case "unpin-message":
      await handleUnpinMessage(socket, authUser);
      return;
    case "set-slow-mode":
      await handleSetSlowMode(socket, message as SetSlowModeMessage, authUser);
      return;
    case "reaction-burst":
      await handleReactionBurst(socket, message as ReactionBurstMessage);
      return;
    case "guest-request":
      await handleGuestRequest(socket, authUser);
      return;
    case "guest-approve":
      await handleGuestApprove(socket, message as GuestApproveMessage, authUser);
      return;
    case "guest-reject":
      await handleGuestReject(socket, message as GuestRejectMessage, authUser);
      return;
    case "rejoin-stream":
      await handleRejoinStream(socket, message as RejoinStreamMessage, authUser);
      return;
    case "raise-hand":
      await handleRaiseHand(socket, message as RaiseHandMessage, authUser);
      return;
    case "media-state":
      await handleMediaState(socket, message as MediaStateMessage, authUser);
      return;
    case "typing":
      await handleTyping(socket, message as TypingMessage, authUser);
      return;
    case "voice-room-approve-speaker":
      await handleVoiceRoomApproveSpeaker(socket, message as VoiceRoomApproveSpeakerMessage, authUser);
      return;
    case "voice-room-demote-speaker":
      await handleVoiceRoomDemoteSpeaker(socket, message as VoiceRoomDemoteSpeakerMessage, authUser);
      return;
    case "voice-room-transfer-host":
      await handleVoiceRoomTransferHost(socket, message as VoiceRoomTransferHostMessage, authUser);
      return;
    case "poll-start":
      await handlePollStart(socket, message as PollStartMessage, authUser);
      return;
    case "poll-vote":
      await handlePollVote(socket, message as PollVoteMessage, authUser);
      return;
    case "poll-end":
      await handlePollEnd(socket, message as PollEndMessage, authUser);
      return;
    case "task-create":
      await handleTaskCreate(socket, message as TaskCreateMessage, authUser);
      return;
    case "task-toggle":
      await handleTaskToggle(socket, message as TaskToggleMessage);
      return;
    case "task-delete":
      await handleTaskDelete(socket, message as TaskDeleteMessage);
      return;
    case "qr-pairing-start":
      await handleQrPairingStart(socket, authUser, connectionId);
      return;
    case "qr-pairing-approve":
      await handleQrPairingApprove(socket, message as QrPairingApproveMessage, authUser);
      return;
    case "qr-pairing-reject":
      await handleQrPairingReject(socket, message as QrPairingRejectMessage, authUser);
      return;
    case "qr-pairing-registration-options":
      await handleQrPairingRegistrationOptions(socket, message as QrPairingRegistrationOptionsMessage, authUser);
      return;
    case "qr-pairing-registration-complete":
      await handleQrPairingRegistrationComplete(socket, message as QrPairingRegistrationCompleteMessage, authUser);
      return;
    case "qr-pairing-registration-failed":
      await handleQrPairingRegistrationFailed(socket, message as QrPairingRegistrationFailedMessage, authUser);
      return;
    default:
      if (RELAY_TYPES.has(type)) {
        // Phase 6c: handleRelay is now async (awaits Redis membership
        // check + pub/sub delivery) — see src/redis/roomState.ts.
        await handleRelay(socket, message as RelayMessage);
        return;
      }
      // Unreachable in practice: validateMessage() already rejects unknown
      // types. Kept as a defense-in-depth backstop.
      sendError(socket, `Unsupported message type: ${type}`, "UNSUPPORTED_MESSAGE_TYPE");
  }
}

/**
 * Centralized error handling for the WS message loop: no individual
 * handler above should ever throw for well-formed input, but this
 * boundary exists so an unexpected exception (e.g. a future bug) logs and
 * degrades gracefully — sending the client an error frame — rather than
 * crashing the whole process and taking down every other connection.
 */
function handleSocketMessage(socket: WebSocket, raw: unknown, authUser: AuthenticatedUser, connectionId: string): void {
  // Signaling Phase 5: manual span around message handling — auto-
  // instrumentation covers HTTP/Redis/Postgres call SHAPES automatically,
  // but has no concept of "a WebSocket message" as a unit of work on its
  // own, hence a manual span here. The message type isn't validated yet
  // at this point (that's handleIncomingMessage's first step), so this
  // does a best-effort, non-throwing peek at `raw.type` purely for the
  // span's name/attribute — validation failures are still handled
  // identically to before inside handleIncomingMessage regardless of
  // what this peek finds.
  const bestEffortType =
    typeof raw === "object" && raw !== null && "type" in raw && typeof (raw as { type: unknown }).type === "string"
      ? (raw as { type: string }).type
      : "unknown";

  tracer.startActiveSpan(`ws.message.${bestEffortType}`, (span) => {
    // Phase 6b: handleIncomingMessage is now async (its "join" branch awaits a
    // Postgres authorization check), so errors can arrive either as a
    // synchronous throw or as a rejected promise. Routing both through the
    // same catch keeps the "never crash on a malformed/unexpected message"
    // behavior identical to before this phase.
    Promise.resolve()
      .then(() => handleIncomingMessage(socket, raw, authUser, connectionId))
      .catch((err: unknown) => {
        logError("Unhandled error while processing WebSocket message", {
          connectionId,
          userId: authUser.userId,
          message: err instanceof Error ? err.message : String(err),
        });
        span.recordException(err instanceof Error ? err : new Error(String(err)));
        sendError(socket, "Internal error while processing message.", "INTERNAL_ERROR");
      })
      .finally(() => span.end());
  });
}

// -----------------------------------------------------------------------------
// HTTP + WebSocket server setup
// -----------------------------------------------------------------------------

const PORT = config.port;

const app = express();

// Signaling Phase 10: LiveKit webhook — mounted BEFORE applyHttpSecurity's
// global express.json() so that JSON parser never gets a chance to consume
// this route's request body first; the webhook's own signature
// verification needs the exact raw bytes LiveKit sent. See
// livekitWebhook.ts's module doc comment for the full reasoning and the
// tradeoffs of mounting it here (skips helmet/compression/requestContext
// for this one route).
app.use(livekitWebhookRouter);

// Phase 1 (security): helmet, compression, and body-size-limited JSON
// parsing, applied before any route. Replaces the previous bare
// `app.use(express.json())`.
applyHttpSecurity(app);
app.use(requestContext);
app.use(retryAfterHeader);

// -----------------------------------------------------------------------------
// CORS
//
// If ALLOWED_ORIGINS is set, only those origins are allowed. If it's unset:
//   - outside production, allow all origins ("*") for local-dev convenience
//   - in production, reject all cross-origin requests (deny-by-default) and
//     log a warning so a misconfiguration is visible in the logs
// -----------------------------------------------------------------------------

let corsOptions: cors.CorsOptions;

if (config.allowedOrigins.length > 0) {
  corsOptions = { origin: config.allowedOrigins };
} else if (!config.isProduction) {
  corsOptions = { origin: "*" };
} else {
  logWarn(
    "ALLOWED_ORIGINS is not set while running with NODE_ENV=production. " +
      "All cross-origin requests will be rejected until ALLOWED_ORIGINS is configured.",
  );
  corsOptions = { origin: false };
}

// Round 11 (ADM-I03): let the app read Retry-After on a 429 from another origin.
corsOptions = { ...corsOptions, exposedHeaders: ["Retry-After"] };
app.use(cors(corsOptions));

// SYS-B02: /health is public, so it no longer reports key, connection or
// room counts (those are in /metrics, which needs the scraper's token).
app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "skrimchat-signaling" });
});

// ECS liveness probe: process is up and the event loop is responsive.
// Deliberately does no dependency/state checks — that's what /ready is for.
app.get("/live", (_req, res) => {
  res.status(200).json({ status: "live" });
});

// ECS readiness probe: distinct from /live so the ALB/ECS can stop routing
// new traffic during graceful shutdown (connection draining) while the
// process is still finishing in-flight work, without being killed outright.
//
// Phase 6b: also verifies Postgres connectivity (`SELECT 1` via
// isDatabaseReachable, src/db/pool.ts) — if the pool can't reach the
// database, this reports not_ready so traffic stops being routed here.
// Phase 6c: also verifies Redis connectivity (`PING` via isRedisReachable,
// src/redis/client.ts) — room state, cross-instance relay, and rate
// limiting all depend on Redis, so this instance isn't usable without it.
//
// Signaling Phase 5: the response body now includes a per-dependency
// breakdown ({postgres, redis, overall}, each "ok" | "degraded") instead
// of just a single reason string, so an operator (or the future IaC
// alerting layer) can tell "Postgres is down but Redis is fine" apart
// from "everything is down" at a glance. The HTTP STATUS CODE semantics
// ECS's health check actually depends on are UNCHANGED — still exactly
// 200 (ready) or 503 (not ready) on the SAME "either dependency down ->
// not ready" trigger as before; only the JSON body gained detail.
app.get("/ready", (_req, res) => {
  if (isShuttingDown) {
    res.status(503).json({
      status: "not_ready",
      reason: "shutting_down",
      postgres: "unknown",
      redis: "unknown",
      overall: "shutting_down",
    });
    return;
  }

  Promise.all([isDatabaseReachable(), isRedisReachable()])
    .then(([dbOk, redisOk]) => {
      const postgres = dbOk ? "ok" : "degraded";
      const redis = redisOk ? "ok" : "degraded";
      const overall = dbOk && redisOk ? "ready" : "degraded";

      if (!dbOk) {
        res.status(503).json({ status: "not_ready", reason: "database_unreachable", postgres, redis, overall });
        return;
      }
      if (!redisOk) {
        res.status(503).json({ status: "not_ready", reason: "redis_unreachable", postgres, redis, overall });
        return;
      }
      res.status(200).json({ status: "ready", postgres, redis, overall });
    })
    .catch(() => {
      res.status(503).json({
        status: "not_ready",
        reason: "dependency_check_failed",
        postgres: "unknown",
        redis: "unknown",
        overall: "degraded",
      });
    });
});

// Signaling Phase 5: Prometheus text-exposition metrics, gated by
// METRICS_ENABLED (default true). Not authenticated — Prometheus scrapers
// typically can't present a Cognito JWT — so network-level restriction
// (ALB target group / security group allowing only the scraper's
// source, e.g. an internal Prometheus/ADOT collector, not the public
// internet) is the actual protection layer; see README.md's "Signaling
// Phase 5" section for this recommendation stated explicitly (this is an
// infra/security-group concern, not something app code can enforce on its
// own).
// SYS-B02: with METRICS_TOKEN set, the scraper must send it as a bearer
// token; in production without one, /metrics is turned off.
if (config.metricsEnabled && (config.metricsToken || !config.isProduction)) {
  app.get("/metrics", (req, res) => {
    if (config.metricsToken) {
      const got = String(req.headers.authorization ?? "");
      const want = `Bearer ${config.metricsToken}`;
      const ok = got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
      if (!ok) { res.status(401).send(""); return; }
    }
    res.removeHeader("Access-Control-Allow-Origin");
    registry
      .metrics()
      .then((body) => {
        res.set("Content-Type", registry.contentType);
        res.send(body);
      })
      .catch((err: unknown) => {
        logError("Failed to serialize Prometheus metrics", {
          message: err instanceof Error ? err.message : String(err),
        });
        res.status(500).send("");
      });
  });
}

app.use(keyRegistryRouter);
// Fix round 4 (TRM-B01): POST /auth/sign-out ends the login on the server.
app.use(authSessionRouter);
// Encryption Phase E3: group key distribution/rekey routes — real
// Cognito-JWT-authenticated (src/middleware/requireJwtAuth.ts), unlike
// keyRegistryRouter's routes above (unchanged, still the Phase E1
// placeholder auth). See src/groupKeyRegistry.ts's module doc comment.
app.use(groupKeyRegistryRouter);
// Signaling Phase 4: stream lifecycle/discovery/host-management REST
// routes — also real Cognito-JWT-authenticated, same pattern as
// groupKeyRegistryRouter above. See src/streamRegistry.ts's module doc
// comment.
app.use(streamRegistryRouter);
// Phase 8 part 2: account-recovery backup codes. generate/status are real
// Cognito-JWT-authenticated (same requireJwtAuth as groupKeyRegistryRouter/
// streamRegistryRouter above); redeem is deliberately PUBLIC — see
// src/backupCodeRegistry.ts's module doc comment for why that route has
// its own dedicated rate limiting instead of reusing any existing bucket.
app.use(backupCodeRouter);
// Phase 8 part 3: QR login pairing. Device B's claim/status/complete-
// registration routes are deliberately PUBLIC (same reasoning as
// backupCodeRouter's redeem route above — Device B has no Cognito session
// at any point in this flow); Device A's side is entirely WS-based (see
// this file's qr-pairing-* message handlers). See
// src/qrPairingRegistry.ts's module doc comment.
app.use(qrPairingRouter);
// User discovery: GET /users/resolve — resolves a known username/alias to
// its Cognito sub, real Cognito-JWT-authenticated (same requireJwtAuth as
// the routers above). See src/userResolveRegistry.ts's module doc comment.
app.use(userResolveRouter);
// Payments: POST /payments/create-order / POST /payments/verify — real
// Razorpay order creation + server-side HMAC signature verification, real
// Cognito-JWT-authenticated (same requireJwtAuth as the routers above). See
// src/paymentsRegistry.ts's module doc comment.
app.use(paymentsRouter);
// Real group-membership backend: POST /group-chats, POST/DELETE/GET
// /group-chats/:chatId/members — real Cognito-JWT-authenticated (same
// requireJwtAuth as the routers above). See src/groupChatRegistry.ts's
// module doc comment.
app.use(groupChatRouter);
// Phase 14: worlds membership/roles backend — POST /worlds, POST
// /skrimchat-world-members/join, /leave, /:worldId/approve, /:worldId/deny,
// /:worldId/branding, /:worldId/role, DELETE /skrimchat-world-members/:worldId
// — real Cognito-JWT-authenticated (same requireJwtAuth as the routers
// above). See src/worldsRegistry.ts's module doc comment.
app.use(worldsRouter);
app.use(worldVoiceRouter);
// Phase 15: world posts/channels + events/RSVP backend — POST/GET
// /worlds/:worldId/posts, GET/DELETE /worlds/:worldId/posts/:postId, POST
// /worlds/:worldId/posts/:postId/vote, POST
// /worlds/:worldId/posts/:postId/rsvp — real Cognito-JWT-authenticated
// (same requireJwtAuth as the routers above). See
// src/worldPostsRegistry.ts's module doc comment.
app.use(worldPostsRouter);
app.use(worldExtrasRouter);
app.use(connectExtrasRouter);
// Phase 17a: worlds wiki backend — GET/PUT /worlds/:worldId/wiki — real
// Cognito-JWT-authenticated (same requireJwtAuth as the routers above).
// See src/worldWikiRegistry.ts's module doc comment.
app.use(worldWikiRouter);
// Phase 0a: notifications backend — GET /notifications, GET
// /notifications/unread-count, PATCH /notifications/:notificationId/read,
// POST /notifications/read-all — real Cognito-JWT-authenticated (same
// requireJwtAuth as the routers above). No public create-notification
// route exists — notifications are only ever written by internal service
// calls, never directly by a client. See
// src/notificationsRegistry.ts's module doc comment.
app.use(notificationsRouter);
// Orbit v1, Phase 1: safety-critical backend — POST/GET
// /presence/orbit/profile, POST /presence/orbit/update, GET
// /presence/orbit/users, GET/POST /presence/orbit/safety-mode,
// POST/DELETE /presence/orbit/block[/:publicId], POST /presence/orbit/report
// — real Cognito-JWT-authenticated (same requireJwtAuth as the routers
// above). Every client-facing identifier is an opaque public_id, never a
// real user_id (Orbit identity-exposure gap fix) — see
// src/orbitRegistry.ts's module doc comment.
app.use(orbitRouter);
// Phase 0b, Part 1: content persistence backend — POST/GET /posts,
// GET/DELETE /posts/:id, POST/GET /sparks, GET/DELETE /sparks/:id, POST
// /sparks/:id/collab-respond, POST/GET /vibes, GET/DELETE /vibes/:id —
// real Cognito-JWT-authenticated (same requireJwtAuth as the routers
// above). See src/contentRegistry.ts's module doc comment.
app.use(contentRouter);
app.use(booksRouter);
app.use(postSettingsRouter);
app.use(presenceRouter);
app.use(creatorRouter);
app.use(groupsRouter);
app.use(inboxRouter);
// Feature: real content Report action — POST /content-reports — real
// Cognito-JWT-authenticated (same requireJwtAuth as the routers above). A
// dedicated router, not folded into contentRouter — see
// src/contentReportsRegistry.ts's module doc comment.
app.use(contentReportsRouter);
// Phase 1 (Reactions): PUT/DELETE /reactions/:contentType/:contentId —
// real Cognito-JWT-authenticated (same requireJwtAuth as the routers
// above). Real reaction backend for pulse posts/sparks/vibes, replacing
// Phase 0b's hardcoded `reactionCounts: {}` placeholder (now populated by
// src/contentRegistry.ts's list/get routes above). See
// src/reactionsRegistry.ts's module doc comment.
app.use(reactionsRouter);
// Phase 2 (Comments): POST/GET/DELETE /comments/:contentType/:contentId,
// GET /comments/:contentType/:contentId/count — real Cognito-JWT-
// authenticated (same requireJwtAuth as the routers above). Real comment
// backend for pulse posts/sparks/vibes, replacing Phase 0b's hardcoded
// `commentCount: 0` placeholder (now populated by src/contentRegistry.ts's
// list/get routes above, same retrofit shape as Phase 1's reactionCounts).
// See src/commentsRegistry.ts's module doc comment.
app.use(commentsRouter);
// Phase 3 (Reshare), mechanism #1: POST /reposts, GET /reposts/me, DELETE
// /reposts/:id — real Cognito-JWT-authenticated (same requireJwtAuth as
// the routers above). Pure-pointer reposts of a Pulse post/Spark/Vibe;
// mechanism #2 (reshare-into-a-new-Spark/Vibe) lives on
// src/contentRegistry.ts's POST /sparks / POST /vibes instead. See
// src/repostsRegistry.ts's module doc comment.
app.use(repostsRouter);
// User profile + follow graph backend — GET/PATCH /users/me, GET
// /users/:username, POST/DELETE /follows/:userId, GET
// /users/:userId/{followers,following,follow-status} — real
// Cognito-JWT-authenticated (same requireJwtAuth as the routers above).
// See src/userProfileRegistry.ts's module doc comment.
app.use(userProfileRouter);
// Conversation list + message-request backend — GET/POST /conversations,
// PATCH /conversations/:conversationId/read, POST/GET /message-requests,
// POST /message-requests/:requestId/{accept,decline} — real
// Cognito-JWT-authenticated (same requireJwtAuth as the routers above).
// See src/conversationsRegistry.ts's module doc comment.
app.use(conversationsRouter);
// Connect real-features pass: Game Challenge delivery — POST
// /game-challenges, GET /game-challenges/:conversationId, POST
// /game-challenges/:challengeId/{accept,decline} — real Cognito-JWT-
// authenticated (same requireJwtAuth as the routers above). See
// src/gameChallengesRegistry.ts's module doc comment.
app.use(gameChallengesRouter);
// Real score persistence for Discover's solo games (Snake, Emoji Guess) —
// POST /games/:gameType/start, POST /games/:gameType/submit-score, GET
// /games/:gameType/{leaderboard,my-best} — real Cognito-JWT-authenticated
// (same requireJwtAuth as the routers above). See
// src/gamesRegistry.ts's module doc comment.
app.use(gamesRouter);
// Discover — GET /discover/search, GET /discover/suggested-creators —
// real Cognito-JWT-authenticated (same requireJwtAuth as the routers
// above). Real people/content search + a simple suggested-creators
// heuristic, replacing main-app's bundled mockUsers.ts. See
// src/discoverRegistry.ts's module doc comment.
app.use(discoverRouter);
// Saved items (bookmarks) — GET /skrimchat-saved-items, POST
// /skrimchat-saved-items/{save,unsave} — real Cognito-JWT-authenticated
// (same requireJwtAuth as the routers above). Real backend behind
// main-app's savedStore.ts, which already calls these exact routes and
// only falls back to localStorage on failure. See
// src/savedItemsRegistry.ts's module doc comment.
app.use(savedItemsRouter);
// Social Calendar — GET/POST /calendar-events, PATCH/DELETE
// /calendar-events/:id — real Cognito-JWT-authenticated (same
// requireJwtAuth as the routers above). Real backend replacing what was
// previously localStorage-only, one-device birthday/anniversary/custom
// reminder state. See src/calendarRegistry.ts's module doc comment.
app.use(calendarRouter);
// Coin Wallet — GET /skrimchat-coins/balance, GET
// /skrimchat-coins/transactions — real Cognito-JWT-authenticated (same
// requireJwtAuth as the routers above). Real, server-persisted coin
// balance/ledger replacing what was previously localStorage-only,
// one-device state for a REAL Razorpay-charged purchase (the
// paymentsRouter's POST /payments/verify handler now calls
// maybeCreditCoinPackPurchase on a successful coin_pack purchase — see
// src/services/coinsService.ts's module doc comment).
app.use(coinsRouter);
// Engagement stats — GET /user-stats/me, GET /daily-missions, POST
// /daily-missions/:missionKey/claim — real Cognito-JWT-authenticated (same
// requireJwtAuth as the routers above). Real Pulse Score/Blaze Run streak/
// badges/Daily Missions backend replacing main-app's achievementEngine.ts,
// which computed all of it fake in localStorage. See
// src/userStatsRegistry.ts's module doc comment.
app.use(userStatsRouter);
// Creator Dashboard — GET /creator/{overview,content,audience,live,earnings}
// — real Cognito-JWT-authenticated (same requireJwtAuth as the routers
// above). Real aggregation over already-real data (content_views,
// reactions, comments, reposts, follows, Worlds earnings) replacing
// main-app's CreatorDashboardScreen.tsx tabs, which today render entirely
// from hardcoded mock data. See src/creatorAnalyticsRegistry.ts's module
// doc comment, including a confirmed real wire-contract mismatch for two
// of the five routes.
app.use(creatorAnalyticsRouter);
// Creator Ratings (Phase 8B follow-up) — POST/GET/DELETE
// /creator-ratings/:userId — real Cognito-JWT-authenticated (same
// requireJwtAuth as the routers above). The real "rate a creator" trigger
// user_stats.vibe_rating_sum/vibe_rating_count were persisted but never
// wired to anything, until now — see src/creatorRatingsRegistry.ts's
// module doc comment.
app.use(creatorRatingsRouter);

// Feature: Veil invite protocol — POST /veil-invites, GET
// /veil-invites/{pending,sent}, POST /veil-invites/:id/{accept,decline} —
// real Cognito-JWT-authenticated (same requireJwtAuth as the routers
// above). Replaces Veil's previously-theatrical invite UI with a real
// pending-invite protocol; see src/veilInvitesRegistry.ts's module doc
// comment for the PRIVACY BOUNDARY that keeps this delivery path
// deliberately separate from the general notification system.
app.use(veilInvitesRouter);
app.use(veilAccountRouter);

// Feature: real WebAuthn biometric unlock for Veil — POST
// /veil/webauthn/register/{options,verify}, POST
// /veil/webauthn/authenticate/{options,verify}, GET
// /veil/webauthn/{credentials,unlock-status}, DELETE
// /veil/webauthn/credentials/:id — real Cognito-JWT-authenticated (same
// requireJwtAuth as the routers above). Replaces Veil's previously-fake
// always-succeeds biometric animation with real @simplewebauthn/server-
// verified registration/authentication; see
// src/veilWebauthnRegistry.ts's/src/services/veilWebauthnService.ts's
// module doc comments for the full design, including why PIN remains the
// permanent fallback. 503s (not a crash) when config.webauthn is unset in
// this environment (see WebauthnConfig's doc comment, src/config.ts).
app.use(veilWebauthnRouter);

// Feature: real Panic Lock for Veil — GET/PATCH /veil/panic-lock-settings,
// POST /veil/panic-lock/trigger — real Cognito-JWT-authenticated (same
// requireJwtAuth as the routers above). Replaces Veil's previously-
// hardcoded always-on checkmark with a genuine, user-configurable
// emergency-lock gesture whose server-side effect is forcibly invalidating
// the caller's active Veil unlock session (src/redis/veilWebauthn.ts —
// shared with veilWebauthnRouter above). See
// src/veilPanicLockRegistry.ts's module doc comment for why this is a
// deliberately separate router from both veilWebauthnRouter and
// privacySettingsRouter.
app.use(veilPanicLockRouter);

// Real Privacy & Safety backend — PATCH /users/me/privacy, POST/DELETE/GET
// /{blocked,muted,restricted}-users — real Cognito-JWT-authenticated (same
// requireJwtAuth as the routers above). Real Private Account/Block/Mute/
// Restrict backend, previously pure UI toggles with zero enforcement
// anywhere. See src/privacySettingsRegistry.ts's module doc comment for
// the full design, including where each of the four is actually enforced.
app.use(privacySettingsRouter);
// Medium round 11: account settings and the Terms consent record.
app.use(accountSettingsRouter);

// Keyword Filters / Hidden Words + Data Retention settings — GET/PATCH
// /data-retention-settings — real Cognito-JWT-authenticated (same
// requireJwtAuth as the routers above). The Keyword Filters/Hidden Words
// CRUD routes are mounted as part of privacySettingsRouter above (see that
// file's module doc comment); this router is only the Data Retention
// settings CRUD — the actual daily deletion job
// (src/jobs/dataRetentionJob.ts) is started separately, below, near the
// calendar reminder job.
app.use(dataRetentionRouter);

// Feature: real media upload backend — POST /media/presigned-url — real
// Cognito-JWT-authenticated (same requireJwtAuth as the routers above). See
// src/mediaRegistry.ts/src/services/s3PresignedUrlService.ts's module doc
// comments for the full design and the confirmed main-app wire contract.
app.use(mediaRouter);

// Feature: real Web Push — GET /push/vapid-public-key, POST/DELETE
// /push/subscribe, GET /push/subscriptions — real Cognito-JWT-authenticated
// (same requireJwtAuth as the routers above). Subscription management
// only; the actual delivery side is called directly from
// notificationsService.ts's createNotification, not exposed as a route.
// See src/pushSubscriptionsRegistry.ts's module doc comment for the full
// design.
app.use(pushSubscriptionsRouter);

// Real, server-authoritative multiplayer (Tic Tac Toe/Snakes & Ladders/
// Quiz Battle) — POST/DELETE /multiplayer/:gameType/queue, GET
// /multiplayer/queue-status, POST /multiplayer/from-challenge/:challengeId,
// GET /multiplayer/rooms/:roomId, POST /multiplayer/rooms/:roomId/{move,
// forfeit} — real Cognito-JWT-authenticated (same requireJwtAuth as the
// routers above). See src/multiplayerGamesRegistry.ts's module doc
// comment.
app.use(multiplayerGamesRouter);

// Phase 17A — real Promote/Ads backend — GET /promote/eligibility, POST
// /promote/{estimate-reach,calculate-cost}, POST /ad-campaigns, GET
// /ad-campaigns, POST /ad-campaigns/:id/{pay,pause,resume} — real
// Cognito-JWT-authenticated (same requireJwtAuth as the routers above).
// Reuses the existing paymentsRouter (mounted above) for the actual
// Razorpay create-order/verify round trip — see
// src/promoteRegistry.ts/src/services/promoteService.ts's module doc
// comments for the full design and the confirmed main-app wire-contract
// mismatches this task found. Phase 17B (same router) additionally mounts
// POST /ad-campaigns/:id/click and GET /ad-campaigns/:id/dashboard — real
// ad delivery's click tracking and owner-only performance dashboard; ad
// SELECTION itself is not a route here, it's called directly from
// src/contentRegistry.ts's GET /posts/GET /sparks feed-listing handlers.
app.use(promoteRouter);
// Identity fixes: portfolio, creator payout method, Books page PDFs + bookmarks.
app.use(identityExtrasRouter);
app.use(loveRouter);
app.use(vyaporaRouter);
app.use(geoRouter);
app.use(jyotishRouter);
app.use(jyotishTextsRouter);
app.use(jyotishProfilesRouter);
app.use(jyotishPanchangRouter);
app.use(jyotishDashaRouter);
app.use(jyotishHoroscopeRouter);
app.use(jyotishMatchRouter);
app.use(jyotishMuhuratRouter);
app.use(jyotishOtherRouter);
app.use(jyotishExtrasRouter);
app.use(jyotishNamesRouter);
app.use(jyotishAskRouter);
app.use(jyotishPalmRouter);
app.use(appErrorReportsRouter);
app.use(pulseExtrasRouter);
app.use(gameLevelsRouter);
// Vikram aur Betaal: the daily riddle, checked on the server.
app.use(betaalRouter);
app.use(replayDailyRouter);
app.use(dharmaRouter);
// Creator round 4: creator-made games (upload; review comes in round 6).
app.use(creatorGamesRouter);
app.use(couplesGamesRouter); // Couples games round 2: online play
// Skrim Rail (train tracker): on by default; every /rail route is 404 when RAIL_ENABLED=false.
app.use(railRouter);
app.use(nativePushRouter);
// Creator round 5: serves locally stored game files (Docker on your computer only).
mountCreatorGameFiles(app);
// Round 11 (ADM-I05): read-only health card for listed admins (404 for everyone else).
app.use(createAdminSystemRouter(() => (typeof wss === "undefined" ? null : wss.clients.size)));
app.use(snlPartyRouter);
app.use(ludoPartyRouter);
app.use(tttPartyRouter);
app.use(quizPartyRouter);
app.use(emojiPartyRouter);
app.use(bluffPartyRouter);
app.use(truthdarePartyRouter);
app.use(wordchainPartyRouter);
// Local test login (Docker on your own computer, no AWS) — only when LOCAL_TEST_LOGIN=true.
if (config.localTestLogin.enabled) app.use(localTestLoginRouter);

app.use(notFoundHandler);
app.use(centralizedErrorHandler);

const httpServer = createServer(app);

const wss = new WebSocketServer({
  noServer: true,
  // Abuse protection: hard cap enforced by the `ws` library itself — an
  // oversized frame gets the connection closed with code 1009 before any
  // application code (including JSON.parse) ever sees it.
  maxPayload: config.wsMaxPayloadBytes,
  // Signaling Phase 6 (performance pass): permessage-deflate compression,
  // gated behind WS_COMPRESSION_ENABLED (default false) since it trades
  // CPU for bandwidth — worth enabling for a deployment that's
  // bandwidth-constrained or serving high-latency/mobile clients where
  // smaller frames matter more than the extra CPU cost, but not a clear
  // win universally (small, frequent messages like this app's chat/
  // reaction/signaling traffic compress poorly relative to the CPU cost
  // of compressing them — the option is here for an operator to enable
  // and measure against their own traffic profile, not on by default).
  perMessageDeflate: config.wsCompressionEnabled,
});

// Phase 6d: subscribes this instance to cross-instance "force-disconnect"
// pub/sub messages (see src/ws/duplicateJoinGuard.ts) so it can close its
// own local socket when another instance detects a duplicate join for a
// (roomId, userId) pair that this instance owns.
initDuplicateJoinGuard(wss);

httpServer.on("upgrade", (request, socket, head) => {
  const { pathname } = new URL(request.url ?? "", `http://${request.headers.host}`);

  if (pathname !== "/ws") {
    socket.destroy();
    return;
  }

  // Origin check for the WebSocket upgrade. CORS middleware above only
  // covers the HTTP endpoints, so this mirrors that allowlist for the
  // upgrade handshake. Skipped entirely when ALLOWED_ORIGINS is unset
  // (dev mode), matching the CORS behavior above.
  if (config.allowedOrigins.length > 0) {
    const origin = request.headers.origin;
    if (!origin || !config.allowedOrigins.includes(origin)) {
      logWarn("Rejected WebSocket upgrade: origin not allowed", { origin });
      socket.destroy();
      return;
    }
  }

  // Phase 1 (security): connect-flood limiting + JWT authentication happen
  // BEFORE the HTTP upgrade is accepted. See ws/authenticateUpgrade.ts.
  authenticateUpgrade(request, socket, jwtVerifier)
    .then((authResult) => {
      if (!authResult) return; // authenticateUpgrade already responded + destroyed the socket

      // Abuse protection: cap concurrent connections per authenticated user.
      if (!connectionRegistry.tryAcquire(authResult.user.userId, config.wsMaxConnectionsPerUser)) {
        logWarn("Rejected WebSocket upgrade: per-user connection limit reached", {
          userId: authResult.user.userId,
          limit: config.wsMaxConnectionsPerUser,
        });
        socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request, authResult);
      });
    })
    .catch((err) => {
      logError("Unexpected error during WebSocket upgrade authentication", {
        message: err instanceof Error ? err.message : String(err),
      });
      socket.destroy();
    });
});

wss.on("connection", (socket: WebSocket, request: IncomingMessage, authResult: { ip: string; user: AuthenticatedUser }) => {
  const connectionId = randomUUID();
  const { user, ip } = authResult;
  // Signaling Phase 6: `device_id` is an optional, untyped JWT claim (see
  // types/auth.types.ts's `[key: string]: unknown` catch-all) — resolved
  // once here so both registerConnection (below) and resolveDeviceId (used
  // by handleJoin) can read it without re-deriving it from claims.
  const claimedDeviceId = typeof user.claims.device_id === "string" ? user.claims.device_id : undefined;

  connectionAuth.set(socket, user);
  connectionMeta.set(socket, {
    connectionId,
    ip,
    isAlive: true,
    lastActivityAt: Date.now(),
    rateLimitViolations: 0,
    claimedDeviceId,
  });

  // Notifications completeness pass (Part 4): registered independently of
  // room membership — see src/redis/userNotify.ts's module doc comment for
  // why this can't reuse roomState.ts's room-scoped local maps.
  registerUserSocket(user.userId, socket, sessionKeyOf(user.claims));

  activeWebSocketConnections.inc();

  logInfo("WebSocket connection opened", {
    connectionId,
    userId: user.userId,
    ip,
    userAgent: request.headers["user-agent"],
  });

  // Signaling Phase 2: presence goes "online" the moment a connection is
  // accepted (before any `join`), and the distributed connection registry
  // (src/redis/connectionRegistry.ts) gets a record for it — both are
  // purely additive bookkeeping alongside the existing Phase 1
  // connectionAuth/connectionMeta local maps above. `device_id` is an
  // optional, untyped JWT claim (see types/auth.types.ts's `[key: string]:
  // unknown` catch-all) — included only if actually present.
  void setPresence(user.userId, "online").catch((err: unknown) => {
    logError("Failed to set presence on connect", {
      connectionId,
      userId: user.userId,
      message: err instanceof Error ? err.message : String(err),
    });
  });
  // Engagement stats: this WS connection opening IS the real "user is
  // active today" signal driving the Blaze Run streak — see
  // userStatsService.ts's recordDailyActivity doc comment for the atomic
  // UPSERT that decides increment-vs-reset. Fire-and-forget, same posture
  // as setPresence above — a failure here must never block the connection.
  void recordDailyActivity(user.userId).catch((err: unknown) => {
    logError("Failed to record daily activity on connect", {
      connectionId,
      userId: user.userId,
      message: err instanceof Error ? err.message : String(err),
    });
  });
  void registerConnection({ connectionId, userId: user.userId, deviceId: claimedDeviceId, serverInstance: INSTANCE_ID }).catch(
    (err: unknown) => {
      logError("Failed to register connection in distributed registry", {
        connectionId,
        userId: user.userId,
        message: err instanceof Error ? err.message : String(err),
      });
    },
  );

  socket.on("pong", () => {
    const meta = connectionMeta.get(socket);
    if (meta) {
      meta.isAlive = true;
      meta.lastActivityAt = Date.now();
    }
    // Signaling Phase 2: the server-initiated ping/pong cycle is also a
    // liveness signal, independent of whether the client ever sends an
    // app-level "heartbeat" message (see the "heartbeat" case in
    // handleIncomingMessage, which does the same two refreshes).
    void refreshPresence(user.userId).catch((err: unknown) => {
      logError("Failed to refresh presence on pong", {
        connectionId,
        userId: user.userId,
        message: err instanceof Error ? err.message : String(err),
      });
    });
    void touchConnectionHeartbeat(connectionId).catch((err: unknown) => {
      logError("Failed to touch connection registry on pong", {
        connectionId,
        userId: user.userId,
        message: err instanceof Error ? err.message : String(err),
      });
    });
  });

  socket.on("message", (data) => {
    const meta = connectionMeta.get(socket);
    if (meta) meta.lastActivityAt = Date.now();

    let parsed: unknown;
    try {
      parsed = JSON.parse(data.toString());
    } catch {
      sendError(socket, "Malformed message payload.", "VALIDATION_ERROR");
      return;
    }
    handleSocketMessage(socket, parsed, user, connectionId);
  });

  socket.on("close", (code, reason) => {
    const info = getClientInfo(socket);
    handleLeave(socket).catch((err: unknown) => {
      logError("Error while cleaning up room state on socket close", {
        connectionId,
        userId: info?.userId ?? user.userId,
        message: err instanceof Error ? err.message : String(err),
      });
    });

    // Signaling Phase 2: drop the distributed connection registry record
    // immediately on a clean disconnect (unlike presence, which is left to
    // expire naturally — see src/redis/presence.ts's module doc — this
    // registry is meant to reflect actually-live connections as precisely
    // as possible for its Phase 5 operational-visibility purpose).
    void removeConnection(connectionId).catch((err: unknown) => {
      logError("Failed to remove connection from distributed registry", {
        connectionId,
        userId: info?.userId ?? user.userId,
        message: err instanceof Error ? err.message : String(err),
      });
    });

    // Phase 8 part 3: cancel any QR-login pairing this connection was the
    // anchor for, so Device B's status poll observes a clean terminal
    // state instead of waiting out the full pairing TTL.
    void cleanupPairingForConnection(connectionId).catch((err: unknown) => {
      logError("Failed to clean up QR pairing state on socket close", {
        connectionId,
        userId: info?.userId ?? user.userId,
        message: err instanceof Error ? err.message : String(err),
      });
    });

    unregisterUserSocket(user.userId, socket);
    connectionAuth.delete(socket);
    connectionMeta.delete(socket);
    connectionRegistry.release(user.userId);
    activeWebSocketConnections.dec();

    logInfo("WebSocket connection closed", {
      connectionId,
      code,
      reason: reason.toString(),
      userId: info?.userId ?? user.userId,
      roomId: info?.roomId,
    });
  });

  socket.on("error", (err) => {
    logError("WebSocket connection error", {
      connectionId,
      userId: user.userId,
      message: err instanceof Error ? err.message : String(err),
    });
    handleLeave(socket).catch((cleanupErr: unknown) => {
      logError("Error while cleaning up room state after socket error", {
        connectionId,
        userId: user.userId,
        message: cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr),
      });
    });
    void cleanupPairingForConnection(connectionId).catch((cleanupErr: unknown) => {
      logError("Failed to clean up QR pairing state after socket error", {
        connectionId,
        userId: user.userId,
        message: cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr),
      });
    });
  });
});

// -----------------------------------------------------------------------------
// Connection lifecycle: heartbeat (ping/pong) + idle timeout.
//
// Every config.wsHeartbeatIntervalMs, every open connection is pinged. If a
// connection didn't respond to the PREVIOUS ping (isAlive still false) OR
// hasn't sent any application-level message/pong within
// config.wsIdleTimeoutMs, it's terminated — this catches both
// network-dead sockets (no pong) and "technically connected but silent"
// clients, and prevents both from leaking room/client-map memory forever.
// -----------------------------------------------------------------------------

// Offline delivery: hourly inbox clean-up (expired / over the per-device cap).
const inboxSweepInterval = setInterval(() => void sweepInbox(), 60 * 60 * 1000);
inboxSweepInterval.unref?.();

// Pulse: scheduled posts that just went live notify their @mentions / tags.
const mentionSweepInterval = setInterval(() => void notifyDueMentions(), 60 * 1000);
mentionSweepInterval.unref?.();

// Worlds (fix round 2, WLD-B02): scheduled events/announcements notify members when they go live.
const worldPostSweepInterval = setInterval(() => void notifyDueWorldPosts(), 60 * 1000);
worldPostSweepInterval.unref?.();

const heartbeatInterval = setInterval(() => {
  const now = Date.now();
  for (const socket of wss.clients) {
    const meta = connectionMeta.get(socket);
    if (!meta) continue;

    const idleFor = now - meta.lastActivityAt;
    if (!meta.isAlive || idleFor > config.wsIdleTimeoutMs) {
      logInfo("Terminating idle/unresponsive WebSocket connection", {
        connectionId: meta.connectionId,
        idleForMs: idleFor,
        respondedToPing: meta.isAlive,
      });
      socket.terminate();
      continue;
    }

    meta.isAlive = false;
    socket.ping();
  }
}, config.wsHeartbeatIntervalMs);
heartbeatInterval.unref();

// -----------------------------------------------------------------------------
// Social Calendar reminder job — see src/jobs/calendarReminderJob.ts's
// module doc comment for the full design (pure runDailyReminderCheck
// function, separate from this simple in-process daily-interval trigger).
// -----------------------------------------------------------------------------
const calendarReminderScheduler = startCalendarReminderScheduler();
const jyotishDailyPushScheduler = startJyotishDailyPushScheduler();
const betaalReminderScheduler = startBetaalReminderScheduler();
const railRetentionScheduler = startRailRetentionScheduler();
const railAlertScheduler = startRailAlertScheduler();
// Skrim Rail demo train (local testing only, RAIL_DEMO_DATA=true outside production).
if (config.rail.demoData) {
  seedRailDemo(pool)
    .then((c) => logInfo("Skrim Rail demo train loaded", c))
    .then(() => seedRailDemoNetwork(pool))
    .then((c) => logInfo("Skrim Rail demo network loaded", c))
    .catch((err: unknown) => logError("Skrim Rail demo train failed to load", { message: err instanceof Error ? err.message : String(err) }));
}
const blazeReminderScheduler = startBlazeReminderScheduler();
const staleDevicesScheduler = startStaleDevicesScheduler();
// Connect & Veil round 5: Veil safety wipe.
const veilSafetyWipeScheduler = startVeilSafetyWipeScheduler();

// -----------------------------------------------------------------------------
// Data Retention deletion job — see src/jobs/dataRetentionJob.ts's module
// doc comment for the full design (pure runDailyRetentionCheck function,
// separate from this simple in-process daily-interval trigger — same
// pattern as the calendar reminder job above).
// -----------------------------------------------------------------------------
const dataRetentionScheduler = startDataRetentionScheduler();

// -----------------------------------------------------------------------------
// Phase 17B — real ad delivery: campaign expiry/activation job — see
// src/jobs/adCampaignExpiryJob.ts's module doc comment for the full design
// (pure runCampaignExpiryCheck function, separate from this simple
// in-process daily-interval trigger — same pattern as the two jobs above).
// -----------------------------------------------------------------------------
const adCampaignExpiryScheduler = startAdCampaignExpiryScheduler();

httpServer.listen(PORT, () => {
  logInfo("skrimchat-signaling listening", {
    port: PORT,
    allowedOrigins: config.allowedOrigins.length > 0 ? config.allowedOrigins : "*",
  });
});

// -----------------------------------------------------------------------------
// Graceful shutdown
// -----------------------------------------------------------------------------

let isShuttingDown = false;

function shutdown(signal: string): void {
  if (isShuttingDown) return;
  isShuttingDown = true;

  logInfo(`Received ${signal}, starting graceful shutdown`);

  clearInterval(heartbeatInterval);
  clearInterval(inboxSweepInterval);
  clearInterval(mentionSweepInterval);
  calendarReminderScheduler.stop();
  jyotishDailyPushScheduler.stop();
  betaalReminderScheduler.stop();
  railRetentionScheduler.stop();
  railAlertScheduler.stop();
  blazeReminderScheduler.stop();
  staleDevicesScheduler.stop();
  veilSafetyWipeScheduler.stop();
  dataRetentionScheduler.stop();
  adCampaignExpiryScheduler.stop();

  const forceExitTimer = setTimeout(() => {
    logError("Graceful shutdown timed out after 10s; forcing exit");
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  // Stop accepting new HTTP connections / upgrades.
  httpServer.close((err) => {
    if (err) {
      logError("Error while closing HTTP server", { message: err.message });
    } else {
      logInfo("HTTP server closed");
    }
  });

  // Close all open WebSocket connections cleanly.
  for (const client of wss.clients) {
    client.close(1001, "Server shutting down");
  }

  wss.close(() => {
    clearTimeout(forceExitTimer);
    Promise.allSettled([closePool(), closeRedis(), shutdownTelemetry()])
      .then((results) => {
        for (const result of results) {
          if (result.status === "rejected") {
            logError("Error while closing a dependency connection during shutdown", {
              message: result.reason instanceof Error ? result.reason.message : String(result.reason),
            });
          }
        }
      })
      .finally(() => {
        logInfo("Graceful shutdown complete");
        process.exit(0);
      });
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

// -----------------------------------------------------------------------------
// Process-level safety net (centralized error handling, item 9).
//
// These are last-resort backstops, not a substitute for the try/catch in
// handleSocketMessage above. An uncaught exception means the process is in
// an undefined state (Node.js's own guidance), so rather than keep serving
// traffic from a potentially-corrupted state, we log with full context and
// perform the same graceful shutdown as SIGTERM. An unhandled promise
// rejection is logged but does not trigger a shutdown, since (unlike an
// uncaught exception) it doesn't necessarily indicate corrupted process state.
// -----------------------------------------------------------------------------

process.on("uncaughtException", (err) => {
  logError("Uncaught exception; initiating graceful shutdown", {
    message: err instanceof Error ? err.message : String(err),
  });
  shutdown("uncaughtException");
});

process.on("unhandledRejection", (reason) => {
  logError("Unhandled promise rejection", {
    message: reason instanceof Error ? reason.message : String(reason),
  });
});
