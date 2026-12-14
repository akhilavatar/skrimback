// -----------------------------------------------------------------------------
// Cross-instance live WS push for notifications (notifications completeness
// pass, Part 4). Deliberately NOT room-scoped — unlike roomState.ts's
// per-room channels, a notification (a reaction on a Pulse post, a new
// follower, a world announcement) can target a user who has no active room
// membership at all, so this can't reuse room:{roomId} pub/sub or
// localRoomMembers.
//
// Local tracking mirrors roomState.ts's localRoomMembers shape but keyed
// directly by userId, independent of any room join — every accepted
// WebSocket connection registers here at CONNECT time (server.ts's
// wss.on("connection") handler calls registerUserSocket right alongside its
// existing connectionAuth/connectionMeta bookkeeping), not just ones that
// later send a `join` message.
//
// Cross-instance delivery uses ONE shared, unconditionally-subscribed Redis
// pub/sub channel ("user-notifications") — deliberately not a per-user
// channel with roomState.ts's subscribe-on-first-member/unsubscribe-on-
// last-member reference counting. This app's current scale doesn't need
// per-user channel-fan-out precision (this repo already accepts the
// equivalent "a direct approach is right-sized for this app's current
// scale, a real queue would be a separate future item" trade-off for
// worldPostsService.ts's fan-out cap — see that file), and a single shared
// channel costs every OTHER instance one cheap `channel === ` compare + a
// JSON parse per push, discarded immediately if that instance has no local
// socket for the target user. Same originInstanceId echo-skip pattern as
// roomState.ts's PublishedEnvelope: the publishing instance delivers to its
// own local sockets directly at publish time, then recognizes (and skips)
// its own publish when it echoes back via the subscription.
// -----------------------------------------------------------------------------

import { WebSocket } from "ws";
import { redis, redisSub, INSTANCE_ID } from "./client.js";
import { logError } from "../logger.js";

const USER_NOTIFICATIONS_CHANNEL = "user-notifications";

const localUserSockets = new Map<string, Set<WebSocket>>();
/** Fix round 4 (TRM-B01): which sign-in each socket was opened with, so ending that sign-in can close it. */
const socketSessionKeys = new WeakMap<WebSocket, string>();

/** WebSocket close code sent when the socket's sign-in was ended (logout or device revoke). */
export const SESSION_ENDED_CLOSE_CODE = 4001;

/** Call once, right when a WebSocket connection is accepted (before any `join`) — see server.ts's wss.on("connection"). */
export function registerUserSocket(userId: string, socket: WebSocket, sessionKey?: string): void {
  if (sessionKey) socketSessionKeys.set(socket, sessionKey);
  let sockets = localUserSockets.get(userId);
  if (!sockets) {
    sockets = new Set<WebSocket>();
    localUserSockets.set(userId, sockets);
  }
  sockets.add(socket);
}

/** Call on every disconnect (close AND error, same "clean up on both" posture as duplicateJoinGuard's pairing cleanup) — see server.ts's socket.on("close"). */
export function unregisterUserSocket(userId: string, socket: WebSocket): void {
  const sockets = localUserSockets.get(userId);
  if (!sockets) return;
  sockets.delete(socket);
  if (sockets.size === 0) localUserSockets.delete(userId);
}

function deliverLocally(userId: string, payload: unknown): void {
  const sockets = localUserSockets.get(userId);
  if (!sockets) return;
  const serialized = JSON.stringify(payload);
  for (const socket of sockets) {
    if (socket.readyState !== WebSocket.OPEN) continue;
    socket.send(serialized);
  }
}

interface PublishedUserEnvelope {
  originInstanceId: string;
  userId: string;
  payload: unknown;
  /** Set instead of a payload: close this user's sockets opened with this sign-in. */
  closeSessionKey?: string;
}

function closeSessionLocally(userId: string, sessionKey: string): void {
  const sockets = localUserSockets.get(userId);
  if (!sockets) return;
  for (const socket of Array.from(sockets)) {
    if (socketSessionKeys.get(socket) !== sessionKey) continue;
    try {
      socket.close(SESSION_ENDED_CLOSE_CODE, "Signed out");
    } catch {
      socket.terminate();
    }
  }
}

/** Closes every socket (on any instance) that `userId` opened with the sign-in `sessionKey`. */
export async function closeSessionSockets(userId: string, sessionKey: string): Promise<void> {
  closeSessionLocally(userId, sessionKey);
  try {
    const envelope: PublishedUserEnvelope = { originInstanceId: INSTANCE_ID, userId, payload: null, closeSessionKey: sessionKey };
    await redis.publish(USER_NOTIFICATIONS_CHANNEL, JSON.stringify(envelope));
  } catch (err) {
    logError("Failed to publish session close", { userId, message: err instanceof Error ? err.message : String(err) });
  }
}

redisSub.subscribe(USER_NOTIFICATIONS_CHANNEL).catch((err: unknown) => {
  logError("Failed to subscribe to Redis user-notifications channel", {
    message: err instanceof Error ? err.message : String(err),
  });
});

redisSub.on("message", (channel: string, raw: string) => {
  if (channel !== USER_NOTIFICATIONS_CHANNEL) return;

  let envelope: PublishedUserEnvelope;
  try {
    envelope = JSON.parse(raw) as PublishedUserEnvelope;
  } catch (err) {
    logError("Failed to parse Redis pub/sub message on user-notifications channel", {
      message: err instanceof Error ? err.message : String(err),
    });
    return;
  }

  // Already delivered to our own local sockets (if any) at publish time —
  // see pushToUser below. This is just our own publish echoing back through
  // the subscription, same skip as roomState.ts's PublishedEnvelope.
  if (envelope.originInstanceId === INSTANCE_ID) return;

  if (typeof envelope.closeSessionKey === "string") {
    closeSessionLocally(envelope.userId, envelope.closeSessionKey);
    return;
  }
  deliverLocally(envelope.userId, envelope.payload);
});

/**
 * Pushes `payload` to every LOCAL socket of `userId` on THIS instance
 * (typically more than one if the user has multiple devices connected),
 * AND publishes to the shared channel so any OTHER instance currently
 * holding one of that user's sockets delivers it too. A silent no-op if
 * the user has no connection anywhere right now — same "harmless if the
 * target isn't present" posture as roomState.ts's broadcastToRoom/
 * relayToRoomMember, not an error condition.
 */
export async function pushToUser(userId: string, payload: unknown): Promise<void> {
  deliverLocally(userId, payload);
  try {
    const envelope: PublishedUserEnvelope = { originInstanceId: INSTANCE_ID, userId, payload };
    await redis.publish(USER_NOTIFICATIONS_CHANNEL, JSON.stringify(envelope));
  } catch (err) {
    logError("Failed to publish to Redis user-notifications channel", {
      userId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}
