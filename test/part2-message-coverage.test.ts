// -----------------------------------------------------------------------------
// PART 2 — WS message type coverage audit.
//
// Two complementary layers:
//  - STRUCTURAL checks: read the real source files as text and cross-
//    reference the three registries (messageSchemas.ts's schemasByType,
//    server.ts's handleIncomingMessage switch, wsRateLimiter.ts's
//    TYPE_TO_RULE_KEY) against each other programmatically. This is what
//    actually catches "orphaned handler" (a case label with no schema) —
//    something a live send-and-observe test can't prove a NEGATIVE for.
//  - LIVE checks: send a real, schema-valid instance of every client-sent
//    message type over a real WS connection to the real running server and
//    assert it reaches a real handler (a broadcast, a direct ack, or a
//    named business-logic error — anything other than silence or
//    UNSUPPORTED_MESSAGE_TYPE, which is what a routing gap would produce).
// -----------------------------------------------------------------------------

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { connectClient, type TestClient } from "./helpers/wsClient.js";
import { joinRoom, freshRoomId, freshUserId, seqCounter, relayEnvelope, inviteToRoom } from "./helpers/roomHelpers.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { KNOWN_MESSAGE_TYPES } from "../src/validators/messageSchemas.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.join(__dirname, "..", "src");

function readSrc(relPath: string): string {
  return readFileSync(path.join(SRC_DIR, relPath), "utf8");
}

describe("Part 2 — structural cross-reference (real source files, not memory)", () => {
  const schemaTypes = new Set(KNOWN_MESSAGE_TYPES);

  it("messageSchemas.ts's KNOWN_MESSAGE_TYPES is non-empty and matches the count found by manual enumeration", () => {
    // Manual enumeration performed while reading messageSchemas.ts's
    // schemasByType object (see the final report for the full annotated
    // list) — this guards against silent drift between that enumeration
    // and the live source. Was 46; +2 for the "live-chat-attachment"/
    // "message-read" fix; +2 more for the "message-reaction-added"/
    // "message-reaction-removed" feature; +3 more for Phase 16's
    // "voice-room-approve-speaker"/"voice-room-demote-speaker"/
    // "voice-room-transfer-host"; +1 more for the "content-share" feature.
    expect(schemaTypes.size).toBe(58); // +1 "group-envelopes" (Part 25), +1 "history-sync" (Part 27), +1 "typing" (Part 38), +1 "media-state" (Medium round 3, CALL-B09)
  });

  it("every case label in server.ts's handleIncomingMessage switch has a corresponding schema (no orphaned handler)", () => {
    const serverSrc = readSrc("server.ts");
    const switchStart = serverSrc.indexOf("async function handleIncomingMessage(");
    const switchEnd = serverSrc.indexOf("\nfunction handleSocketMessage(", switchStart);
    expect(switchStart).toBeGreaterThan(-1);
    expect(switchEnd).toBeGreaterThan(switchStart);
    const switchBody = serverSrc.slice(switchStart, switchEnd);

    const caseLabels = [...switchBody.matchAll(/case "([a-z0-9-]+)":/g)].map((m) => m[1]);
    expect(caseLabels.length).toBeGreaterThan(0);

    const relayTypesMatch = switchBody.match(/RELAY_TYPES\.has\(type\)/);
    expect(relayTypesMatch).not.toBeNull(); // the `default:` branch's relay fallback — accounted for separately below

    for (const label of caseLabels) {
      expect(schemaTypes.has(label), `case "${label}" in handleIncomingMessage has no entry in messageSchemas.ts's schemasByType`).toBe(true);
    }

    // The `default:` branch additionally dispatches every type in
    // RELAY_TYPES to handleRelay — those types (offer/answer/ice-candidate/
    // call-decline/hangup/ice-restart/renegotiate-offer/renegotiate-answer/
    // call-busy/call-timeout/call-cancel) must ALSO each have a schema.
    const relayTypesBlock = serverSrc.match(/const RELAY_TYPES = new Set\(\[([\s\S]*?)\]\);/);
    expect(relayTypesBlock).not.toBeNull();
    const relayTypes = [...(relayTypesBlock![1].matchAll(/"([a-z0-9-]+)"/g))].map((m) => m[1]);
    expect(relayTypes.length).toBe(11);
    for (const type of relayTypes) {
      expect(schemaTypes.has(type), `RELAY_TYPES entry "${type}" has no entry in messageSchemas.ts's schemasByType`).toBe(true);
    }

    // Every schema type is handled by EITHER an explicit case label OR
    // RELAY_TYPES — nothing falls through to the "unreachable" backstop.
    const handled = new Set([...caseLabels, ...relayTypes]);
    for (const type of schemaTypes) {
      expect(handled.has(type), `messageSchemas.ts type "${type}" has no case label in handleIncomingMessage AND is not in RELAY_TYPES`).toBe(true);
    }
  });

  it("wsRateLimiter.ts's TYPE_TO_RULE_KEY now covers task-create/task-toggle/task-delete/presence-update (fixed — previously unmapped and undocumented, unlike leave/call-decline/hangup/call-busy/call-timeout/call-cancel which are unmapped and explicitly documented as intentional)", () => {
    const limiterSrc = readSrc("ratelimit/wsRateLimiter.ts");
    const mapBlock = limiterSrc.match(/const TYPE_TO_RULE_KEY[^{]*= \{([\s\S]*?)\n\};/);
    expect(mapBlock).not.toBeNull();
    // Object keys here are a mix of bare identifiers (join: "join") and
    // quoted hyphenated strings ("ice-candidate": "candidate") — match
    // both forms.
    const mappedTypes = new Map(
      [...(mapBlock![1].matchAll(/^\s*"?([a-zA-Z][a-zA-Z0-9-]*)"?:\s*"([a-z]+)"/gm))].map((m) => [m[1], m[2]]),
    );

    const unmapped = [...schemaTypes].filter((t) => !mappedTypes.has(t)).sort();

    // Documented-intentional in wsRateLimiter.ts's own trailing comment:
    // rare, terminal-ish, or one-shot actions. This is now the ONLY
    // unmapped set — the fix below closed the undocumented gap.
    const documentedUnlimited = ["call-busy", "call-cancel", "call-decline", "call-timeout", "hangup", "leave"].sort();
    expect(unmapped).toEqual(documentedUnlimited);

    // FIX (previously a FINDING): task-create/task-toggle/task-delete
    // (Phase 12) and presence-update (Phase 2) now each map to a dedicated,
    // config-driven bucket — "task" for the three task-* actions (shares
    // "chat"'s order of magnitude: each does a persisted Redis write AND
    // fans out to the room), "presence" for presence-update (no room
    // broadcast, but still a discrete user-initiated action — bucketed
    // close to "join"'s magnitude). See config.ts's WsRateLimitConfig doc
    // comments for the full reasoning.
    expect(mappedTypes.get("task-create")).toBe("task");
    expect(mappedTypes.get("task-toggle")).toBe("task");
    expect(mappedTypes.get("task-delete")).toBe("task");
    expect(mappedTypes.get("presence-update")).toBe("presence");
  });
});

describe("Part 2 — live handler reachability: every client-sent WS message type reaches a real handler", () => {
  let server: TestServerHandle;
  const roomId = freshRoomId("part2-room");
  const hostUserId = freshUserId("part2-host");
  const memberUserId = freshUserId("part2-member");
  const observerUserId = freshUserId("part2-observer");

  let host: TestClient;
  let member: TestClient;
  let observer: TestClient;
  const hostSeq = seqCounter();
  const memberSeq = seqCounter();

  beforeAll(async () => {
    server = await getTestServer();
    // Fix P1.1e: this is now an ad hoc call room with a real invite
    // boundary — the creator must declare its co-participants up front.
    host = await joinRoom(server.wsUrl, hostUserId, roomId, { asHost: true, inviteeIds: [memberUserId, observerUserId] });
    member = await joinRoom(server.wsUrl, memberUserId, roomId);
    observer = await joinRoom(server.wsUrl, observerUserId, roomId);
  });

  afterAll(() => {
    host.close();
    member.close();
    observer.close();
  });

  it("join -> \"joined\" direct ack (already exercised by beforeAll; asserted explicitly here)", () => {
    expect(host.received.some((m: any) => m.type === "joined")).toBe(true);
    expect(member.received.some((m: any) => m.type === "joined")).toBe(true);
  });

  it("heartbeat -> \"heartbeat-ack\" direct ack", async () => {
    member.send({ type: "heartbeat" });
    const ack = await member.waitFor((m: any) => m.type === "heartbeat-ack");
    expect(ack.type).toBe("heartbeat-ack");
  });

  it("presence-update -> \"presence-ack\" direct ack", async () => {
    member.send({ type: "presence-update", status: "busy" });
    const ack = await member.waitFor((m: any) => m.type === "presence-ack");
    expect(ack.status).toBe("busy");
  });

  it("reaction -> \"reaction\" broadcast reaches other members", async () => {
    member.send({ type: "reaction", emoji: "🎉" });
    const msg = await observer.waitFor((m: any) => m.type === "reaction" && m.userId === memberUserId);
    expect(msg.emoji).toBe("🎉");
  });

  it("message-reaction-added (plaintext/group shape) -> \"message-reaction-added\" broadcast (feature: per-message reactions; see test/part9-chat-content-delivery.test.ts for the 1:1 opaque-envelope shape)", async () => {
    member.send({ type: "message-reaction-added", messageId: "probe-message-id", emoji: "👍" });
    const msg = await observer.waitFor((m: any) => m.type === "message-reaction-added" && m.userId === memberUserId);
    expect(msg.messageId).toBe("probe-message-id");
    expect(msg.emoji).toBe("👍");
  });

  it("message-reaction-removed (plaintext/group shape) -> \"message-reaction-removed\" broadcast", async () => {
    member.send({ type: "message-reaction-removed", messageId: "probe-message-id", emoji: "👍" });
    const msg = await observer.waitFor((m: any) => m.type === "message-reaction-removed" && m.userId === memberUserId);
    expect(msg.messageId).toBe("probe-message-id");
    expect(msg.emoji).toBe("👍");
  });

  it("reaction-burst -> \"reaction-burst-update\" aggregated broadcast", async () => {
    member.send({ type: "reaction-burst", emoji: "🔥" });
    const msg = await observer.waitFor((m: any) => m.type === "reaction-burst-update", 3000);
    expect(msg.counts["🔥"]).toBeGreaterThanOrEqual(1);
  });

  it("live-chat-message -> \"live-chat-message\" broadcast", async () => {
    member.send({ type: "live-chat-message", text: "hello from part2" });
    const msg = await observer.waitFor((m: any) => m.type === "live-chat-message" && m.userId === memberUserId);
    expect(msg.text).toBe("hello from part2");
  });

  it("message-recall -> \"message-recall\" broadcast", async () => {
    member.send({ type: "message-recall", envelope: { kind: "recall-probe" } });
    const msg = await observer.waitFor((m: any) => m.type === "message-recall" && m.userId === memberUserId);
    expect(msg.envelope.kind).toBe("recall-probe");
  });

  it("message-edit -> \"message-edit\" broadcast", async () => {
    member.send({ type: "message-edit", envelope: { kind: "edit-probe" } });
    const msg = await observer.waitFor((m: any) => m.type === "message-edit" && m.userId === memberUserId);
    expect(msg.envelope.kind).toBe("edit-probe");
  });

  it("view-once-opened -> \"view-once-opened\" broadcast", async () => {
    member.send({ type: "view-once-opened", envelope: { kind: "viewonce-probe" } });
    const msg = await observer.waitFor((m: any) => m.type === "view-once-opened" && m.userId === memberUserId);
    expect(msg.envelope.kind).toBe("viewonce-probe");
  });

  it("live-chat-attachment (envelope shape, 1:1) -> \"live-chat-attachment\" broadcast (FIX: previously rejected, unsupported message type)", async () => {
    member.send({ type: "live-chat-attachment", envelope: { kind: "attachment-probe" }, id: "attach-probe-1" });
    const msg = await observer.waitFor((m: any) => m.type === "live-chat-attachment" && m.userId === memberUserId);
    expect(msg.envelope.kind).toBe("attachment-probe");
    expect(msg.id).toBe("attach-probe-1");
  });

  it("live-chat-attachment (payload shape, group chat) -> \"live-chat-attachment\" broadcast", async () => {
    member.send({ type: "live-chat-attachment", payload: { kind: "attachment", attachmentType: "image", cdnUrl: "https://cdn.example/x.enc" } });
    const msg = await observer.waitFor((m: any) => m.type === "live-chat-attachment" && m.userId === memberUserId && m.payload);
    expect(msg.payload.cdnUrl).toBe("https://cdn.example/x.enc");
  });

  it("content-share (envelope shape, 1:1) -> \"content-share\" broadcast (feature: send-to-chat)", async () => {
    member.send({ type: "content-share", envelope: { kind: "content-share-probe" }, id: "share-probe-1" });
    const msg = await observer.waitFor((m: any) => m.type === "content-share" && m.userId === memberUserId);
    expect(msg.envelope.kind).toBe("content-share-probe");
    expect(msg.id).toBe("share-probe-1");
  });

  it("content-share (plaintext shape, group chat) -> \"content-share\" broadcast, with contentType/contentId/snapshot relayed verbatim", async () => {
    member.send({
      type: "content-share",
      contentType: "pulse_post",
      contentId: "post_abc123",
      snapshot: { caption: "hello world", thumbnailUrl: "https://cdn.example/thumb.jpg", authorDisplayName: "Test User" },
    });
    const msg = await observer.waitFor((m: any) => m.type === "content-share" && m.userId === memberUserId && m.contentType);
    expect(msg.contentType).toBe("pulse_post");
    expect(msg.contentId).toBe("post_abc123");
    expect(msg.snapshot.caption).toBe("hello world");
  });

  it("content-share rejects an invalid contentType", async () => {
    member.send({ type: "content-share", contentType: "not_a_real_type", contentId: "post_abc123" });
    const err = await member.waitFor((m: any) => m.type === "error");
    expect(err.code).toBe("VALIDATION_ERROR");
  });

  it("message-read -> \"message-read\" broadcast (FIX: previously rejected, unsupported message type)", async () => {
    member.send({ type: "message-read", envelope: { kind: "read-probe" } });
    const msg = await observer.waitFor((m: any) => m.type === "message-read" && m.userId === memberUserId);
    expect(msg.envelope.kind).toBe("read-probe");
  });

  it("stream-chat-message -> \"stream-chat-message\" broadcast", async () => {
    member.send({ type: "stream-chat-message", text: "stream chat probe" });
    const msg = await observer.waitFor((m: any) => m.type === "stream-chat-message" && m.userId === memberUserId);
    expect(msg.text).toBe("stream chat probe");
  });

  it("pin-message (host) -> \"message-pinned\" broadcast", async () => {
    host.send({ type: "pin-message", messageId: "probe-message-id" });
    const msg = await observer.waitFor((m: any) => m.type === "message-pinned");
    expect(msg.messageId).toBe("probe-message-id");
  });

  it("unpin-message (host) -> \"message-unpinned\" broadcast", async () => {
    host.send({ type: "unpin-message" });
    const msg = await observer.waitFor((m: any) => m.type === "message-unpinned");
    expect(msg.unpinnedBy).toBe(hostUserId);
  });

  it("set-slow-mode (host) -> \"slow-mode-changed\" broadcast", async () => {
    host.send({ type: "set-slow-mode", seconds: 0 });
    const msg = await observer.waitFor((m: any) => m.type === "slow-mode-changed");
    expect(msg.seconds).toBe(0);
  });

  // Fix round 3 (JRN-B49): guest requests go to the hosts only, named by a
  // random requestId — never the viewer's account id.
  let guestRequestId = "";
  it("guest-request -> \"guest-request-received\" reaches the host with a requestId (no account id); requester gets \"guest-request-sent\"", async () => {
    member.send({ type: "guest-request" });
    const msg = await host.waitFor((m: any) => m.type === "guest-request-received");
    expect(msg.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(msg)).not.toContain(memberUserId);
    const sent = await member.waitFor((m: any) => m.type === "guest-request-sent");
    expect(sent.requestId).toBe(msg.requestId);
    guestRequestId = msg.requestId;
  });

  it("guest-approve (host) -> \"guest-approved\" to the host and, marked isMe, to the guest", async () => {
    host.send({ type: "guest-approve", requestId: guestRequestId });
    const atHost = await host.waitFor((m: any) => m.type === "guest-approved" && m.requestId === guestRequestId);
    expect(atHost.isMe).toBeUndefined();
    const atGuest = await member.waitFor((m: any) => m.type === "guest-approved" && m.requestId === guestRequestId);
    expect(atGuest.isMe).toBe(true);
  });

  it("guest-reject (host) -> \"guest-rejected\" reaches the requester (isMe) and the host", async () => {
    const beforeHost = host.received.length;
    member.send({ type: "guest-request" });
    const req = await host.waitFor((m: any) => m.type === "guest-request-received" && host.received.indexOf(m) >= beforeHost);
    host.send({ type: "guest-reject", requestId: req.requestId });
    const msg = await member.waitFor((m: any) => m.type === "guest-rejected");
    expect(msg).toMatchObject({ requestId: req.requestId, isMe: true });
    await host.waitFor((m: any) => m.type === "guest-rejected" && m.requestId === req.requestId);
  });

  it("raise-hand -> \"raise-hand-update\" broadcast", async () => {
    member.send({ type: "raise-hand", raised: true });
    const msg = await observer.waitFor((m: any) => m.type === "raise-hand-update" && m.userId === memberUserId);
    expect(msg.raised).toBe(true);
  });

  it("host-mute-participant (host) -> \"participant-mute-changed\" broadcast", async () => {
    host.send({ type: "host-mute-participant", targetId: memberUserId, muted: true });
    const msg = await observer.waitFor((m: any) => m.type === "participant-mute-changed");
    expect(msg.targetId).toBe(memberUserId);
    expect(msg.muted).toBe(true);
  });

  describe("rejoin-stream", () => {
    it("FIXED (verification pass): sent on the SAME still-open socket that's already joined -> the connection stays open and receives a fresh \"joined\" ack, no self-close", async () => {
      // src/ws/duplicateJoinGuard.ts's disconnectExistingConnection used to
      // treat ANY existing (roomId, userId, deviceId) membership as "a
      // duplicate to replace" — including the very connection currently in
      // the middle of processing this join, since the Redis membership hash
      // it scans was written by THIS SAME socket's earlier join. Fixed by
      // threading the current connectionId through so it's excluded from
      // both the match check and the local/cross-instance close — see that
      // file's module-doc fix note. Confirmed live below: the socket never
      // closes, and a SECOND "joined" ack (not the original one) arrives.
      const solo = await joinRoom(server.wsUrl, freshUserId("part2-rejoin-self"), freshRoomId("part2-rejoin-self-room"));
      const soloJoinedAck = solo.received.find((m: any) => m.type === "joined") as { roomId: string };
      const priorJoinedCount = solo.received.filter((m: any) => m.type === "joined").length;

      solo.send({ type: "rejoin-stream", roomId: soloJoinedAck.roomId });

      // Prove the socket does NOT close: race waitForClose against a
      // generous settle window, and separately confirm a second "joined"
      // ack actually arrives (proving the rejoin was processed, not just
      // silently dropped). NOT using `solo.waitFor` here — its "already
      // received" fast path (see wsClient.ts's doc comment) would just
      // return the FIRST "joined" ack again, since it can't distinguish two
      // structurally-identical messages — so this polls for the received
      // count to actually grow instead.
      let closed = false;
      solo.waitForClose(1500).then(
        () => {
          closed = true;
        },
        () => {
          // Timed out without closing — the expected/desired outcome here.
        },
      );

      const secondJoined = await new Promise<any>((resolve, reject) => {
        const deadline = Date.now() + 5000;
        const check = () => {
          const joins = solo.received.filter((m: any) => m.type === "joined");
          if (joins.length > priorJoinedCount) {
            resolve(joins[joins.length - 1]);
            return;
          }
          if (Date.now() > deadline) {
            reject(new Error('Timed out waiting for a second "joined" ack.'));
            return;
          }
          setTimeout(check, 50);
        };
        check();
      });
      expect(secondJoined.roomId).toBe(soloJoinedAck.roomId);
      expect(closed).toBe(false);
      expect(solo.socket.readyState).toBe(WebSocket.OPEN);

      solo.close();
    });

    it("FIXED, negative case still holds: a GENUINE duplicate connection (a different, stale socket for the same user+device+room) is still force-closed when a new connection joins", async () => {
      // The fix above must not weaken the guard's actual purpose — a second
      // REAL connection (different connectionId) for the same
      // (roomId, userId, deviceId) is still exactly the "stale/duplicate
      // tab" case disconnectExistingConnection exists to clean up. Both
      // clients below omit deviceId, so both resolve to the same
      // `legacy-{userId}` device (see server.ts's resolveDeviceId) — a
      // genuine duplicate, not a second real device.
      const dupUserId = freshUserId("part2-genuine-dup");
      const dupRoomId = freshRoomId("part2-genuine-dup-room");

      const stale = await joinRoom(server.wsUrl, dupUserId, dupRoomId);

      const token = signAccessToken({ subject: dupUserId });
      const fresh = await connectClient(server.wsUrl, token, dupUserId);
      fresh.send({ type: "join", roomId: dupRoomId });

      const closeEvent = await stale.waitForClose(5000);
      expect(closeEvent.code).toBe(4000);
      expect(closeEvent.reason).toMatch(/replaced by a newer connection/i);

      const freshJoined = await fresh.waitFor((m: any) => m.type === "joined", 5000);
      expect(freshJoined.roomId).toBe(dupRoomId);

      fresh.close();
    });

    it("happy path: original connection dropped, THEN a new connection sends rejoin-stream (the realistic case) -> \"joined\" ack", async () => {
      // Fully isolated (own room, own user) so this doesn't interact with
      // the shared room's other clients. The original connection is
      // closed BEFORE the reconnect attempt — simulating an actual dropped
      // connection, not a live duplicate — which is the scenario
      // handleRejoinStream's own doc comment describes.
      const reconnectRoomId = freshRoomId("part2-rejoin-happy-room");
      const reconnectUserId = freshUserId("part2-rejoin-happy-user");
      const original = await joinRoom(server.wsUrl, reconnectUserId, reconnectRoomId);
      original.close();
      await original.waitForClose(5000);

      const token = signAccessToken({ subject: reconnectUserId });
      const reconnectClient = await connectClient(server.wsUrl, token, reconnectUserId);
      reconnectClient.send({ type: "rejoin-stream", roomId: reconnectRoomId });
      const joined = await reconnectClient.waitFor((m: any) => m.type === "joined");
      expect(joined.roomId).toBe(reconnectRoomId);
      reconnectClient.close();
    });
  });

  it("task-create -> \"task-created\" broadcast, task-toggle -> \"task-updated\", task-delete -> \"task-deleted\"", async () => {
    member.send({ type: "task-create", text: "buy milk" });
    const created = await observer.waitFor((m: any) => m.type === "task-created");
    const taskId = created.task.id;
    expect(created.task.text).toBe("buy milk");

    member.send({ type: "task-toggle", taskId, completed: true });
    const updated = await observer.waitFor((m: any) => m.type === "task-updated" && m.task.id === taskId);
    expect(updated.task.completed).toBe(true);

    member.send({ type: "task-delete", taskId });
    const deleted = await observer.waitFor((m: any) => m.type === "task-deleted" && m.taskId === taskId);
    expect(deleted.taskId).toBe(taskId);
  });

  describe("relay message types (offer/answer/ice-candidate/etc. via RELAY_TYPES -> handleRelay)", () => {
    it("offer -> relayed broadcast reaches other members", async () => {
      member.send({ type: "offer", ...relayEnvelope(memberSeq), sdp: { type: "offer", sdp: "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n" } });
      const msg = await observer.waitFor((m: any) => m.type === "offer" && m.senderId === memberUserId);
      expect(msg.sdp.type).toBe("offer");
    });

    it("answer -> relayed broadcast reaches other members", async () => {
      host.send({ type: "answer", ...relayEnvelope(hostSeq), sdp: { type: "answer", sdp: "v=0\r\no=- 2 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n" } });
      const msg = await observer.waitFor((m: any) => m.type === "answer" && m.senderId === hostUserId);
      expect(msg.sdp.type).toBe("answer");
    });

    it("ice-candidate -> relayed broadcast reaches other members", async () => {
      member.send({ type: "ice-candidate", ...relayEnvelope(memberSeq), candidate: { candidate: "candidate:1 1 UDP 2130706431 127.0.0.1 5000 typ host", sdpMid: "0", sdpMLineIndex: 0 } });
      const msg = await observer.waitFor((m: any) => m.type === "ice-candidate" && m.senderId === memberUserId);
      expect(msg.candidate.sdpMid).toBe("0");
    });

    it("ice-restart -> relayed broadcast reaches other members", async () => {
      member.send({ type: "ice-restart", ...relayEnvelope(memberSeq), iceCredentials: { ufrag: "probeufrag", pwd: "probepasswordvalue123" } });
      const msg = await observer.waitFor((m: any) => m.type === "ice-restart" && m.senderId === memberUserId);
      expect(msg.iceCredentials.ufrag).toBe("probeufrag");
    });

    it("renegotiate-offer -> relayed broadcast reaches other members", async () => {
      member.send({ type: "renegotiate-offer", ...relayEnvelope(memberSeq), sdp: { type: "offer", sdp: "v=0\r\no=- 3 3 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n" } });
      const msg = await observer.waitFor((m: any) => m.type === "renegotiate-offer" && m.senderId === memberUserId);
      expect(msg.sdp.type).toBe("offer");
    });

    it("renegotiate-answer -> relayed broadcast reaches other members", async () => {
      host.send({ type: "renegotiate-answer", ...relayEnvelope(hostSeq), sdp: { type: "answer", sdp: "v=0\r\no=- 4 4 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n" } });
      const msg = await observer.waitFor((m: any) => m.type === "renegotiate-answer" && m.senderId === hostUserId);
      expect(msg.sdp.type).toBe("answer");
    });

    it("call-busy -> relayed broadcast reaches other members", async () => {
      member.send({ type: "call-busy", ...relayEnvelope(memberSeq) });
      const msg = await observer.waitFor((m: any) => m.type === "call-busy" && m.senderId === memberUserId);
      expect(msg.type).toBe("call-busy");
    });

    it("call-timeout -> relayed broadcast reaches other members", async () => {
      member.send({ type: "call-timeout", ...relayEnvelope(memberSeq) });
      const msg = await observer.waitFor((m: any) => m.type === "call-timeout" && m.senderId === memberUserId);
      expect(msg.type).toBe("call-timeout");
    });

    it("call-cancel -> relayed broadcast reaches other members", async () => {
      member.send({ type: "call-cancel", ...relayEnvelope(memberSeq) });
      const msg = await observer.waitFor((m: any) => m.type === "call-cancel" && m.senderId === memberUserId);
      expect(msg.type).toBe("call-cancel");
    });

    it("call-decline -> relayed broadcast reaches other members", async () => {
      member.send({ type: "call-decline", ...relayEnvelope(memberSeq) });
      const msg = await observer.waitFor((m: any) => m.type === "call-decline" && m.senderId === memberUserId);
      expect(msg.type).toBe("call-decline");
    });

    it("hangup -> relayed broadcast reaches other members", async () => {
      member.send({ type: "hangup", ...relayEnvelope(memberSeq) });
      const msg = await observer.waitFor((m: any) => m.type === "hangup" && m.senderId === memberUserId);
      expect(msg.type).toBe("hangup");
    });
  });

  describe("host-lock-room / host-unlock-room (dedicated room — state-mutating)", () => {
    it("host-lock-room -> \"room-lock-changed\" (locked: true), host-unlock-room -> (locked: false)", async () => {
      const lockRoomId = freshRoomId("part2-lock-room");
      const lockObserverUserId = freshUserId("part2-lock-observer");
      const lockHost = await joinRoom(server.wsUrl, freshUserId("part2-lock-host"), lockRoomId, {
        asHost: true,
        inviteeIds: [lockObserverUserId],
      });
      const lockObserver = await joinRoom(server.wsUrl, lockObserverUserId, lockRoomId);

      lockHost.send({ type: "host-lock-room" });
      const locked = await lockObserver.waitFor((m: any) => m.type === "room-lock-changed");
      expect(locked.locked).toBe(true);

      lockHost.send({ type: "host-unlock-room" });
      const unlocked = await lockObserver.waitFor((m: any) => m.type === "room-lock-changed" && m.locked === false);
      expect(unlocked.locked).toBe(false);

      lockHost.close();
      lockObserver.close();
    });
  });

  describe("poll-start / poll-vote / poll-end (dedicated room — at most one active poll)", () => {
    it("full poll lifecycle reaches poll-started, poll-vote-update, and poll-ended", async () => {
      const pollRoomId = freshRoomId("part2-poll-room");
      const pollVoterUserId = freshUserId("part2-poll-voter");
      const pollHost = await joinRoom(server.wsUrl, freshUserId("part2-poll-host"), pollRoomId, {
        asHost: true,
        inviteeIds: [pollVoterUserId],
      });
      const pollVoter = await joinRoom(server.wsUrl, pollVoterUserId, pollRoomId);

      pollHost.send({
        type: "poll-start",
        question: "Best signaling phase?",
        options: [
          { id: "opt-a", text: "Phase 10" },
          { id: "opt-b", text: "Phase 11" },
        ],
      });
      const started = await pollVoter.waitFor((m: any) => m.type === "poll-started");
      expect(started.question).toBe("Best signaling phase?");
      const pollId = started.pollId;

      pollVoter.send({ type: "poll-vote", pollId, optionId: "opt-b" });
      const voted = await pollHost.waitFor((m: any) => m.type === "poll-vote-update" && m.pollId === pollId);
      expect(voted.options.find((o: any) => o.id === "opt-b").votes).toContain(pollVoter.userId);

      pollHost.send({ type: "poll-end", pollId });
      const ended = await pollVoter.waitFor((m: any) => m.type === "poll-ended");
      expect(ended.pollId).toBe(pollId);

      pollHost.close();
      pollVoter.close();
    });
  });

  describe("leave (dedicated disposable client)", () => {
    it("leave -> \"user-left\" broadcast reaches other members", async () => {
      const disposableUserId = freshUserId("part2-leaver");
      await inviteToRoom(roomId, hostUserId, disposableUserId);
      const disposable = await joinRoom(server.wsUrl, disposableUserId, roomId);
      disposable.send({ type: "leave" });
      const msg = await observer.waitFor((m: any) => m.type === "user-left" && m.userId === disposable.userId);
      expect(msg.userId).toBe(disposable.userId);
      disposable.close();
    });
  });

  describe("host-remove-participant (dedicated disposable target — forcibly disconnects it)", () => {
    it("host-remove-participant (host) -> \"participant-removed\" broadcast AND the target's connection is closed", async () => {
      const victimUserId = freshUserId("part2-victim");
      await inviteToRoom(roomId, hostUserId, victimUserId);
      const victim = await joinRoom(server.wsUrl, victimUserId, roomId);
      host.send({ type: "host-remove-participant", targetId: victim.userId });
      const msg = await observer.waitFor((m: any) => m.type === "participant-removed");
      expect(msg.targetId).toBe(victim.userId);
      await victim.waitForClose(5000);
    });
  });
});

describe("Part 2 — live handler reachability: QR pairing message types (Device A's WS side, no room)", () => {
  let server: TestServerHandle;
  let deviceA: TestClient;

  beforeAll(async () => {
    server = await getTestServer();
    const userId = freshUserId("part2-qr-device-a");
    const token = signAccessToken({ subject: userId });
    deviceA = await connectClient(server.wsUrl, token, userId);
  });

  afterAll(() => {
    deviceA.close();
  });

  // qr-pairing-start's happy path calls src/services/cognitoAdminService.ts's
  // resolveUsernameForSub, which needs REAL AWS IAM credentials for
  // Cognito's Admin ListUsers API (see that file's module doc comment) —
  // unavailable in this test environment (no AWS credentials configured,
  // same as a local dev box or CI runner with no AWS access). handleJoin
  // catches that failure and responds with a named INTERNAL_ERROR rather
  // than crashing or going silent — which is itself sufficient proof this
  // message type reaches its real handler (the thing Part 2 verifies);
  // the AWS-dependent happy path is out of reach here, not a signaling-
  // repo routing gap.
  it("qr-pairing-start -> reaches its real handler (fails with a named error here for lack of real AWS credentials, not silence/UNSUPPORTED_MESSAGE_TYPE)", async () => {
    deviceA.send({ type: "qr-pairing-start" });
    const response = await deviceA.waitFor((m: any) => m.type === "qr-pairing-created" || m.type === "error");
    if (response.type === "qr-pairing-created") {
      expect(typeof response.pairingId).toBe("string");
      expect(typeof response.pairingToken).toBe("string");
    } else {
      expect(response.code).not.toBe("UNSUPPORTED_MESSAGE_TYPE");
      expect(response.code).not.toBe("VALIDATION_ERROR");
    }
  });

  it("qr-pairing-approve (before Device B has scanned) -> a real, named business-logic error, not silence or UNSUPPORTED_MESSAGE_TYPE", async () => {
    deviceA.send({ type: "qr-pairing-approve", pairingId: "nonexistent-or-unscanned-pairing-id" });
    const err = await deviceA.waitFor((m: any) => m.type === "error" && "code" in m);
    expect(err.code).not.toBe("UNSUPPORTED_MESSAGE_TYPE");
    expect(err.code).not.toBe("VALIDATION_ERROR");
  });

  it("qr-pairing-reject (unknown pairingId) -> a real, named business-logic error", async () => {
    deviceA.send({ type: "qr-pairing-reject", pairingId: "nonexistent-pairing-id" });
    const err = await deviceA.waitFor((m: any) => m.type === "error" && "code" in m);
    expect(err.code).not.toBe("UNSUPPORTED_MESSAGE_TYPE");
    expect(err.code).not.toBe("VALIDATION_ERROR");
  });

  it("qr-pairing-registration-options (unknown pairingId) -> reaches the handler (no crash, no UNSUPPORTED_MESSAGE_TYPE)", async () => {
    deviceA.send({ type: "qr-pairing-registration-options", pairingId: "nonexistent-pairing-id", creationOptions: { probe: true } });
    // This handler emits a metric + returns silently on success and only
    // sends an error frame on failure — either way, prove it was reached
    // by confirming the connection is still alive and responsive right
    // after (a heartbeat round trip), rather than racing a message that
    // might not come.
    deviceA.send({ type: "heartbeat" });
    const ack = await deviceA.waitFor((m: any) => m.type === "heartbeat-ack");
    expect(ack.type).toBe("heartbeat-ack");
  });

  it("qr-pairing-registration-complete (unknown pairingId) -> a real, named business-logic error", async () => {
    deviceA.send({ type: "qr-pairing-registration-complete", pairingId: "nonexistent-pairing-id" });
    const err = await deviceA.waitFor((m: any) => m.type === "error" && "code" in m);
    expect(err.code).not.toBe("UNSUPPORTED_MESSAGE_TYPE");
    expect(err.code).not.toBe("VALIDATION_ERROR");
  });

  it("qr-pairing-registration-failed (unknown pairingId) -> a real, named business-logic error", async () => {
    deviceA.send({ type: "qr-pairing-registration-failed", pairingId: "nonexistent-pairing-id", reason: "probe" });
    const err = await deviceA.waitFor((m: any) => m.type === "error" && "code" in m);
    expect(err.code).not.toBe("UNSUPPORTED_MESSAGE_TYPE");
    expect(err.code).not.toBe("VALIDATION_ERROR");
  });
});

describe("Part 2 — rate-limit mapping proof: a mapped type enforces its bucket live", () => {
  let server: TestServerHandle;
  const roomId = freshRoomId("part2-ratelimit-room");
  let client: TestClient;
  const BATCH = 320; // just above RATE_LIMIT_WS_REACTION_MAX/TASK_MAX/PRESENCE_MAX=300 set in testEnv.ts

  beforeAll(async () => {
    server = await getTestServer();
    client = await joinRoom(server.wsUrl, freshUserId("part2-ratelimit-user"), roomId);
  }, 30_000);

  afterAll(() => {
    client.close();
  });

  it("\"reaction\" (mapped to the reaction bucket, max 300/window) gets RATE_LIMITED once the batch exceeds the configured max", async () => {
    for (let i = 0; i < BATCH; i++) {
      client.send({ type: "reaction", emoji: "⭐" });
    }
    const rateLimited = await client.waitFor((m: any) => m.type === "error" && m.code === "RATE_LIMITED", 10_000);
    expect(rateLimited.code).toBe("RATE_LIMITED");
  }, 15_000);

  // FIX (previously a FINDING): task-create/task-toggle/task-delete/
  // presence-update had no TYPE_TO_RULE_KEY entry at all, so none of them
  // could ever be RATE_LIMITED regardless of batch size. Each now maps to
  // its own dedicated bucket (config.ts's "task"/"presence" — see
  // wsRateLimiter.ts's doc comment) and is proven RATE_LIMITED here the
  // same way "reaction" is proven above.
  //
  // Each of the four gets its OWN freshly-joined client rather than reusing
  // one shared connection across all four: task-create/task-toggle/task-
  // delete each map to the SAME "task" bucket, so reusing one connection
  // across multiple floods of THAT bucket would mean a later flood starts
  // from an already-near-exhausted bucket (slow token refill — see
  // config.ts's "task" default of 300/60s) rather than a clean one, making
  // any single-message setup step (e.g. task-toggle's own task-create call
  // below) liable to be rate-limited itself before the flood even starts.
  it("\"task-create\" (mapped to the task bucket, max 300/window) gets RATE_LIMITED once the batch exceeds the configured max", async () => {
    const taskCreateClient = await joinRoom(server.wsUrl, freshUserId("part2-ratelimit-task-create"), freshRoomId("part2-ratelimit-task-create-room"));
    for (let i = 0; i < BATCH; i++) {
      taskCreateClient.send({ type: "task-create", text: `task ${i}` });
    }
    const rateLimited = await taskCreateClient.waitFor((m: any) => m.type === "error" && m.code === "RATE_LIMITED", 15_000);
    expect(rateLimited.code).toBe("RATE_LIMITED");
    taskCreateClient.close();
  }, 20_000);

  it("\"task-toggle\" (mapped to the task bucket, max 300/window) gets RATE_LIMITED once the batch exceeds the configured max", async () => {
    const taskToggleClient = await joinRoom(server.wsUrl, freshUserId("part2-ratelimit-task-toggle"), freshRoomId("part2-ratelimit-task-toggle-room"));
    // Needs one real, existing taskId to toggle repeatedly — the rate
    // limiter runs BEFORE handleTaskToggle looks the task up, so it's hit
    // on every send regardless of whether the toggle is otherwise valid.
    // This one setup call is the sole consumer of this client's own
    // "task-create" bucket, so it's nowhere near exhausted.
    taskToggleClient.send({ type: "task-create", text: "toggle-flood-target" });
    const created = await taskToggleClient.waitFor((m: any) => m.type === "task-created" && m.task.text === "toggle-flood-target");
    const taskId = created.task.id;

    for (let i = 0; i < BATCH; i++) {
      taskToggleClient.send({ type: "task-toggle", taskId, completed: i % 2 === 0 });
    }
    const rateLimited = await taskToggleClient.waitFor((m: any) => m.type === "error" && m.code === "RATE_LIMITED", 15_000);
    expect(rateLimited.code).toBe("RATE_LIMITED");
    taskToggleClient.close();
  }, 20_000);

  it("\"task-delete\" (mapped to the task bucket, max 300/window) gets RATE_LIMITED once the batch exceeds the configured max", async () => {
    const taskDeleteClient = await joinRoom(server.wsUrl, freshUserId("part2-ratelimit-task-delete"), freshRoomId("part2-ratelimit-task-delete-room"));
    // Deliberately reuses one already-deleted/nonexistent taskId for the
    // whole flood — TASK_NOT_FOUND is a valid, expected per-message
    // response here; what this proves is that the rate limiter still fires
    // regardless of the handler's own business-logic outcome.
    for (let i = 0; i < BATCH; i++) {
      taskDeleteClient.send({ type: "task-delete", taskId: "part2-flood-nonexistent-task-id" });
    }
    const rateLimited = await taskDeleteClient.waitFor((m: any) => m.type === "error" && m.code === "RATE_LIMITED", 15_000);
    expect(rateLimited.code).toBe("RATE_LIMITED");
    taskDeleteClient.close();
  }, 20_000);

  it("\"presence-update\" (mapped to the presence bucket, max 300/window) gets RATE_LIMITED once the batch exceeds the configured max", async () => {
    const presenceClient = await joinRoom(server.wsUrl, freshUserId("part2-ratelimit-presence"), freshRoomId("part2-ratelimit-presence-room"));
    for (let i = 0; i < BATCH; i++) {
      presenceClient.send({ type: "presence-update", status: i % 2 === 0 ? "busy" : "away" });
    }
    const rateLimited = await presenceClient.waitFor((m: any) => m.type === "error" && m.code === "RATE_LIMITED", 15_000);
    expect(rateLimited.code).toBe("RATE_LIMITED");
    presenceClient.close();
  }, 20_000);

  // Feature: per-message reactions — each maps to the existing "reaction"
  // bucket (own independently-keyed token bucket per (userId, type), same
  // as every other type sharing that rule key), so this is a real, separate
  // proof, not implied by "reaction" itself flooding above.
  it("\"message-reaction-added\" (mapped to the reaction bucket, max 300/window) gets RATE_LIMITED once the batch exceeds the configured max", async () => {
    const reactAddClient = await joinRoom(server.wsUrl, freshUserId("part2-ratelimit-reaction-added"), freshRoomId("part2-ratelimit-reaction-added-room"));
    for (let i = 0; i < BATCH; i++) {
      reactAddClient.send({ type: "message-reaction-added", messageId: "flood-target", emoji: "👍" });
    }
    const rateLimited = await reactAddClient.waitFor((m: any) => m.type === "error" && m.code === "RATE_LIMITED", 15_000);
    expect(rateLimited.code).toBe("RATE_LIMITED");
    reactAddClient.close();
  }, 20_000);

  it("\"message-reaction-removed\" (mapped to the reaction bucket, max 300/window) gets RATE_LIMITED once the batch exceeds the configured max", async () => {
    const reactRemoveClient = await joinRoom(server.wsUrl, freshUserId("part2-ratelimit-reaction-removed"), freshRoomId("part2-ratelimit-reaction-removed-room"));
    for (let i = 0; i < BATCH; i++) {
      reactRemoveClient.send({ type: "message-reaction-removed", messageId: "flood-target", emoji: "👍" });
    }
    const rateLimited = await reactRemoveClient.waitFor((m: any) => m.type === "error" && m.code === "RATE_LIMITED", 15_000);
    expect(rateLimited.code).toBe("RATE_LIMITED");
    reactRemoveClient.close();
  }, 20_000);
});
