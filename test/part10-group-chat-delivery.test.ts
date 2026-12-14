// -----------------------------------------------------------------------------
// PART 10 — Live verification: GROUP chat message delivery (3+ real
// members) and group permission enforcement.
//
// PART 1 (sections 1-6 below) confirms the six-type multi-device envelope-
// routing fix, per-message reactions, and polls all correctly extend to
// GROUP chat, not just the 1:1 pairs Part 9 already covers. Part 9's own
// "group" coverage was narrower than it looks — confirmed by reading it in
// full before writing this file, not assumed: its only group-SHAPED tests
// are live-chat-attachment's plaintext `payload` shape (still only a
// 2-client A/B room, never delivery to 3+ real members) and
// message-reaction-added/removed's 3-member delivery tests (which never
// proved self-sync for the reacting member's OWN other device, since every
// member in those tests had a single device). message-recall/message-edit/
// view-once-opened/message-read were never exercised with more than 2
// participants anywhere. This file closes those gaps. Every group room
// below has 3+ real joined members (a host plus at least two invited
// members), and every section that's device-routed (senderDeviceId/
// targetDeviceId, self-sync) connects at least one member with two real
// devices, mirroring Part 9's own "Multi-device envelope routing"/
// "Self-sync" blocks but inside an actual group room instead of a 1:1 pair.
//
// PART 2 (section 7) investigates whether this repo has ANY concept of
// "admin-only-send" (only a group's host/moderator may post messages), as
// opposed to "any joined member can send" — see that section's own doc
// comment for the investigation and its conclusion.
// -----------------------------------------------------------------------------

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { connectClient, type TestClient } from "./helpers/wsClient.js";
import { joinRoom, freshRoomId, freshUserId } from "./helpers/roomHelpers.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { redis } from "../src/redis/client.js";

// Matches server.ts's own pollVotesKey exactly (see Part 9's identical
// local copy and its doc comment on why the `{roomId:pollId}` hash tag
// exists — Redis Cluster slot-safety for the atomic CAST_VOTE_SCRIPT).
function pollVotesKey(roomId: string, pollId: string, optionId: string): string {
  return `poll:{${roomId}:${pollId}}:votes:${optionId}`;
}

describe("Part 10 — Group chat delivery + permission enforcement verification", () => {
  let server: TestServerHandle;

  beforeAll(async () => {
    server = await getTestServer();
  });

  describe("1. live-chat-message — group delivery (3+ members), device-routing, self-sync", () => {
    const roomId = freshRoomId("part10-text-room");
    const hostUser = freshUserId("part10-text-host");
    const memberA = freshUserId("part10-text-member-a");
    const memberB = freshUserId("part10-text-member-b");
    let host: TestClient;
    let deviceA1: TestClient;
    let deviceA2: TestClient; // memberA's second device — self-sync target
    let clientB: TestClient;

    beforeAll(async () => {
      host = await joinRoom(server.wsUrl, hostUser, roomId, { asHost: true, inviteeIds: [memberA, memberB] });

      const tokenA = signAccessToken({ subject: memberA });
      deviceA1 = await connectClient(server.wsUrl, tokenA, memberA);
      deviceA1.send({ type: "join", roomId, deviceId: "part10-text-a-device-1" });
      await deviceA1.waitFor((m: any) => m.type === "joined");

      deviceA2 = await connectClient(server.wsUrl, tokenA, memberA);
      deviceA2.send({ type: "join", roomId, deviceId: "part10-text-a-device-2" });
      await deviceA2.waitFor((m: any) => m.type === "joined");

      clientB = await joinRoom(server.wsUrl, memberB, roomId);
    });

    afterAll(() => {
      host.close();
      deviceA1.close();
      deviceA2.close();
      clientB.close();
    });

    it("PASS: a plaintext {text} live-chat-message from one member reaches EVERY other member (host + memberB), not just one peer", async () => {
      deviceA1.send({ type: "live-chat-message", text: "hello group from A", senderDeviceId: "part10-text-a-device-1" });
      const atHost = await host.waitFor((m: any) => m.type === "live-chat-message" && m.text === "hello group from A");
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-message" && m.text === "hello group from A");
      expect(atHost.userId).toBe(memberA);
      expect(atB.userId).toBe(memberA);
      expect(atHost.timestamp).toBe(atB.timestamp);
    });

    it("PASS: senderDeviceId survives relay to every OTHER member unmutated — device-routing fields work per-member in a group, not just per-pair", async () => {
      deviceA1.send({ type: "live-chat-message", text: "device routed group message", senderDeviceId: "part10-text-a-device-1" });
      const atHost = await host.waitFor((m: any) => m.type === "live-chat-message" && m.text === "device routed group message");
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-message" && m.text === "device routed group message");
      expect(atHost.senderDeviceId).toBe("part10-text-a-device-1");
      expect(atB.senderDeviceId).toBe("part10-text-a-device-1");
    });

    it("PASS: self-sync — memberA's OWN other device (deviceA2) also receives the group message, and the originator still gets its own echo too (live-chat-message has never excluded anyone) — same behavior Part 9 proved for 1:1, now confirmed inside a real group room", async () => {
      deviceA1.send({ type: "live-chat-message", text: "self-sync group check", senderDeviceId: "part10-text-a-device-1" });
      const atOtherDevice = await deviceA2.waitFor((m: any) => m.type === "live-chat-message" && m.text === "self-sync group check");
      expect(atOtherDevice.userId).toBe(memberA);
      const atOriginator = await deviceA1.waitFor((m: any) => m.type === "live-chat-message" && m.text === "self-sync group check");
      expect(atOriginator.userId).toBe(memberA);
    });

    it("PASS: an opaque {envelope} live-chat-message also reaches every member of the group, byte-for-byte, unmutated", async () => {
      const envelope = { blob: "group-envelope-opaque-content", n: 42 };
      host.send({ type: "live-chat-message", envelope, id: "part10-text-envelope-001" });
      const atA = await deviceA1.waitFor((m: any) => m.type === "live-chat-message" && m.id === "part10-text-envelope-001");
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-message" && m.id === "part10-text-envelope-001");
      expect(atA.envelope).toEqual(envelope);
      expect(atB.envelope).toEqual(envelope);
    });
  });

  describe("2. live-chat-attachment (plaintext payload shape, matching group text's own plaintext boundary) — group delivery to 3+ members, self-sync, and location/contact sharing", () => {
    const roomId = freshRoomId("part10-attach-room");
    const hostUser = freshUserId("part10-attach-host");
    const memberA = freshUserId("part10-attach-member-a");
    const memberB = freshUserId("part10-attach-member-b");
    let host: TestClient;
    let deviceA1: TestClient;
    let deviceA2: TestClient;
    let clientB: TestClient;

    beforeAll(async () => {
      host = await joinRoom(server.wsUrl, hostUser, roomId, { asHost: true, inviteeIds: [memberA, memberB] });

      const tokenA = signAccessToken({ subject: memberA });
      deviceA1 = await connectClient(server.wsUrl, tokenA, memberA);
      deviceA1.send({ type: "join", roomId, deviceId: "part10-attach-a-device-1" });
      await deviceA1.waitFor((m: any) => m.type === "joined");

      deviceA2 = await connectClient(server.wsUrl, tokenA, memberA);
      deviceA2.send({ type: "join", roomId, deviceId: "part10-attach-a-device-2" });
      await deviceA2.waitFor((m: any) => m.type === "joined");

      clientB = await joinRoom(server.wsUrl, memberB, roomId);
    });

    afterAll(() => {
      host.close();
      deviceA1.close();
      deviceA2.close();
      clientB.close();
    });

    it("PASS: a real attachment payload (image, matching fileEncryption.ts's shape) reaches EVERY other member of the group", async () => {
      const payload = {
        kind: "attachment",
        attachmentType: "image",
        cdnUrl: "https://cdn.example.com/images/part10-group.enc",
        fileKeyB64: "WFlaMTIzNDU2Nzg5MGFiY2RlZmdoaWprbG1ub3BxcnN0dXY=",
        fileIvB64: "YWJjZGVmZ2hpams=",
        mimeType: "image/jpeg",
        width: 1080,
        height: 1920,
      };
      deviceA1.send({ type: "live-chat-attachment", payload, id: "part10-attach-image-001", senderDeviceId: "part10-attach-a-device-1" });
      const atHost = await host.waitFor((m: any) => m.type === "live-chat-attachment" && m.id === "part10-attach-image-001");
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-attachment" && m.id === "part10-attach-image-001");
      expect(atHost.payload).toEqual(payload);
      expect(atB.payload).toEqual(payload);
      expect(atHost.envelope).toBeUndefined();
    });

    it("PASS: self-sync — the sender's own OTHER device also receives the attachment", async () => {
      deviceA1.send({
        type: "live-chat-attachment",
        payload: { kind: "attachment", cdnUrl: "https://cdn.example.com/x2.enc" },
        id: "part10-attach-selfsync-001",
      });
      const atOtherDevice = await deviceA2.waitFor((m: any) => m.type === "live-chat-attachment" && m.id === "part10-attach-selfsync-001");
      expect(atOtherDevice.userId).toBe(memberA);
    });

    it("PASS: location sharing (via live-chat-attachment's plaintext payload) reaches every group member with exact coordinates intact", async () => {
      const payload = { kind: "location", lat: 17.385, lng: 78.4867, label: "Hyderabad" };
      deviceA1.send({ type: "live-chat-attachment", payload, id: "part10-location-001" });
      const atHost = await host.waitFor((m: any) => m.type === "live-chat-attachment" && m.id === "part10-location-001");
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-attachment" && m.id === "part10-location-001");
      expect(atHost.payload).toEqual(payload);
      expect(atB.payload).toEqual(payload);
    });

    it("PASS: contact sharing (via live-chat-attachment's plaintext payload) reaches every group member with the shared contact's fields intact", async () => {
      const payload = { kind: "contact", name: "Jane Doe", phone: "+91XXXXXXXXXX" };
      deviceA1.send({ type: "live-chat-attachment", payload, id: "part10-contact-001" });
      const atHost = await host.waitFor((m: any) => m.type === "live-chat-attachment" && m.id === "part10-contact-001");
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-attachment" && m.id === "part10-contact-001");
      expect(atHost.payload).toEqual(payload);
      expect(atB.payload).toEqual(payload);
    });
  });

  describe("3. message-recall / message-edit / view-once-opened — group delivery (3+ members), self-sync, no echo to originator", () => {
    const roomId = freshRoomId("part10-lifecycle-room");
    const hostUser = freshUserId("part10-lifecycle-host");
    const memberA = freshUserId("part10-lifecycle-member-a");
    const memberB = freshUserId("part10-lifecycle-member-b");
    let host: TestClient;
    let deviceA1: TestClient;
    let deviceA2: TestClient;
    let clientB: TestClient;

    beforeAll(async () => {
      host = await joinRoom(server.wsUrl, hostUser, roomId, { asHost: true, inviteeIds: [memberA, memberB] });

      const tokenA = signAccessToken({ subject: memberA });
      deviceA1 = await connectClient(server.wsUrl, tokenA, memberA);
      deviceA1.send({ type: "join", roomId, deviceId: "part10-lc-a-device-1" });
      await deviceA1.waitFor((m: any) => m.type === "joined");

      deviceA2 = await connectClient(server.wsUrl, tokenA, memberA);
      deviceA2.send({ type: "join", roomId, deviceId: "part10-lc-a-device-2" });
      await deviceA2.waitFor((m: any) => m.type === "joined");

      clientB = await joinRoom(server.wsUrl, memberB, roomId);
    });

    afterAll(() => {
      host.close();
      deviceA1.close();
      deviceA2.close();
      clientB.close();
    });

    it("PASS: message-recall reaches EVERY other group member (host AND memberB), self-syncs to the sender's own other device, and still excludes only the originating connection", async () => {
      const beforeOriginator = deviceA1.received.length;
      deviceA1.send({ type: "message-recall", envelope: { messageId: "part10-lc-recall-target", action: "recall" } });

      const atHost = await host.waitFor((m: any) => m.type === "message-recall" && m.envelope.messageId === "part10-lc-recall-target");
      const atB = await clientB.waitFor((m: any) => m.type === "message-recall" && m.envelope.messageId === "part10-lc-recall-target");
      const atOtherDevice = await deviceA2.waitFor((m: any) => m.type === "message-recall" && m.envelope.messageId === "part10-lc-recall-target");
      expect(atHost.userId).toBe(memberA);
      expect(atB.userId).toBe(memberA);
      expect(atOtherDevice.userId).toBe(memberA);

      await new Promise((r) => setTimeout(r, 200));
      const originatorSawOwn = deviceA1.received.slice(beforeOriginator).some((m: any) => m.type === "message-recall");
      expect(originatorSawOwn).toBe(false);
    });

    it("PASS: message-edit — same group-delivery/self-sync/no-echo behavior", async () => {
      const beforeOriginator = deviceA1.received.length;
      deviceA1.send({ type: "message-edit", envelope: { messageId: "part10-lc-edit-target", newText: "edited group text" } });

      const atHost = await host.waitFor((m: any) => m.type === "message-edit" && m.envelope.messageId === "part10-lc-edit-target");
      const atB = await clientB.waitFor((m: any) => m.type === "message-edit" && m.envelope.messageId === "part10-lc-edit-target");
      const atOtherDevice = await deviceA2.waitFor((m: any) => m.type === "message-edit" && m.envelope.messageId === "part10-lc-edit-target");
      expect(atHost.envelope.newText).toBe("edited group text");
      expect(atB.envelope.newText).toBe("edited group text");
      expect(atOtherDevice.envelope.newText).toBe("edited group text");

      await new Promise((r) => setTimeout(r, 200));
      const originatorSawOwn = deviceA1.received.slice(beforeOriginator).some((m: any) => m.type === "message-edit");
      expect(originatorSawOwn).toBe(false);
    });

    it("PASS: view-once-opened — same group-delivery/self-sync/no-echo behavior", async () => {
      const beforeOriginator = deviceA1.received.length;
      deviceA1.send({ type: "view-once-opened", envelope: { messageId: "part10-lc-viewonce-target" } });

      const atHost = await host.waitFor((m: any) => m.type === "view-once-opened" && m.envelope.messageId === "part10-lc-viewonce-target");
      const atB = await clientB.waitFor((m: any) => m.type === "view-once-opened" && m.envelope.messageId === "part10-lc-viewonce-target");
      const atOtherDevice = await deviceA2.waitFor((m: any) => m.type === "view-once-opened" && m.envelope.messageId === "part10-lc-viewonce-target");
      expect(atHost.userId).toBe(memberA);
      expect(atB.userId).toBe(memberA);
      expect(atOtherDevice.userId).toBe(memberA);

      await new Promise((r) => setTimeout(r, 200));
      const originatorSawOwn = deviceA1.received.slice(beforeOriginator).some((m: any) => m.type === "view-once-opened");
      expect(originatorSawOwn).toBe(false);
    });
  });

  describe("4. message-read — architecturally 1:1-only by main-app convention (messageReadMessageSchema's own doc comment: broadcastEncryptedEnvelope no-ops for group chats); confirms the SERVER itself imposes no room-size/topology check of its own", () => {
    const roomId = freshRoomId("part10-read-room");
    const hostUser = freshUserId("part10-read-host");
    const memberA = freshUserId("part10-read-member-a");
    const memberB = freshUserId("part10-read-member-b");
    let host: TestClient;
    let clientA: TestClient;
    let clientB: TestClient;

    beforeAll(async () => {
      host = await joinRoom(server.wsUrl, hostUser, roomId, { asHost: true, inviteeIds: [memberA, memberB] });
      clientA = await joinRoom(server.wsUrl, memberA, roomId);
      clientB = await joinRoom(server.wsUrl, memberB, roomId);
    });

    afterAll(() => {
      host.close();
      clientA.close();
      clientB.close();
    });

    it("INFORMATIONAL (not a bug): sent in a 3-member room, message-read is mechanically relayed to every OTHER member exactly like a 1:1 send would be (excluding only the originating connection) — this server has no code path that checks room size/member-count before relaying it. Real main-app clients never actually trigger this scenario in a group chat (their own broadcastEncryptedEnvelope no-ops for isGroupChat before ever sending), so this doesn't occur in practice; this test only proves the absence of server-side enforcement, for completeness, matching what the task asked to confirm rather than assume.", async () => {
      const beforeOriginator = clientA.received.length;
      clientA.send({ type: "message-read", envelope: { messageId: "part10-read-target", readAt: new Date().toISOString() } });

      const atHost = await host.waitFor((m: any) => m.type === "message-read" && m.envelope.messageId === "part10-read-target");
      const atB = await clientB.waitFor((m: any) => m.type === "message-read" && m.envelope.messageId === "part10-read-target");
      expect(atHost.userId).toBe(memberA);
      expect(atB.userId).toBe(memberA);

      await new Promise((r) => setTimeout(r, 200));
      const originatorSawOwn = clientA.received.slice(beforeOriginator).some((m: any) => m.type === "message-read");
      expect(originatorSawOwn).toBe(false);
    });
  });

  describe("5. message-reaction-added / message-reaction-removed (group plaintext shape) — self-sync for the reacting member's own OTHER device (not covered by Part 9's group reaction tests, which only used single-device members)", () => {
    const roomId = freshRoomId("part10-reaction-room");
    const hostUser = freshUserId("part10-reaction-host");
    const memberA = freshUserId("part10-reaction-member-a");
    const memberB = freshUserId("part10-reaction-member-b");
    let host: TestClient;
    let deviceA1: TestClient;
    let deviceA2: TestClient;
    let clientB: TestClient;

    beforeAll(async () => {
      host = await joinRoom(server.wsUrl, hostUser, roomId, { asHost: true, inviteeIds: [memberA, memberB] });

      const tokenA = signAccessToken({ subject: memberA });
      deviceA1 = await connectClient(server.wsUrl, tokenA, memberA);
      deviceA1.send({ type: "join", roomId, deviceId: "part10-react-a-device-1" });
      await deviceA1.waitFor((m: any) => m.type === "joined");

      deviceA2 = await connectClient(server.wsUrl, tokenA, memberA);
      deviceA2.send({ type: "join", roomId, deviceId: "part10-react-a-device-2" });
      await deviceA2.waitFor((m: any) => m.type === "joined");

      clientB = await joinRoom(server.wsUrl, memberB, roomId);
    });

    afterAll(() => {
      host.close();
      deviceA1.close();
      deviceA2.close();
      clientB.close();
    });

    it("PASS: message-reaction-added (plaintext messageId/emoji) reaches every OTHER group member AND the reactor's own other device, but not the originating connection", async () => {
      const beforeOriginator = deviceA1.received.length;
      deviceA1.send({ type: "message-reaction-added", messageId: "part10-react-target", emoji: "🔥" });

      const atHost = await host.waitFor((m: any) => m.type === "message-reaction-added" && m.messageId === "part10-react-target");
      const atB = await clientB.waitFor((m: any) => m.type === "message-reaction-added" && m.messageId === "part10-react-target");
      const atOtherDevice = await deviceA2.waitFor((m: any) => m.type === "message-reaction-added" && m.messageId === "part10-react-target");
      expect(atHost.userId).toBe(memberA);
      expect(atB.userId).toBe(memberA);
      expect(atOtherDevice.userId).toBe(memberA);
      expect(atHost.envelope).toBeUndefined();

      await new Promise((r) => setTimeout(r, 200));
      const originatorSawOwn = deviceA1.received.slice(beforeOriginator).some((m: any) => m.type === "message-reaction-added");
      expect(originatorSawOwn).toBe(false);
    });

    it("PASS: message-reaction-removed — same group-delivery/self-sync/no-echo behavior", async () => {
      const beforeOriginator = deviceA1.received.length;
      deviceA1.send({ type: "message-reaction-removed", messageId: "part10-react-target", emoji: "🔥" });

      const atHost = await host.waitFor((m: any) => m.type === "message-reaction-removed" && m.messageId === "part10-react-target");
      const atB = await clientB.waitFor((m: any) => m.type === "message-reaction-removed" && m.messageId === "part10-react-target");
      const atOtherDevice = await deviceA2.waitFor((m: any) => m.type === "message-reaction-removed" && m.messageId === "part10-react-target");
      expect(atHost.userId).toBe(memberA);
      expect(atB.userId).toBe(memberA);
      expect(atOtherDevice.userId).toBe(memberA);

      await new Promise((r) => setTimeout(r, 200));
      const originatorSawOwn = deviceA1.received.slice(beforeOriginator).some((m: any) => m.type === "message-reaction-removed");
      expect(originatorSawOwn).toBe(false);
    });
  });

  describe("6. Polls — group context with 3+ real members, non-host start/end authorization fix (Part 9's own \"6b\" block only ever used a 2-member room: 1 host + 1 member)", () => {
    const roomId = freshRoomId("part10-poll-room");
    const hostUser = freshUserId("part10-poll-host");
    const memberA = freshUserId("part10-poll-member-a");
    const memberB = freshUserId("part10-poll-member-b");
    const memberC = freshUserId("part10-poll-member-c");
    let host: TestClient;
    let clientA: TestClient;
    let clientB: TestClient;
    let clientC: TestClient;

    beforeAll(async () => {
      host = await joinRoom(server.wsUrl, hostUser, roomId, { asHost: true, inviteeIds: [memberA, memberB, memberC] });
      clientA = await joinRoom(server.wsUrl, memberA, roomId);
      clientB = await joinRoom(server.wsUrl, memberB, roomId);
      clientC = await joinRoom(server.wsUrl, memberC, roomId);
    });

    afterAll(() => {
      host.close();
      clientA.close();
      clientB.close();
      clientC.close();
    });

    it("FIX (group context, 3+ real members): a non-host member can start a poll, and it reaches EVERY other real member (host, memberB, memberC)", async () => {
      clientA.send({
        type: "poll-start",
        question: "Group poll: best time to play?",
        options: [
          { id: "opt-a", text: "Evening" },
          { id: "opt-b", text: "Night" },
        ],
      });
      const started = await clientA.waitFor((m: any) => m.type === "poll-started");
      expect(started.startedBy).toBe(memberA);

      const atHost = await host.waitFor((m: any) => m.type === "poll-started" && m.pollId === started.pollId);
      const atB = await clientB.waitFor((m: any) => m.type === "poll-started" && m.pollId === started.pollId);
      const atC = await clientC.waitFor((m: any) => m.type === "poll-started" && m.pollId === started.pollId);
      expect(atHost.pollId).toBe(started.pollId);
      expect(atB.pollId).toBe(started.pollId);
      expect(atC.pollId).toBe(started.pollId);
    });

    it("PASS: votes from THREE different real members (host, memberB, memberC — none of them the poll's own starter) are all correctly counted", async () => {
      const started = clientA.received.find((m: any) => m.type === "poll-started") as any;
      host.send({ type: "poll-vote", pollId: started.pollId, optionId: "opt-a" });
      clientB.send({ type: "poll-vote", pollId: started.pollId, optionId: "opt-b" });
      clientC.send({ type: "poll-vote", pollId: started.pollId, optionId: "opt-a" });

      await host.waitFor((m: any) => m.type === "poll-vote-update" && m.votedBy === hostUser);
      await clientB.waitFor((m: any) => m.type === "poll-vote-update" && m.votedBy === memberB);
      await clientC.waitFor((m: any) => m.type === "poll-vote-update" && m.votedBy === memberC);
      await new Promise((r) => setTimeout(r, 200));

      const optAMembers = await redis.smembers(pollVotesKey(roomId, started.pollId, "opt-a"));
      const optBMembers = await redis.smembers(pollVotesKey(roomId, started.pollId, "opt-b"));
      expect(optAMembers).toEqual(expect.arrayContaining([hostUser, memberC]));
      expect(optBMembers).toEqual(expect.arrayContaining([memberB]));
    });

    it("FIX (group context): the SAME non-host member who started the poll can end it, and every other real member (not just one) sees poll-ended", async () => {
      const started = clientA.received.find((m: any) => m.type === "poll-started") as any;
      clientA.send({ type: "poll-end", pollId: started.pollId });

      const endedAtA = await clientA.waitFor((m: any) => m.type === "poll-ended" && m.pollId === started.pollId);
      const endedAtHost = await host.waitFor((m: any) => m.type === "poll-ended" && m.pollId === started.pollId);
      const endedAtB = await clientB.waitFor((m: any) => m.type === "poll-ended" && m.pollId === started.pollId);
      expect(endedAtA.endedBy).toBe(memberA);
      expect(endedAtHost.endedBy).toBe(memberA);
      expect(endedAtB.endedBy).toBe(memberA);
    });
  });

  // ---------------------------------------------------------------------
  // PART 2 — Investigation: does "admin-only-send" (only a group's host/
  // moderator may post messages) exist as an enforceable concept anywhere
  // in this repo today?
  //
  // Investigated by reading source before writing any test here, not
  // assumed:
  //   1. `room_members.role` ('host'|'moderator'|'member', CHECK-
  //      constrained by migration 1731600000000_3b-room-roles-capacity-
  //      lock.cjs) is the only per-room permission concept this repo has
  //      for a room's own membership. Grep-confirmed: it is read by
  //      `canManageStreamChat`/`isHostOrModerator`/`canLockRoom`/
  //      `canMuteParticipant`/`canRemoveParticipant` — all of which gate
  //      STREAM-MANAGEMENT or CALL-CONTROL actions (pin-message,
  //      set-slow-mode, guest-approve/reject, host-lock-room,
  //      host-mute-participant, host-remove-participant). NONE of them are
  //      consulted by handleLiveChatMessage/handleLiveChatAttachment/
  //      handleMessageRecall/handleMessageEdit/handleViewOnceOpened/
  //      handleMessageRead/handleMessageReactionAdded/
  //      handleMessageReactionRemoved/handlePollStart(after the poll-
  //      authorization fix)/handlePollVote — grep-confirmed every one of
  //      those handlers' ONLY gate is `getClientInfo(socket)` returning
  //      non-null, i.e. "is this connection already joined to the room,"
  //      exactly like task-create/task-toggle/task-delete (see CLAUDE.md's
  //      "Fix: poll-authorization gap" section for the same reasoning
  //      already applied to polls).
  //   2. `group_members.role` (a SEPARATE table, migration
  //      1731700000000_e3-group-encryption.cjs) is not a room-chat concept
  //      at all — it tracks membership in an E3 Sender Key distribution
  //      group (groupKeyRegistry.ts), always inserted as 'member' with no
  //      promotion path anywhere (grep-confirmed: zero `UPDATE
  //      group_members SET role` anywhere in src/), and is read only by
  //      membership checks that gate key-bundle fetch/rotation, never
  //      message sending.
  //   3. `host-mute-participant` (roomAuthorizationService.
  //      canMuteParticipant) broadcasts `participant-mute-changed` — a
  //      CALL-AUDIO mute signal main-app's client is expected to honor
  //      locally for the target's mic. It has no interaction with any
  //      chat-sending handler; a "muted" participant is not blocked
  //      server-side from sending any of the message types above.
  //
  // Conclusion: "admin-only-send" is a missing feature, not a bug — no
  // code path anywhere in this repo has ever attempted to gate group
  // message-sending by role. This isn't a design choice with evidence
  // either way (no rejected-attempt code, no half-built check, no
  // room-settings column reserved for it) — it simply was never built.
  // The tests below pin CURRENT behavior (any joined member, any role,
  // sends freely) as a live-verified fact, not a claim about what SHOULD
  // happen — paired with a contrast test proving the actions this repo
  // DOES gate really are still enforced, so the absence above reads as a
  // genuine finding rather than a broken predicate that would let
  // anything through silently.
  // ---------------------------------------------------------------------
  describe("7. Group permission enforcement — investigation: 'admin-only-send' does not exist (feature gap, not a bug)", () => {
    const roomId = freshRoomId("part10-permcheck-room");
    const hostUser = freshUserId("part10-permcheck-host");
    const memberUser = freshUserId("part10-permcheck-member");
    let host: TestClient;
    let member: TestClient;

    beforeAll(async () => {
      host = await joinRoom(server.wsUrl, hostUser, roomId, { asHost: true, inviteeIds: [memberUser] });
      member = await joinRoom(server.wsUrl, memberUser, roomId);
    });

    afterAll(() => {
      host.close();
      member.close();
    });

    it("FINDING (informational, confirms current behavior): room_members persists the plain participant as role='member', not 'host'/'moderator'", async () => {
      const { rows } = await pool.query("SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2", [roomId, memberUser]);
      expect(rows[0]?.role).toBe("member");
    });

    it("FINDING: a plain 'member'-role participant can freely send live-chat-message, live-chat-attachment, message-recall, message-reaction-added, and poll-start — no server-side gate exists to restrict any of these to hosts/moderators", async () => {
      member.send({ type: "live-chat-message", text: "plain member group text" });
      await host.waitFor((m: any) => m.type === "live-chat-message" && m.text === "plain member group text");

      member.send({
        type: "live-chat-attachment",
        payload: { kind: "attachment", cdnUrl: "https://cdn.example.com/x.enc" },
        id: "part10-permcheck-attach",
      });
      await host.waitFor((m: any) => m.type === "live-chat-attachment" && m.id === "part10-permcheck-attach");

      member.send({ type: "message-recall", envelope: { probe: "part10-permcheck-recall" } });
      await host.waitFor((m: any) => m.type === "message-recall" && m.envelope.probe === "part10-permcheck-recall");

      member.send({ type: "message-reaction-added", messageId: "part10-permcheck-react", emoji: "👍" });
      await host.waitFor((m: any) => m.type === "message-reaction-added" && m.messageId === "part10-permcheck-react");

      member.send({
        type: "poll-start",
        question: "plain member poll?",
        options: [
          { id: "a", text: "yes" },
          { id: "b", text: "no" },
        ],
      });
      const started = await host.waitFor((m: any) => m.type === "poll-started");
      expect(started.startedBy).toBe(memberUser);
    });

    it("SCOPE CHECK (contrast): the SAME plain member is correctly rejected UNAUTHORIZED for the genuinely host-gated actions this repo DOES enforce (pin-message, host-mute-participant) — proves the absence of a chat-send gate above is a real finding, not a broken test that would let anything through", async () => {
      member.send({ type: "pin-message", messageId: "part10-permcheck-pin-probe" });
      const pinErr = await member.waitFor((m: any) => m.type === "error");
      expect(pinErr.code).toBe("UNAUTHORIZED");

      member.send({ type: "host-mute-participant", targetId: hostUser, muted: true });
      const muteErr = await member.waitFor((m: any) => m.type === "error");
      expect(muteErr.code).toBe("UNAUTHORIZED");
    });
  });
});
