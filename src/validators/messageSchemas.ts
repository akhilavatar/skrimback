// -----------------------------------------------------------------------------
// Input validation for every inbound WebSocket message type.
//
// Design notes:
//  - `userId` and `token` fields are intentionally NOT part of the trusted
//    schema output for authorization purposes — even where a schema still
//    accepts them on the wire (for backward compatibility with older
//    clients), the server must use the authenticated identity from the JWT,
//    never a client-supplied field. See server.ts handleJoin.
//  - SDP/ICE payloads are validated at the structural level (right shape,
//    bounded string lengths) — this is NOT a full SDP grammar validator.
//    That's intentionally out of scope: WebRTC SDP is consumed by the peer
//    browsers, not parsed here; the signaling server only ever relays it.
// -----------------------------------------------------------------------------

import { z } from "zod";

const ROOM_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const USER_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const MESSAGE_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
// Signaling Phase 11: same charset/length convention as the ids above —
// separately named (rather than reusing MESSAGE_ID_RE) purely for
// documentation clarity at each call site, same reasoning as DEVICE_ID_RE
// below.
const POLL_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const POLL_OPTION_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
// Signaling Phase 6 (cross-device routing): same charset/length convention
// as the other ids above, and as keySchemas.ts's DEVICE_ID_RE — this is a
// routing identity only (which local device-slot a connection occupies),
// not an authorization boundary, so it's accepted straight from the
// client like MESSAGE_ID_RE is (unlike userId, which is deliberately
// ignored on the wire in favor of the JWT — see joinMessageSchema below).
const DEVICE_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const MAX_TEXT_LEN = 2000;
const MAX_SDP_LEN = 20_000;
const MAX_CANDIDATE_LEN = 4_000;
// Fix P1.1e (ad hoc room invite boundary): an abuse-prevention cap on
// join's new `inviteeIds` field — not a call-size limit (mesh/SFU have
// their own, separate participant-count concerns, see
// media/mediaServerAdapter.ts) — just bounds how many call_invites rows a
// single join can bulk-create.
const MAX_INVITEE_IDS = 64;

/**
 * `envelope` carries an E2EE-encrypted chat payload (1:1 Double Ratchet,
 * Encryption Phase E2) — this server never decodes or interprets it, only
 * relays it, same "opaque blob" treatment as `encryptedBlob` in
 * groupKeySchemas.ts. It's a JSON object rather than a base64 string here
 * because that's the shape main-app's ChatThreadScreen actually sends, so
 * we validate "is a bounded-size JSON object" rather than a specific inner
 * shape this server has no business asserting.
 */
const MAX_ENVELOPE_BYTES = 16_000;
const encryptedEnvelopeSchema = z.record(z.string(), z.unknown()).refine((obj) => JSON.stringify(obj).length <= MAX_ENVELOPE_BYTES, {
  message: `envelope must be a JSON object no larger than ${MAX_ENVELOPE_BYTES} bytes`,
});

// Veil: destructive-timer messages. A generalization of the existing
// `viewOnce` boolean (see below) — a duration instead of a one-shot flag —
// living in the exact same two schemas viewOnce does (live-chat-message,
// live-chat-attachment). This server has no message persistence at all
// (every chat message is ephemeral relay-only), so there is nothing for it
// to enforce or sweep: `expiresInSeconds` is relayed opaquely, exactly like
// `viewOnce`, trusting the recipient's client to actually delete the
// message when the timer elapses. 24h (86,400s) is chosen as the upper
// bound because it comfortably covers every real disappearing-message
// duration precedent (Signal/WhatsApp/Telegram all offer presets well
// under 24h for their shortest tiers, and this repo's own `endsAt`
// (poll self-cleanup) and QR-pairing TTLs are both minutes-to-low-hours,
// not days) while still bounding the field against an absurd/malicious
// value (e.g. a year-long "timer") that would signal nothing meaningful to
// a client. `min(1)` (via `.positive()`) rejects 0 and negative values —
// a zero-or-negative timer isn't a duration, it's malformed input.
const MAX_EXPIRES_IN_SECONDS = 86_400;
const expiresInSecondsSchema = z.number().int().positive().max(MAX_EXPIRES_IN_SECONDS).optional();

/**
 * Fix (multi-device relay gap, found while adding live-chat-attachment/
 * message-read): main-app's `broadcastEncryptedEnvelope`
 * (ChatThreadScreen.tsx) sends ONE WS message PER TARGET DEVICE for every
 * encrypted send (live-chat-message, message-recall, message-edit,
 * view-once-opened, and now live-chat-attachment/message-read) — each
 * carrying `senderDeviceId` (which of the SENDER's devices encrypted this
 * envelope) and, when addressed to a specific device, `targetDeviceId`
 * (which of the RECIPIENT's devices this specific envelope's session was
 * encrypted for). This server has no server-side per-device delivery
 * concept (`broadcastToRoom` delivers to every room member regardless of
 * device) — the receiving client's `resolveIncomingEnvelope` is what
 * actually filters "is this envelope meant for my device" and "which
 * session decrypts it," entirely from these two fields. Previously NEITHER
 * field was declared in this file (Zod silently stripped them) NOR relayed
 * by server.ts's handlers, even though the client has sent them since
 * Phase 6 — meaning every multi-device recipient received every envelope
 * meant for every other one of the sender's/its own targets, with no way
 * to tell which one was actually theirs, and every self-sync copy fanned
 * out to a user's OTHER devices was indistinguishable from a genuine peer
 * message. Confirmed live-broken before this fix (not just from reading
 * code) — see CLAUDE.md's "multi-device envelope relay" section.
 * Deliberately NOT trusted for anything security-sensitive — same
 * "routing identity only, not an authorization boundary" treatment as
 * `join`'s own `deviceId` field (see DEVICE_ID_RE above); this server never
 * uses either field to decide access, only to echo them back on relay so
 * the receiving client can do its own filtering.
 */
const deviceRoutingFieldsSchema = {
  senderDeviceId: z.string().regex(DEVICE_ID_RE).optional(),
  targetDeviceId: z.string().regex(DEVICE_ID_RE).optional(),
  // SYS-B01: the same random id on every per-device copy of ONE send, so
  // the server counts the whole send once against the chat rate limit.
  fanoutId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional(),
};

/**
 * Notifications completeness pass (Part 3, new-message notifications):
 * this server's chat relay is a pure ROOM BROADCAST (broadcastToRoom
 * delivers to every current room member) — it has never had a concept of
 * "the recipient" as a specific userId distinct from "whoever else happens
 * to be in this room right now" (confirmed by grep before adding this:
 * no conversationId/recipientId field existed anywhere in this file). That
 * means there was previously no way for server.ts to know WHO to check
 * presence for / notify when the actual intended recipient isn't currently
 * a room member at all (i.e. genuinely offline, not just "in the room but
 * disconnected" — room membership itself requires an active connection).
 *
 * `recipientUserId` closes that gap for the 1:1 case, following the EXACT
 * same "routing identity only, never an authorization boundary" treatment
 * already established for `senderDeviceId`/`targetDeviceId` above and for
 * the pre-existing `targetId` field on offer/answer/ice-candidate: this
 * server never uses it to decide access or delivery (the message is still
 * broadcast to the whole room exactly as before) — it's consulted ONLY by
 * server.ts's new-message notification check, to know whose presence to
 * look up and who a fallback notification row should be addressed to. The
 * sender's client already knows exactly who it's sending a 1:1 message to
 * (same as it already knows who to address `targetDeviceId` to), so this
 * is a natural, low-cost addition, not new capability main-app has to
 * build from scratch. Optional and additive — a client that never sends
 * it (every current client, until main-app is updated) simply never gets
 * a new_message notification created for it; the message itself relays
 * exactly as before either way.
 */
const USER_ID_ROUTING_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const recipientRoutingFieldSchema = {
  recipientUserId: z.string().regex(USER_ID_ROUTING_RE).optional(),
};

export const roleSchema = z.enum(["normal", "streamer", "viewer"]).default("normal");

export const joinMessageSchema = z.object({
  type: z.literal("join"),
  roomId: z.string().regex(ROOM_ID_RE, "roomId contains invalid characters or is too long"),
  // Accepted-but-not-trusted: kept for backward compatibility with older
  // clients that still send these; the server ignores them for identity
  // purposes and uses the authenticated JWT user instead (see server.ts).
  userId: z.string().regex(USER_ID_RE).optional(),
  token: z.string().optional(),
  role: roleSchema.optional(),
  // Signaling Phase 6 (cross-device routing): which of this user's
  // registered devices (see keyRegistry.ts's /devices/register) this
  // connection represents, so room membership/relay can be scoped per
  // device instead of collapsing every connection for a user into one
  // slot. Optional for backward compatibility — see server.ts's
  // resolveDeviceId, which falls back to a per-user legacy default
  // (mirroring keyRegistry.ts's defaultDeviceId) when omitted, so old
  // clients that never send this keep their exact pre-Phase-6 behavior.
  deviceId: z.string().regex(DEVICE_ID_RE).optional(),
  // Signaling Phase 10: whether this client's WebRTC stack supports
  // Insertable Streams (RTCRtpScriptTransform / createEncodedStreams),
  // required for the mandatory frame-encryption layer on any SFU-routed
  // call (see media/mediaServerAdapter.ts's module doc comment and
  // CLAUDE.md's Phase 10 section). Optional on the WIRE for backward
  // compatibility with clients that predate this field — but see
  // server.ts's handleJoin, where a MISSING value is treated as `false`
  // (unsupported), not `true`: this is a fail-closed capability
  // declaration, not an opt-in flag, matching this phase's explicit
  // "mandatory, not optional" E2EE requirement. Irrelevant for mesh-routed
  // rooms (mesh calls are already genuinely end-to-end via DTLS-SRTP alone
  // — see Encryption Phase E4 — and never consult this field).
  supportsInsertableStreams: z.boolean().optional(),
  // Role-assignment-gap fix: a client's (specifically, whoever main-app's
  // startGroupCall flow calls join for) claim that it is the initiator of
  // an ad hoc call room and should be granted 'host' in `room_members` —
  // see server.ts's handleJoin and authorizationService.ts's
  // `ensureRoomMembership`. NOT trusted blindly: the server only honors
  // this if it's the first successful host-claim for this roomId, enforced
  // at the database level (partial unique index — see
  // migrations/1732000000000_room-members-one-host-per-room.cjs), so a
  // stale/duplicate/malicious `asHost: true` on a room that already has a
  // host (including every real `POST /streams` room, whose creator already
  // holds that slot before any join is possible) silently falls back to
  // 'member' rather than erroring or displacing the existing host. Optional
  // and defaults to no host claim, so omitting it is always safe.
  asHost: z.boolean().optional(),
  // Fix P1.1e (ad hoc room invite boundary, room-authorization/SFU
  // verification pass 2): userIds the joiner is declaring as invited to
  // this ad hoc call room. Consumed server-side ONLY when this join is
  // also the one that creates the room (see authorizationService.ts's
  // canJoinRoom doc comment) — sending this on any other join (an
  // existing room, a rejoin, a non-creator's first join) is simply
  // ignored, never trusted as a privilege escalation. Optional; omitting
  // it (every join before this fix) means no one but the creator can join
  // the room until a future join separately declares them, matching
  // `asHost`'s "optional, defaults to the pre-fix behavior" convention.
  inviteeIds: z.array(z.string().regex(USER_ID_RE)).max(MAX_INVITEE_IDS).optional(),
  /** Group calls: audio or video, so the people being rung see which. */
  callType: z.enum(["audio", "video"]).optional(),
});

export const leaveMessageSchema = z.object({
  type: z.literal("leave"),
});

const relayEnvelopeSchema = z.object({
  seq: z.number().int().finite(),
  timestamp: z.string(),
  targetId: z.string().regex(USER_ID_RE).optional(),
});

export const offerMessageSchema = relayEnvelopeSchema.extend({
  type: z.literal("offer"),
  sdp: z
    .object({
      type: z.string(),
      sdp: z.string().max(MAX_SDP_LEN),
    })
    .passthrough(),
});

export const answerMessageSchema = relayEnvelopeSchema.extend({
  type: z.literal("answer"),
  sdp: z
    .object({
      type: z.string(),
      sdp: z.string().max(MAX_SDP_LEN),
    })
    .passthrough(),
});

export const iceCandidateMessageSchema = relayEnvelopeSchema.extend({
  type: z.literal("ice-candidate"),
  candidate: z
    .object({
      candidate: z.string().max(MAX_CANDIDATE_LEN),
      sdpMid: z.string().nullable().optional(),
      sdpMLineIndex: z.number().int().nullable().optional(),
    })
    .passthrough(),
});

export const callDeclineMessageSchema = relayEnvelopeSchema.extend({
  type: z.literal("call-decline"),
});

export const hangupMessageSchema = relayEnvelopeSchema.extend({
  type: z.literal("hangup"),
});

// -----------------------------------------------------------------------------
// Signaling Phase 3a: call-lifecycle message types. Relayed through the
// EXACT SAME path as offer/answer/ice-candidate/hangup/call-decline
// (src/server.ts's handleRelay + RELAY_TYPES) — same seq/timestamp
// validation, same relay-to-target-or-broadcast behavior. No new relay
// mechanics were introduced; these are additional message SHAPES flowing
// through the existing, unmodified relay path.
// -----------------------------------------------------------------------------

const ICE_UFRAG_MAX_LEN = 256;
const ICE_PWD_MAX_LEN = 256;

/** Relayed like ice-candidate; carries the new ICE credentials for an in-progress ICE restart (no full call restart needed). */
export const iceRestartMessageSchema = relayEnvelopeSchema.extend({
  type: z.literal("ice-restart"),
  iceCredentials: z.object({
    ufrag: z.string().min(1).max(ICE_UFRAG_MAX_LEN),
    pwd: z.string().min(1).max(ICE_PWD_MAX_LEN),
  }),
});

/** Relayed like offer/answer; used for adding/removing tracks (e.g. starting screen share) without a full call restart. */
export const renegotiateOfferMessageSchema = relayEnvelopeSchema.extend({
  type: z.literal("renegotiate-offer"),
  sdp: z
    .object({
      type: z.string(),
      sdp: z.string().max(MAX_SDP_LEN),
    })
    .passthrough(),
});

export const renegotiateAnswerMessageSchema = relayEnvelopeSchema.extend({
  type: z.literal("renegotiate-answer"),
  sdp: z
    .object({
      type: z.string(),
      sdp: z.string().max(MAX_SDP_LEN),
    })
    .passthrough(),
});

/** Sent by an invitee already in another call; relayed to the caller. */
export const callBusyMessageSchema = relayEnvelopeSchema.extend({
  type: z.literal("call-busy"),
});

/**
 * Sent by a client after CALL_RING_TIMEOUT_MS with no answer; relayed to
 * notify the caller. Client-driven in this pass — this server does not
 * yet track pending-call state itself (see config.ts's
 * `callRingTimeoutMs` doc comment), so there's no server-side timer to
 * enforce here; this message type only carries the client's own
 * observation that its ring timed out.
 */
export const callTimeoutMessageSchema = relayEnvelopeSchema.extend({
  type: z.literal("call-timeout"),
  /** Audio or video, so the callee's missed-call notice can say which. */
  callType: z.enum(["audio", "video"]).optional(),
});

/** Caller cancels before the callee answers; relayed to the callee. */
export const callCancelMessageSchema = relayEnvelopeSchema.extend({
  type: z.literal("call-cancel"),
  callType: z.enum(["audio", "video"]).optional(),
});

/**
 * Covers TWO distinct wire shapes under one type:
 *  - group/plaintext chat (Phase 1): { type, text }
 *  - 1:1 encrypted chat (main-app's ChatThreadScreen, chat E2EE): {
 *    type, envelope, id, viewOnce, expiresInSeconds } — no "text" at all,
 *    since the plaintext never reaches this server.
 * At least one of text/envelope must be present; both optional fields are
 * declared explicitly (not via passthrough) so server.ts can safely relay
 * them — see handleLiveChatMessage's doc comment on why that matters.
 *
 * Veil: `viewOnce` and `expiresInSeconds` may BOTH be set on the same
 * message — deliberately NOT mutually exclusive. This server has no
 * semantic understanding of either flag (pure trust-relayed metadata, no
 * enforcement, no persistence to enforce against), so it isn't this
 * layer's place to guess which combinations "make sense" for main-app's
 * Veil UX. There's also a real, non-contradictory combined meaning: "only
 * viewable once, AND auto-expire even if the recipient never opens it" —
 * a timer that guards against a view-once message sitting unopened
 * forever. Rejecting the combination at the schema level would impose an
 * opinionated client-side UX policy this server can't evaluate the wisdom
 * of; the client decides how to interpret whichever flags are present.
 */
export const liveChatMessageSchema = z
  .object({
    type: z.literal("live-chat-message"),
    text: z.string().min(1).max(MAX_TEXT_LEN).optional(),
    envelope: encryptedEnvelopeSchema.optional(),
    id: z.string().regex(MESSAGE_ID_RE).optional(),
    viewOnce: z.boolean().optional(),
    expiresInSeconds: expiresInSecondsSchema,
    ...deviceRoutingFieldsSchema,
    ...recipientRoutingFieldSchema,
  })
  .refine((data) => data.text !== undefined || data.envelope !== undefined, {
    message: "live-chat-message requires either 'text' or 'envelope'",
  });

// -----------------------------------------------------------------------------
// 1:1 encrypted chat lifecycle events (main-app's ChatThreadScreen): recall
// an already-sent message, edit one, or notify the sender a view-once
// message was opened. Like host-lock-room/host-unlock-room, these are
// room-scoped broadcasts, not WebRTC relay state — no seq/timestamp
// envelope. `envelope` is the encrypted payload describing which message
// and what changed; this server relays it opaquely, same as
// live-chat-message's envelope.
// -----------------------------------------------------------------------------

export const messageRecallMessageSchema = z.object({
  type: z.literal("message-recall"),
  envelope: encryptedEnvelopeSchema,
  ...deviceRoutingFieldsSchema,
});

export const messageEditMessageSchema = z.object({
  type: z.literal("message-edit"),
  envelope: encryptedEnvelopeSchema,
  ...deviceRoutingFieldsSchema,
});

export const viewOnceOpenedMessageSchema = z.object({
  type: z.literal("view-once-opened"),
  envelope: encryptedEnvelopeSchema,
  ...deviceRoutingFieldsSchema,
});

// -----------------------------------------------------------------------------
// Fix: "live-chat-attachment" and "message-read" — main-app's
// ChatThreadScreen has sent both of these wire types since Phase 5/Phase 4e
// respectively (see fileEncryption.ts/sendAttachmentEnvelope and the
// read-receipt effect in ChatThreadScreen.tsx), but neither was ever added
// to this file — validateMessage() rejected both with "Unsupported or
// missing message type", silently breaking every voice note/image/video/
// file attachment and every read receipt in both 1:1 and group chat. Found
// live-broken, not assumed. See CLAUDE.md for the full writeup.
// -----------------------------------------------------------------------------

/**
 * Attachments have TWO wire shapes, exactly mirroring live-chat-message's
 * text/envelope split (see that schema's doc comment):
 *  - 1:1 (E2EE): `envelope` — an encrypted JSON blob wrapping
 *    `{kind: 'attachment', attachmentType, cdnUrl, fileKeyB64, fileIvB64,
 *    mimeType, ...}` (fileEncryption.ts's EncryptedFilePayload fields plus
 *    sendAttachmentEnvelope's metadata spread). This server never decrypts
 *    it, only relays it opaquely, same as every other envelope.
 *  - group chat: `payload` — the SAME shape, but PLAINTEXT (group Sender
 *    Keys aren't wired into main-app's chat screen yet, matching group
 *    TEXT's existing plaintext boundary — see messageSchemas.ts's
 *    liveChatMessageSchema doc comment and CLAUDE.md's Phase 5 section).
 * At least one of envelope/payload must be present. `payload` gets the SAME
 * byte cap as `envelope` (MAX_ENVELOPE_BYTES) — confirmed against
 * fileEncryption.ts before picking this bound: the payload only ever
 * carries a CDN pointer, a base64 AES-256 key (~44 chars) and IV (~16
 * chars), a mimeType, and small optional metadata (fileName/caption/
 * filter/duration) — never the file bytes themselves (WebCrypto's
 * ciphertext goes to the CDN over a separate upload, never through this
 * WS). 16,000 bytes is already generous for that shape and keeps this
 * server from having to reason about a second, different size limit.
 */
const attachmentPayloadSchema = z.record(z.string(), z.unknown()).refine((obj) => JSON.stringify(obj).length <= MAX_ENVELOPE_BYTES, {
  message: `payload must be a JSON object no larger than ${MAX_ENVELOPE_BYTES} bytes`,
});

export const liveChatAttachmentMessageSchema = z
  .object({
    type: z.literal("live-chat-attachment"),
    envelope: encryptedEnvelopeSchema.optional(),
    payload: attachmentPayloadSchema.optional(),
    id: z.string().regex(MESSAGE_ID_RE).optional(),
    viewOnce: z.boolean().optional(),
    // Veil: see liveChatMessageSchema's doc comment — same field, same
    // "not mutually exclusive with viewOnce" reasoning, applied here too.
    expiresInSeconds: expiresInSecondsSchema,
    /** Not a new message (e.g. an encrypted poll vote): no unread count, no notification. */
    silent: z.boolean().optional(),
    ...deviceRoutingFieldsSchema,
    ...recipientRoutingFieldSchema,
  })
  .refine((data) => data.envelope !== undefined || data.payload !== undefined, {
    message: "live-chat-attachment requires either 'envelope' or 'payload'",
  });

// -----------------------------------------------------------------------------
// Feature: content-share — sharing a Pulse post/Spark/Vibe directly into a
// chat thread (main-app's PulseSendSheet "Send in Connect" flow). Same
// envelope-vs-plaintext (1:1 vs group) split as live-chat-attachment (see
// that schema's doc comment): 1:1 chat gets `envelope` — a REAL, opaque,
// E2EE Double Ratchet payload wrapping `{contentType, contentId, snapshot}`
// client-side; this server never sees which post was shared, same
// confidentiality as every other 1:1 chat action. Group chat gets
// `contentType`/`contentId`/`snapshot` as PLAINTEXT top-level fields,
// matching group TEXT's existing plaintext boundary (Sender Keys aren't
// wired into main-app's chat screen yet — see liveChatMessageSchema's doc
// comment above). Unlike live-chat-attachment's fully-opaque `payload` blob
// (which has to accommodate several different attachment shapes with
// different fields), content-share has exactly one wire shape, so the
// group/plaintext path is validated structurally (contentType is a real
// enum, not swallowed into an opaque JSON record) rather than treated as an
// opaque blob — this is what lets the server reject an invalid contentType
// outright for the group path, the same way it already does for other
// structured plaintext fields (e.g. message-reaction-added's group
// messageId/emoji). A snapshot (denormalized caption/thumbnail/author
// display name) rides alongside the bare id for the same reason
// live-chat-attachment's payloads do — this server has no user-profile/
// display-name store, and the recipient shouldn't need a second round-trip
// just to render a preview bubble.
// -----------------------------------------------------------------------------

const CONTENT_SHARE_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

const contentShareContentTypeSchema = z.enum(["pulse_post", "spark", "vibe"]);

// Smaller than MAX_ENVELOPE_BYTES — a snapshot is only ever a caption,
// thumbnail URL, and author display name (small denormalized preview
// fields), never file bytes or a full post body.
const MAX_CONTENT_SHARE_SNAPSHOT_BYTES = 4_000;
const contentShareSnapshotSchema = z
  .record(z.string(), z.unknown())
  .refine((obj) => JSON.stringify(obj).length <= MAX_CONTENT_SHARE_SNAPSHOT_BYTES, {
    message: `snapshot must be a JSON object no larger than ${MAX_CONTENT_SHARE_SNAPSHOT_BYTES} bytes`,
  });

export const contentShareMessageSchema = z
  .object({
    type: z.literal("content-share"),
    // 1:1 (E2EE): opaque, encrypted Double Ratchet payload — this server
    // never decodes it, only relays it, same treatment as every other
    // envelope in this file.
    envelope: encryptedEnvelopeSchema.optional(),
    // group (plaintext, matching group TEXT's own current plaintext
    // boundary — see the module-section doc comment above).
    contentType: contentShareContentTypeSchema.optional(),
    contentId: z.string().regex(CONTENT_SHARE_ID_RE).optional(),
    snapshot: contentShareSnapshotSchema.optional(),
    id: z.string().regex(MESSAGE_ID_RE).optional(),
    ...deviceRoutingFieldsSchema,
  })
  .refine(
    (data) => data.envelope !== undefined || (data.contentType !== undefined && data.contentId !== undefined),
    {
      message:
        "content-share requires either 'envelope' (1:1, E2EE) or both 'contentType' and 'contentId' (group, plaintext)",
    },
  );

/**
 * Read receipts: 1:1-only on the wire today — main-app's
 * `broadcastEncryptedEnvelope` (the only sender of this type) no-ops for
 * group chats (`if (isGroupChat) return false;`), so `envelope` is always
 * required here, unlike live-chat-attachment's dual shape. This server has
 * no privacy-toggle logic of its own to apply: main-app's read-receipts
 * on/off setting (global + per-chat override, `readReceiptSettings.ts`)
 * gates entirely client-side — whether to SEND a receipt at all, and
 * whether to APPLY one received from the peer — since the server never
 * sees the decrypted `{messageId, readAt}` payload inside `envelope` to
 * begin with. Confirmed by grep before writing this: zero read-receipt
 * concept exists anywhere server-side, so there is nothing for this schema
 * or its handler to gate beyond opaque relay, same as message-recall/
 * message-edit/view-once-opened.
 */
export const messageReadMessageSchema = z.object({
  type: z.literal("message-read"),
  envelope: encryptedEnvelopeSchema,
  ...deviceRoutingFieldsSchema,
});

export const reactionMessageSchema = z.object({
  type: z.literal("reaction"),
  emoji: z.string().min(1).max(32),
});

// -----------------------------------------------------------------------------
// Feature: per-message reactions (e.g. tapping an emoji on a specific chat
// bubble, WhatsApp/Telegram-style) — distinct from the plain "reaction" type
// above, which is a room-wide broadcast with no messageId at all and is
// architecturally incapable of targeting one specific message (confirmed in
// the scoping pass for this feature). Two types, add/remove, rather than a
// single toggle — matches this file's existing approve/reject-pair
// convention (guest-approve/guest-reject, qr-pairing-approve/reject) better
// than inventing a boolean-flag toggle shape.
//
// E2EE-vs-plaintext decision (deliberate, per-chat-type SPLIT, not a single
// blanket choice — see CLAUDE.md's "Feature: per-message reactions" section
// for the full writeup): a reaction is encrypted using the SAME mechanism as
// the message it reacts to, exactly mirroring live-chat-message's own
// text/envelope split:
//  - 1:1 chat: `envelope` — a REAL, opaque, E2EE Double Ratchet payload
//    (same treatment as message-recall/message-edit/view-once-opened's
//    envelope), containing messageId/emoji/action encoded and encrypted
//    client-side. This server never sees which message was reacted to or
//    with what emoji for a 1:1 chat — genuine E2EE, matching the
//    confidentiality of the text message being reacted to.
//  - group chat: `messageId` + `emoji` — PLAINTEXT top-level fields,
//    because group chat TEXT ITSELF is plaintext today (Sender Keys are
//    not yet wired into main-app's chat screen — see
//    liveChatMessageSchema's doc comment above). Encrypting ONLY the
//    reaction while the message it reacts to stays in plaintext would
//    create a false impression of protection with no real confidentiality
//    benefit (this server — or anyone who can already read the plaintext
//    message — would still trivially know which message a `messageId`
//    refers to), so this deliberately does NOT do that. This is the SAME
//    boundary live-chat-message/live-chat-attachment already draw between
//    1:1 and group chat, not a new inconsistency introduced by this
//    feature — it's a known, separate, already-tracked gap (group Sender
//    Keys), not something this feature set out to fix.
// At least one of `envelope` or `messageId`+`emoji` is required — a client
// picks the shape based on which kind of chat it's sending into, same as
// it already does for live-chat-message's text-vs-envelope choice.
// -----------------------------------------------------------------------------

const messageReactionFieldsSchema = {
  // 1:1 (E2EE): opaque, encrypted Double Ratchet payload — this server
  // never decodes it, only relays it, same treatment as message-recall/
  // message-edit/view-once-opened's envelope.
  envelope: encryptedEnvelopeSchema.optional(),
  // group (plaintext, matching group TEXT's own current plaintext
  // boundary — see the module-section doc comment above for why this is
  // NOT encrypted while the message it reacts to isn't either).
  messageId: z.string().regex(MESSAGE_ID_RE).optional(),
  emoji: z.string().min(1).max(32).optional(),
  ...deviceRoutingFieldsSchema,
};

const messageReactionRefinement = (data: { envelope?: unknown; messageId?: string; emoji?: string }) =>
  data.envelope !== undefined || (data.messageId !== undefined && data.emoji !== undefined);
const messageReactionRefinementMessage = "requires either 'envelope' (1:1, E2EE) or both 'messageId' and 'emoji' (group, plaintext)";

/** Broadcast as "message-reaction-added" (server.ts's handleMessageReactionAdded) to the room. No host/moderator check — any already-joined room member may react to any message, same posture as "reaction"/poll-vote/task-toggle. See the module-section doc comment above for the 1:1-envelope-vs-group-plaintext split. */
export const messageReactionAddedMessageSchema = z
  .object({
    type: z.literal("message-reaction-added"),
    ...messageReactionFieldsSchema,
  })
  .refine(messageReactionRefinement, { message: `message-reaction-added ${messageReactionRefinementMessage}` });

/** Broadcast as "message-reaction-removed" (server.ts's handleMessageReactionRemoved). Same authorization posture and envelope-vs-plaintext split as message-reaction-added above — no ownership check on WHICH reaction is being removed (a client removes its own emoji off a message by re-sending the same shape it added; this server doesn't track per-user reaction state to enforce "you can only remove your own," matching the equally stateless poll-vote/reaction-burst precedent). */
export const messageReactionRemovedMessageSchema = z
  .object({
    type: z.literal("message-reaction-removed"),
    ...messageReactionFieldsSchema,
  })
  .refine(messageReactionRefinement, { message: `message-reaction-removed ${messageReactionRefinementMessage}` });

// -----------------------------------------------------------------------------
// Group messages, Part 2: "group-envelopes" — the ONLY way chat content moves
// in a real group room ("gconv-…"). One frame carries one end-to-end
// encrypted copy per recipient DEVICE (each made with that device's own
// Double Ratchet session); this server never sees what kind of message it
// is (text, photo, reaction, recall, edit…) — that's inside the ciphertext.
// It only routes each copy to the connections of `targetUserId`.
// A big group's message is split by the sender into several frames.
// -----------------------------------------------------------------------------
export const MAX_GROUP_ENVELOPES_PER_FRAME = 64;
export const groupEnvelopesMessageSchema = z.object({
  type: z.literal("group-envelopes"),
  senderDeviceId: z.string().regex(DEVICE_ID_RE),
  /** Not a new message (reaction, edit, read receipt, poll vote…): kept for offline devices, not counted as unread. */
  silent: z.boolean().optional(),
  /**
   * Round 1 (CON-I27): who this message @mentions (user ids only; the text
   * stays encrypted). Used to show an @ on their chat list and to tell them.
   */
  mentions: z.array(z.string().regex(USER_ID_RE)).max(50).optional(),
  envelopes: z
    .array(
      z.object({
        targetUserId: z.string().regex(USER_ID_RE),
        targetDeviceId: z.string().regex(DEVICE_ID_RE),
        envelope: encryptedEnvelopeSchema,
      }),
    )
    .min(1)
    .max(MAX_GROUP_ENVELOPES_PER_FRAME),
});

/**
 * History sync: one of this account's devices sends (part of) a chat's
 * history to ANOTHER of this account's own devices, end-to-end encrypted
 * with that device's session. Relayed / kept only for the sender's own
 * devices — never anyone else.
 */
export const historySyncMessageSchema = z.object({
  type: z.literal("history-sync"),
  envelope: encryptedEnvelopeSchema,
  senderDeviceId: z.string().regex(DEVICE_ID_RE),
  targetDeviceId: z.string().regex(DEVICE_ID_RE),
});

export const heartbeatMessageSchema = z.object({
  type: z.literal("heartbeat"),
});

// Signaling Phase 2: explicit client-requested presence change. Only
// "busy"/"away" are client-settable — "online"/"in_call"/"offline" are all
// server-driven (see src/redis/presence.ts) and never accepted on the
// wire.
export const presenceUpdateMessageSchema = z.object({
  type: z.literal("presence-update"),
  status: z.enum(["busy", "away"]),
});

// -----------------------------------------------------------------------------
// Signaling Phase 3b: host/moderator-only room-control actions. Not part
// of the WebRTC signaling relay envelope (no seq/timestamp — these aren't
// replay-sensitive session state the way offer/answer/ICE are); authorized
// via src/services/authorizationService.ts's host/moderator role checks in
// server.ts, not by the generic handleRelay path.
// -----------------------------------------------------------------------------

export const hostMuteParticipantMessageSchema = z.object({
  type: z.literal("host-mute-participant"),
  targetId: z.string().regex(USER_ID_RE),
  muted: z.boolean(),
});

export const hostRemoveParticipantMessageSchema = z.object({
  type: z.literal("host-remove-participant"),
  targetId: z.string().regex(USER_ID_RE),
});

export const hostLockRoomMessageSchema = z.object({
  type: z.literal("host-lock-room"),
});

export const hostUnlockRoomMessageSchema = z.object({
  type: z.literal("host-unlock-room"),
});

// -----------------------------------------------------------------------------
// Signaling Phase 4: stream lifecycle, chat/reactions, guest flow.
//
// Like the Phase 3b host-* actions above, none of these carry a
// seq/timestamp relay envelope — they're room-scoped actions and
// broadcasts, not replay-sensitive WebRTC session state.
// -----------------------------------------------------------------------------

/**
 * Like "live-chat-message" (Phase 1), plus an optional client-supplied
 * `messageId` so a later "pin-message" can reference it — the server
 * generates one if omitted (see server.ts's handleStreamChatMessage),
 * exactly as it already stamps `timestamp` server-side for
 * "live-chat-message" rather than trusting a client-supplied one.
 */
export const streamChatMessageSchema = z.object({
  type: z.literal("stream-chat-message"),
  text: z.string().min(1).max(MAX_TEXT_LEN),
  messageId: z.string().regex(MESSAGE_ID_RE).optional(),
});

/** Host/co-host/moderator-only (src/services/streamAuthorizationService.ts's canManageStreamChat). */
export const pinMessageSchema = z.object({
  type: z.literal("pin-message"),
  messageId: z.string().regex(MESSAGE_ID_RE),
});

export const unpinMessageSchema = z.object({
  type: z.literal("unpin-message"),
});

/** Host/co-host/moderator-only; rejected server-side above config.chatSlowModeMaxSeconds. */
export const setSlowModeMessageSchema = z.object({
  type: z.literal("set-slow-mode"),
  seconds: z.number().int().min(0),
});

/**
 * Ephemeral and NOT persisted anywhere — the server aggregates these
 * server-side over a short window (config.reactionAggregationWindowMs)
 * and broadcasts per-emoji COUNTS, never the individual event (see
 * server.ts's handleReactionBurst) — this is the actual wire shape a
 * client SENDS; what every client RECEIVES is a distinct
 * "reaction-burst-update" broadcast (not client-originated, so it has no
 * schema here — see server.ts).
 */
export const reactionBurstMessageSchema = z.object({
  type: z.literal("reaction-burst"),
  emoji: z.string().min(1).max(32),
});

/** Viewer requests to come on-stage. */
export const guestRequestMessageSchema = z.object({
  type: z.literal("guest-request"),
});

/**
 * Host/co-host/moderator-only; promotes the requester's Role from "viewer"
 * to "streamer". Names the request by the `requestId` the host got in
 * "guest-request-received", never by the viewer's account id.
 */
export const guestApproveMessageSchema = z.object({
  type: z.literal("guest-approve"),
  requestId: z.string().uuid(),
});

export const guestRejectMessageSchema = z.object({
  type: z.literal("guest-reject"),
  requestId: z.string().uuid(),
});

/**
 * Explicit reconnect for a viewer/host resuming an existing stream
 * session — see server.ts's handleRejoinStream doc comment for exactly
 * how this differs from a plain "join" (it doesn't, much — added mainly
 * so a reconnecting client can express INTENT distinctly in logs/metrics,
 * and so a future phase has a seam to add reconnect-specific behavior
 * without overloading "join").
 */
export const rejoinStreamMessageSchema = z.object({
  type: z.literal("rejoin-stream"),
  roomId: z.string().regex(ROOM_ID_RE),
});

// -----------------------------------------------------------------------------
// Signaling Phase 11: remaining call/stream extras — raise-hand and live
// stream polls. Like the Phase 3b/4 room-control actions above, neither
// carries a seq/timestamp relay envelope (not replay-sensitive WebRTC
// session state) — both are room-scoped actions/broadcasts over the SAME
// WS relay layer every other room-scoped message already uses, so they
// work identically regardless of whether the room is mesh- or SFU-routed
// (Phase 10's topology split only affects the MEDIA path, never this
// signaling connection — see CLAUDE.md's Phase 10 section).
//
// Gesture/emoji reactions during calls: NOT a new message type. The
// existing plain "reaction" schema above (Phase 1) is already fully
// generic — no stream-only gating exists anywhere in its handler
// (server.ts's handleReaction) — so it already works, unmodified, in
// 1:1/group call rooms today. Building a second, near-identical type here
// would just be a duplicate wire contract for main-app to pick between;
// see CLAUDE.md's Phase 11 section for this finding stated explicitly.
// -----------------------------------------------------------------------------

/** Simple toggle; broadcast as "raise-hand-update" (server.ts's handleRaiseHand) to every room member, sender included (see that handler's doc comment on why). */
export const raiseHandMessageSchema = z.object({
  type: z.literal("raise-hand"),
  raised: z.boolean(),
});

/** CALL-B09: "my mic is muted / my camera is off", broadcast as "media-state-update" so the other side can show it on their tile. */
export const mediaStateMessageSchema = z.object({
  type: z.literal("media-state"),
  muted: z.boolean(),
  cameraOff: z.boolean(),
});

/** Identity/Privacy fix — real "typing…" indicator. Relayed as "typing-update" to everyone else in the chat room (never echoed back to the sender's own connection). The phone only sends it when the person has Typing Indicators turned on. */
export const typingMessageSchema = z.object({
  type: z.literal("typing"),
  isTyping: z.boolean(),
});

const MAX_POLL_OPTIONS = 10;
const MIN_POLL_OPTIONS = 2;
const MAX_POLL_OPTION_TEXT_LEN = 200;

/**
 * An option as SUBMITTED when starting a poll — no `votes` field: a new
 * poll always starts with zero votes on every option, and accepting a
 * client-supplied `votes` array here would let a malicious client seed
 * fake votes into its own poll. The broadcast shape ("poll-started", see
 * server.ts) adds `votes: []` server-side to match main-app's existing
 * PollMessage option shape (`{id, text, votes: string[]}`) — see that
 * handler's doc comment.
 */
const pollOptionInputSchema = z.object({
  id: z.string().regex(POLL_OPTION_ID_RE),
  text: z.string().min(1).max(MAX_POLL_OPTION_TEXT_LEN),
});

/**
 * Starts a new poll; broadcast as "poll-started" (server.ts's
 * handlePollStart) using main-app's existing PollMessage shape (question,
 * options, multiSelect, endsAt — see types.ts) as the data-shape
 * convention, even though this is a new, separate transport path from the
 * existing unnetworked chat/group-info/Pulse poll UIs. `endsAt` is
 * CLIENT-ADVISORY only, same pattern as `call-timeout`'s
 * `CALL_RING_TIMEOUT_MS` (see that schema's doc comment above) — this
 * server doesn't run a background timer to auto-end a poll at `endsAt`;
 * a host must send "poll-end" (or the poll self-cleans via Redis TTL —
 * see server.ts). No host/moderator check — same authorization posture
 * as task-create/task-toggle/task-delete below: any already-joined room
 * member (`getClientInfo(socket)` succeeding) may start a poll. NOT
 * gated by `canManageStreamChat` (unlike pin-message/set-slow-mode) —
 * that check was tried first and found to only let whichever one
 * participant happened to win an ad hoc room's host-assignment race
 * actually start a poll, silently rejecting every other real
 * participant in a normal 1:1/group call; see CLAUDE.md's "Fix:
 * poll-authorization gap" section.
 */
export const pollStartMessageSchema = z
  .object({
    type: z.literal("poll-start"),
    question: z.string().min(1).max(MAX_TEXT_LEN),
    options: z.array(pollOptionInputSchema).min(MIN_POLL_OPTIONS).max(MAX_POLL_OPTIONS),
    multiSelect: z.boolean().optional(),
    endsAt: z.string().optional(),
  })
  .refine((data) => new Set(data.options.map((o) => o.id)).size === data.options.length, {
    message: "poll option ids must be unique",
  });

/** Casts (or changes) this user's vote; broadcast as "poll-vote-update" (server.ts's handlePollVote) with the poll's current per-option vote tallies. Any room member may vote — no host/moderator check, same as "reaction". */
export const pollVoteMessageSchema = z.object({
  type: z.literal("poll-vote"),
  pollId: z.string().regex(POLL_ID_RE),
  optionId: z.string().regex(POLL_OPTION_ID_RE),
});

/** Ends the active poll early; broadcast as "poll-ended" (server.ts's handlePollEnd) with final tallies. No host/moderator check, same as poll-start above. */
export const pollEndMessageSchema = z.object({
  type: z.literal("poll-end"),
  pollId: z.string().regex(POLL_ID_RE),
});

// -----------------------------------------------------------------------------
// Phase 12 (main-app Universal Collaboration Room): a lightweight shared
// task/checklist for a group call or ad hoc collab room. Deliberately NOT
// gated by canManageStreamChat — a checklist isn't a moderation action.
// Authorization posture matches "reaction"/"raise-hand" (and, since the
// "Fix: poll-authorization gap" CLAUDE.md section, poll-start/poll-end
// too): any room member (getClientInfo(socket) succeeding, i.e. already
// joined) may create, toggle, or delete any task — same trust model as a
// shared doc, not a permissioned one.
// -----------------------------------------------------------------------------
const TASK_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const MAX_TASK_TEXT_LEN = 500;

/** Creates a task; broadcast as "task-created" (server.ts's handleTaskCreate) to every room member. `assigneeId`, if present, is opaque to this server — just echoed back on broadcast, same treatment as poll option text. */
export const taskCreateMessageSchema = z.object({
  type: z.literal("task-create"),
  text: z.string().min(1).max(MAX_TASK_TEXT_LEN),
  assigneeId: z.string().regex(USER_ID_RE).optional(),
});

/** Toggles a task's completed state; broadcast as "task-updated" (server.ts's handleTaskToggle). No host check — any room member may toggle any task, same posture as poll-vote. */
export const taskToggleMessageSchema = z.object({
  type: z.literal("task-toggle"),
  taskId: z.string().regex(TASK_ID_RE),
  completed: z.boolean(),
});

/** Deletes a task; broadcast as "task-deleted" (server.ts's handleTaskDelete). No host check, same posture as the other two task message types. */
export const taskDeleteMessageSchema = z.object({
  type: z.literal("task-delete"),
  taskId: z.string().regex(TASK_ID_RE),
});

// -----------------------------------------------------------------------------
// Phase 8 part 3: QR login pairing (Device A's side only — see
// src/redis/qrPairing.ts's module doc comment for the full state machine
// and src/qrPairingRegistry.ts for Device B's REST-only counterpart, since
// Device B has no JWT and can't hold a WS connection here at all). None of
// these carry a seq/timestamp relay envelope — not WebRTC session state —
// and none are room-scoped either (QR pairing has nothing to do with a
// call/stream room, unlike every other message type in this file).
// -----------------------------------------------------------------------------

const QR_PAIRING_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
// Same bound as encryptedEnvelopeSchema above — WebAuthn creation-options
// blobs are typically a few KB; this server never parses them, only relays
// them opaquely (see qrPairing.ts).
const MAX_QR_PAIRING_BLOB_BYTES = 16_000;

const qrPairingBlobSchema = z.record(z.string(), z.unknown()).refine((obj) => JSON.stringify(obj).length <= MAX_QR_PAIRING_BLOB_BYTES, {
  message: `must be a JSON object no larger than ${MAX_QR_PAIRING_BLOB_BYTES} bytes`,
});

/** Requests a new pairing token/QR payload. No fields beyond type — see server.ts's handleQrPairingStart for the generated pairingId/pairingToken/expiresAt returned via "qr-pairing-created". */
export const qrPairingStartMessageSchema = z.object({
  type: z.literal("qr-pairing-start"),
});

/** Only valid once Device B has scanned (state "scanned") — see qrPairing.ts's approvePairing. */
export const qrPairingApproveMessageSchema = z.object({
  type: z.literal("qr-pairing-approve"),
  pairingId: z.string().regex(QR_PAIRING_ID_RE),
});

export const qrPairingRejectMessageSchema = z.object({
  type: z.literal("qr-pairing-reject"),
  pairingId: z.string().regex(QR_PAIRING_ID_RE),
});

/** Carries Cognito's StartWebAuthnRegistration response (an opaque PublicKeyCredentialCreationOptions-shaped blob) from Device A to Device B, relayed via src/redis/qrPairing.ts — this server never parses it. */
export const qrPairingRegistrationOptionsMessageSchema = z.object({
  type: z.literal("qr-pairing-registration-options"),
  pairingId: z.string().regex(QR_PAIRING_ID_RE),
  creationOptions: qrPairingBlobSchema,
});

/** Device A's own CompleteWebAuthnRegistration call succeeded. */
export const qrPairingRegistrationCompleteMessageSchema = z.object({
  type: z.literal("qr-pairing-registration-complete"),
  pairingId: z.string().regex(QR_PAIRING_ID_RE),
});

/** Device A's own CompleteWebAuthnRegistration call failed client-side — surfaces a clean terminal state to Device B rather than leaving it to time out. */
export const qrPairingRegistrationFailedMessageSchema = z.object({
  type: z.literal("qr-pairing-registration-failed"),
  pairingId: z.string().regex(QR_PAIRING_ID_RE),
  reason: z.string().max(256).optional(),
});

// -----------------------------------------------------------------------------
// Phase 16: worlds voice rooms. Three new message types — the rest of this
// feature reuses EXISTING message types unmodified against a world-voice
// roomId: "raise-hand" (Phase 11, server.ts's handleRaiseHand additionally
// persists into voiceRoomState.ts's Redis SET for a world-voice room, but
// the WIRE SHAPE is unchanged) and "host-lock-room"/"host-unlock-room"/
// "host-mute-participant" (Phase 3b — their authorization
// (isHostOrModerator) now also honors a world owner/admin override for a
// world-voice roomId, decision #1, but their wire shape and handlers are
// otherwise untouched — see authorizationService.ts).
//
// All three carry `targetId`, matching this file's existing
// guest-approve/guest-reject/host-mute-participant convention, and are
// authorized via authorizationService.ts's canTransferVoiceRoomHost
// (server.ts) — "caller is this room's current host OR a world owner/admin
// for this world" (decision #1) — never room_members.role alone.
// -----------------------------------------------------------------------------

/** Promotes targetId (a listener with, typically, a raised hand) to speaker — server.ts's handleVoiceRoomApproveSpeaker. */
export const voiceRoomApproveSpeakerMessageSchema = z.object({
  type: z.literal("voice-room-approve-speaker"),
  targetId: z.string().regex(USER_ID_RE),
});

/** Demotes targetId (a current speaker) back to listener. */
export const voiceRoomDemoteSpeakerMessageSchema = z.object({
  type: z.literal("voice-room-demote-speaker"),
  targetId: z.string().regex(USER_ID_RE),
});

/** Makes targetId this room's host, demoting whoever currently holds it — see authorizationService.ts's transferRoomHost. targetId must already be a participant in this room (see that function's doc comment for why). */
export const voiceRoomTransferHostMessageSchema = z.object({
  type: z.literal("voice-room-transfer-host"),
  targetId: z.string().regex(USER_ID_RE),
});

/**
 * Fix 2: "qr-pairing-expired" — pushed to Device A's connection
 * (`{ type: "qr-pairing-expired", pairingId }`) when the pairing's Redis
 * key passively expires with no explicit approve/reject/complete/fail from
 * anyone (src/redis/qrPairing.ts's expired-keyevent handler). Like
 * "qr-pairing-created"/"qr-pairing-scanned"/"qr-pairing-attestation-ready"
 * above (see server.ts/qrPairing.ts), this is SERVER-ORIGINATED ONLY —
 * Device A never sends this type, so (matching this file's own
 * "media-routing-plan" convention — see mediaServerAdapter.ts) it has no
 * entry in `schemasByType`/`KNOWN_MESSAGE_TYPES` below and no
 * wsRateLimiter.ts rate-limit entry: both of those gate INBOUND
 * client-sent messages, and there is nothing inbound to gate here.
 */

const schemasByType = {
  join: joinMessageSchema,
  leave: leaveMessageSchema,
  offer: offerMessageSchema,
  answer: answerMessageSchema,
  "ice-candidate": iceCandidateMessageSchema,
  "call-decline": callDeclineMessageSchema,
  hangup: hangupMessageSchema,
  "ice-restart": iceRestartMessageSchema,
  "renegotiate-offer": renegotiateOfferMessageSchema,
  "renegotiate-answer": renegotiateAnswerMessageSchema,
  "call-busy": callBusyMessageSchema,
  "call-timeout": callTimeoutMessageSchema,
  "call-cancel": callCancelMessageSchema,
  "live-chat-message": liveChatMessageSchema,
  "message-recall": messageRecallMessageSchema,
  "message-edit": messageEditMessageSchema,
  "view-once-opened": viewOnceOpenedMessageSchema,
  "live-chat-attachment": liveChatAttachmentMessageSchema,
  "content-share": contentShareMessageSchema,
  "message-read": messageReadMessageSchema,
  reaction: reactionMessageSchema,
  "message-reaction-added": messageReactionAddedMessageSchema,
  "message-reaction-removed": messageReactionRemovedMessageSchema,
  "group-envelopes": groupEnvelopesMessageSchema,
  "history-sync": historySyncMessageSchema,
  heartbeat: heartbeatMessageSchema,
  "presence-update": presenceUpdateMessageSchema,
  "host-mute-participant": hostMuteParticipantMessageSchema,
  "host-remove-participant": hostRemoveParticipantMessageSchema,
  "host-lock-room": hostLockRoomMessageSchema,
  "host-unlock-room": hostUnlockRoomMessageSchema,
  "stream-chat-message": streamChatMessageSchema,
  "pin-message": pinMessageSchema,
  "unpin-message": unpinMessageSchema,
  "set-slow-mode": setSlowModeMessageSchema,
  "reaction-burst": reactionBurstMessageSchema,
  "guest-request": guestRequestMessageSchema,
  "guest-approve": guestApproveMessageSchema,
  "guest-reject": guestRejectMessageSchema,
  "rejoin-stream": rejoinStreamMessageSchema,
  "raise-hand": raiseHandMessageSchema,
  "media-state": mediaStateMessageSchema,
  typing: typingMessageSchema,
  "poll-start": pollStartMessageSchema,
  "poll-vote": pollVoteMessageSchema,
  "poll-end": pollEndMessageSchema,
  "task-create": taskCreateMessageSchema,
  "task-toggle": taskToggleMessageSchema,
  "task-delete": taskDeleteMessageSchema,
  "qr-pairing-start": qrPairingStartMessageSchema,
  "qr-pairing-approve": qrPairingApproveMessageSchema,
  "qr-pairing-reject": qrPairingRejectMessageSchema,
  "qr-pairing-registration-options": qrPairingRegistrationOptionsMessageSchema,
  "qr-pairing-registration-complete": qrPairingRegistrationCompleteMessageSchema,
  "qr-pairing-registration-failed": qrPairingRegistrationFailedMessageSchema,
  "voice-room-approve-speaker": voiceRoomApproveSpeakerMessageSchema,
  "voice-room-demote-speaker": voiceRoomDemoteSpeakerMessageSchema,
  "voice-room-transfer-host": voiceRoomTransferHostMessageSchema,
} as const;

export type KnownMessageType = keyof typeof schemasByType;

export const KNOWN_MESSAGE_TYPES: ReadonlySet<string> = new Set(Object.keys(schemasByType));

export type ValidationResult<T> = { ok: true; data: T } | { ok: false; error: string };

/**
 * Validates a raw parsed-JSON message against the schema for its declared
 * `type`. Returns a discriminated result instead of throwing, so callers
 * (server.ts) can centralize how validation failures are reported back to
 * the client without a try/catch at every call site.
 */
export function validateMessage(raw: unknown): ValidationResult<z.infer<(typeof schemasByType)[KnownMessageType]>> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, error: "Message must be a JSON object." };
  }

  const type = (raw as { type?: unknown }).type;
  if (typeof type !== "string" || !KNOWN_MESSAGE_TYPES.has(type)) {
    return { ok: false, error: `Unsupported or missing message type: ${String(type)}` };
  }

  const schema = schemasByType[type as KnownMessageType];
  const result = schema.safeParse(raw);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    return { ok: false, error: firstIssue ? `${firstIssue.path.join(".") || "message"}: ${firstIssue.message}` : "Invalid message." };
  }

  return { ok: true, data: result.data };
}
