// -----------------------------------------------------------------------------
// Per-message-type WebSocket rate limiting.
//
// Each (userId, messageType) pair gets its own token bucket, sized per
// config.wsRateLimits (env-driven — see config.ts / .env.example). This is
// deliberately separate from the connect-flood limiter (see
// ws/authenticateUpgrade.ts), which is keyed by IP and applies before
// authentication even happens — each uses its own `TokenBucketRateLimiter`
// keyPrefix so they never share Redis keys.
//
// Phase 6c: the underlying TokenBucketRateLimiter is now Redis-backed, so
// `allow`/`clearUser` are async — the per-(userId,type) limit is shared and
// enforced correctly across every ECS instance, not just this process.
// -----------------------------------------------------------------------------

import { config, type WsRateLimitConfig } from "../config.js";
import { TokenBucketRateLimiter } from "./tokenBucket.js";
import { redis } from "../redis/client.js";

/** SYS-B01: copies of one send counted as one, for this long. */
const FANOUT_WINDOW_MS = 30_000;
/** Ceiling on copies of one send: two people's devices at the 100-device cap each. */
export const MAX_FANOUT_COPIES = 200;
import type { KnownMessageType } from "../validators/messageSchemas.js";

const TYPE_TO_RULE_KEY: Partial<Record<KnownMessageType, keyof WsRateLimitConfig>> = {
  join: "join",
  offer: "offer",
  answer: "answer",
  "ice-candidate": "candidate",
  "live-chat-message": "chat",
  // 1:1 encrypted chat lifecycle events — same bucket as
  // "live-chat-message" since they're user-triggered chat actions with
  // the same abuse profile (spammable by a buggy/malicious client).
  "message-recall": "chat",
  "message-edit": "chat",
  "view-once-opened": "chat",
  // Fix: "live-chat-attachment"/"message-read" were previously unrecognized
  // message types (rejected before validateMessage even reached this map) —
  // now added to the same "chat" bucket as every other 1:1 encrypted chat
  // action above, same abuse-profile reasoning.
  "live-chat-attachment": "chat",
  // Feature: content-share reuses the same "chat" bucket — same abuse
  // profile as every other user-triggered 1:1/group chat action above.
  "content-share": "chat",
  // Fix round 11 (CALL-B07): own bucket, so receipts sent on opening a
  // chat never use up the bucket that real messages need.
  "message-read": "receipt",
  reaction: "reaction",
  // Feature: per-message reactions — high-frequency by nature (a user can
  // tap/untap several emoji across several messages in quick succession),
  // same abuse profile as the room-broadcast "reaction" bucket above, not
  // the much lower create/delete-style "task" bucket (those do a
  // persisted Redis write; these don't persist anything server-side at
  // all — pure ephemeral relay, same as "reaction" itself).
  "message-reaction-added": "reaction",
  "message-reaction-removed": "reaction",
  heartbeat: "heartbeat",
  // Signaling Phase 3a: reuse the closest existing bucket rather than
  // introduce new rate-limit tiers for these — ice-restart is relayed
  // like ice-candidate, renegotiate-offer/answer are relayed like
  // offer/answer.
  "ice-restart": "candidate",
  "renegotiate-offer": "offer",
  "renegotiate-answer": "answer",
  // "call-busy"/"call-timeout"/"call-cancel" are intentionally unlimited,
  // same reasoning as "call-decline"/"hangup" below (rare, terminal-ish
  // actions).
  //
  // Signaling Phase 3b: host/moderator room-control actions reuse the
  // "reaction" bucket — infrequent in legitimate use, but (unlike
  // call-decline/hangup) not a natural one-shot terminal action, so worth
  // a light limit against a buggy/malicious client spamming them.
  "host-mute-participant": "reaction",
  "host-remove-participant": "reaction",
  "host-lock-room": "reaction",
  "host-unlock-room": "reaction",
  // Signaling Phase 4: "stream-chat-message" shares the "chat" bucket with
  // "live-chat-message" as a baseline anti-spam floor — slow_mode_seconds
  // (a separate, PER-ROOM-configurable Redis-backed check — see
  // server.ts's handleStreamChatMessage) layers additional, stricter
  // limiting on top of this when a host enables it, but this bucket still
  // applies even with slow mode off.
  "stream-chat-message": "chat",
  // "reaction-burst" reuses the "reaction" bucket for the same reason as
  // "reaction" itself — this is a PER-SENDER limit on how often any one
  // user can contribute to the aggregate; the aggregation window itself
  // (config.reactionAggregationWindowMs) is a separate, room-wide concept,
  // not a substitute for per-sender abuse protection.
  "reaction-burst": "reaction",
  "pin-message": "reaction",
  "unpin-message": "reaction",
  "set-slow-mode": "reaction",
  "guest-request": "reaction",
  "guest-approve": "reaction",
  "guest-reject": "reaction",
  // "rejoin-stream" reuses the "join" bucket — it's a join-shaped action.
  "rejoin-stream": "join",
  // Signaling Phase 11: same reasoning as the Phase 3b/4 entries above —
  // infrequent in legitimate use, but not a one-shot terminal action like
  // call-decline/hangup, so still worth a light limit against a buggy/
  // malicious client. "poll-vote" in particular reuses "reaction" rather
  // than "chat": a poll vote is a single small state change per user per
  // poll, closer in abuse profile to a reaction than to a chat message.
  "raise-hand": "reaction",
  "media-state": "reaction",
  typing: "reaction",
  "poll-start": "reaction",
  "poll-vote": "reaction",
  "poll-end": "reaction",
  // Phase 8 part 3: QR login pairing (Device A's side). Same reasoning as
  // the Phase 3b/4/11 entries above — infrequent in legitimate use (a user
  // pairs a new device rarely), but not a one-shot terminal action, so
  // still worth a light limit against a buggy/malicious client. All six
  // reuse "reaction" rather than a new tier — every one of these is already
  // authenticated (this is Device A's own WS, gated by requireJwtAuth-
  // equivalent JWT verification at upgrade time), so the abuse surface is
  // bounded to "what can a valid, logged-in session do to its own
  // account", same class of risk as the other reused-bucket entries here.
  "qr-pairing-start": "reaction",
  "qr-pairing-approve": "reaction",
  "qr-pairing-reject": "reaction",
  "qr-pairing-registration-options": "reaction",
  "qr-pairing-registration-complete": "reaction",
  "qr-pairing-registration-failed": "reaction",
  // Fix 2's "qr-pairing-expired" is deliberately NOT listed here: it's a
  // server-originated push to Device A (like "qr-pairing-created"/
  // "qr-pairing-scanned"), never a client-sent message, so there's nothing
  // inbound for this map (which only gates CLIENT-sent message types) to
  // rate-limit — see messageSchemas.ts's doc comment on that type.
  // "leave", "call-decline", "hangup" are intentionally unlimited/low-risk
  // (rare, terminal actions) — falls through to no rate limiting below.
  //
  // Verification-pass finding (fixed here): task-create/task-toggle/
  // task-delete (Phase 12's shared per-room task list) and presence-update
  // (Phase 2) had schemas and handlers but no entry in this map at all —
  // unlike every entry above, and unlike "leave"/"call-decline"/"hangup"
  // (which are unmapped but explicitly documented as intentional), these
  // four were simply missing, so they could be flooded without limit. All
  // three task-* actions share the dedicated "task" bucket (config.ts) —
  // each does a persisted Redis write AND fans out a broadcast to the
  // whole room, the same abuse profile as a chat message, so this reuses
  // "chat"'s order of magnitude rather than the much looser "reaction"
  // bucket. "presence-update" gets its own dedicated "presence" bucket —
  // it doesn't broadcast to a room (just a per-user Redis write + direct
  // ack), but is still a discrete action legitimately invoked only a
  // handful of times per session, so it's bucketed close to "join"'s
  // magnitude instead.
  "task-create": "task",
  "task-toggle": "task",
  "task-delete": "task",
  "presence-update": "presence",
  // Group messages Part 2: a big group's single message may be split into a
  // few frames (64 device copies each), so this has its own, roomier bucket.
  "group-envelopes": "group",
  "history-sync": "group",
  // Phase 16 (worlds voice rooms): same reasoning as the Phase 3b/11 host-
  // action entries above — infrequent in legitimate use (approving a
  // speaker, transferring host), but not one-shot terminal actions, so
  // still worth a light limit against a buggy/malicious client.
  "voice-room-approve-speaker": "reaction",
  "voice-room-demote-speaker": "reaction",
  "voice-room-transfer-host": "reaction",
};

export class WsMessageRateLimiter {
  private readonly limiter = new TokenBucketRateLimiter("ws-message");

  /** @returns true if allowed, false if this (userId, type) pair is currently rate-limited. */
  async allow(userId: string, type: KnownMessageType, fanoutId?: string): Promise<boolean> {
    const ruleKey = TYPE_TO_RULE_KEY[type];
    if (!ruleKey) return true;
    const rule = config.wsRateLimits[ruleKey];
    if (fanoutId) {
      // SYS-B01: one send is copied once per device (the other person's
      // phones plus your own). Only the first copy uses up a token; the
      // rest of that send ride along, up to MAX_FANOUT_COPIES.
      const key = `ws-fanout:${userId}:${type}:${fanoutId}`;
      const n = await redis.incr(key);
      if (n === 1) await redis.pexpire(key, FANOUT_WINDOW_MS);
      if (n > 1) return n <= MAX_FANOUT_COPIES;
    }
    return this.limiter.consume(`${userId}:${type}`, rule);
  }

  async clearUser(userId: string): Promise<void> {
    await Promise.all(
      (Object.keys(TYPE_TO_RULE_KEY) as KnownMessageType[]).map((type) =>
        this.limiter.clear(`${userId}:${type}`),
      ),
    );
  }
}
