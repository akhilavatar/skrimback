// -----------------------------------------------------------------------------
// Shared helpers for driving real room join/relay traffic in Part 2/3 tests.
// -----------------------------------------------------------------------------

import { randomUUID } from "node:crypto";
import { signAccessToken } from "./testAuth.js";
import { connectClient, type TestClient } from "./wsClient.js";
import { pool } from "../../src/db/pool.js";

export function freshRoomId(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

export function freshUserId(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

/** Connects and joins roomId, waiting for the "joined" ack. */
export async function joinRoom(
  wsUrl: string,
  userId: string,
  roomId: string,
  opts: {
    asHost?: boolean;
    role?: "normal" | "streamer" | "viewer";
    supportsInsertableStreams?: boolean;
    inviteeIds?: string[];
  } = {},
): Promise<TestClient> {
  const token = signAccessToken({ subject: userId });
  const client = await connectClient(wsUrl, token, userId);
  client.send({ type: "join", roomId, ...opts });
  await client.waitFor((m) => m.type === "joined");
  return client;
}

/**
 * Fix P1.1e test helper: directly creates an accepted call_invites row, for
 * test scenarios that need to add a participant to an already-provisioned
 * ad hoc room AFTER its creator's initial join (i.e., the participant's
 * userId wasn't known yet in time to be listed in the creator's own
 * `inviteeIds`). Bypasses the WS layer entirely — this is a test-only
 * stand-in for whatever future mechanism (mid-call invite, etc.) might
 * create these rows in production; canJoinRoom itself only cares that an
 * active row exists, not how it got there.
 */
export async function inviteToRoom(roomId: string, inviterId: string, inviteeId: string): Promise<void> {
  await pool.query(
    `INSERT INTO call_invites (call_id, room_id, inviter_id, invitee_id, status) VALUES ($1, $2, $3, $4, 'accepted')`,
    [randomUUID(), roomId, inviterId, inviteeId],
  );
}

/** A strictly-increasing per-connection seq counter, matching relayEnvelopeSchema's requirement (src/redis/roomState.ts's getLastSeq/setLastSeq — each connection's seq must strictly increase or the relay is dropped as stale/duplicate). */
export function seqCounter(): () => number {
  let n = 0;
  return () => ++n;
}

export function relayEnvelope(next: () => number, targetId?: string): { seq: number; timestamp: string; targetId?: string } {
  return { seq: next(), timestamp: new Date().toISOString(), ...(targetId ? { targetId } : {}) };
}
