// -----------------------------------------------------------------------------
// PART 3 — Broadcast excludeUserId correctness.
//
// For every broadcast-style handler (src/redis/roomState.ts's
// broadcastToRoom, used across server.ts), this connects 3+ real WS
// clients to a real room, triggers the broadcast, and asserts EXACTLY
// which connections receive it — both "do other members get it" (always
// expected) AND "does the sender get its own broadcast echoed back",
// which is the dimension CLAUDE.md documents as a deliberate, per-type
// decision (some yes, some no) but that turns out to be applied
// inconsistently across otherwise-similar message types — see the
// "FINDING" tests below.
// -----------------------------------------------------------------------------

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { connectClient, type TestClient } from "./helpers/wsClient.js";
import { joinRoom, freshRoomId, freshUserId, seqCounter, relayEnvelope, inviteToRoom } from "./helpers/roomHelpers.js";
import { signAccessToken } from "./helpers/testAuth.js";

/** Did `client` receive a message matching `predicate` within a short settle window? Unlike TestClient.waitFor (which is for "assert this WILL arrive"), this is for "assert this did NOT arrive" — it has to actually wait out a window rather than resolve instantly on absence. */
async function receivedWithinWindow(client: TestClient, predicate: (m: any) => boolean, windowMs = 1200): Promise<boolean> {
  const already = client.received.some(predicate);
  if (already) return true;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(client.received.some(predicate)), windowMs);
    void timer;
  });
}

describe("Part 3 — broadcast excludeUserId correctness", () => {
  let server: TestServerHandle;
  const roomId = freshRoomId("part3-room");
  const hostUserId = freshUserId("part3-host");
  const memberAUserId = freshUserId("part3-memberA");
  const memberBUserId = freshUserId("part3-memberB");

  let host: TestClient;
  let memberA: TestClient;
  let memberB: TestClient;
  const hostSeq = seqCounter();
  const memberASeq = seqCounter();

  beforeAll(async () => {
    server = await getTestServer();
    host = await joinRoom(server.wsUrl, hostUserId, roomId, { asHost: true, inviteeIds: [memberAUserId, memberBUserId] });
    memberA = await joinRoom(server.wsUrl, memberAUserId, roomId);
    memberB = await joinRoom(server.wsUrl, memberBUserId, roomId);
  });

  afterAll(() => {
    host.close();
    memberA.close();
    memberB.close();
  });

  describe("join -> \"user-joined\" (excludes the joiner — matches messageSchemas.ts/server.ts's documented design: the joiner gets a separate direct \"joined\" ack instead)", () => {
    it("the joiner does NOT receive its own \"user-joined\" broadcast; other members DO", async () => {
      const joinerUserId = freshUserId("part3-joiner");
      await inviteToRoom(roomId, hostUserId, joinerUserId);
      const joiner = await joinRoom(server.wsUrl, joinerUserId, roomId);

      // memberB's delivery is a separate socket from the joiner's own
      // "joined" ack — both are dispatched synchronously server-side, but
      // network delivery to each distinct client is independent, so this
      // must be explicitly awaited rather than checked synchronously right
      // after joinRoom() resolves (a race, not a real finding).
      const othersMsg = await memberB.waitFor((m: any) => m.type === "user-joined" && m.userId === joinerUserId);
      expect(othersMsg.userId).toBe(joinerUserId);

      const sawOwnUserJoined = joiner.received.some((m: any) => m.type === "user-joined" && m.userId === joinerUserId);
      expect(sawOwnUserJoined).toBe(false);

      joiner.close();
    });
  });

  describe("leave -> \"user-left\" (leaver is naturally absent — already removed from room state before the broadcast, not via an excludeUserId param)", () => {
    it("the leaver's own (already-closing) connection is not counted; other members receive it", async () => {
      const leaverUserId = freshUserId("part3-leaver");
      await inviteToRoom(roomId, hostUserId, leaverUserId);
      const leaver = await joinRoom(server.wsUrl, leaverUserId, roomId);
      leaver.send({ type: "leave" });
      const msg = await memberB.waitFor((m: any) => m.type === "user-left" && m.userId === leaverUserId);
      expect(msg.userId).toBe(leaverUserId);
      leaver.close();
    });
  });

  describe("relay broadcast (offer/answer/ice-candidate/etc. with no targetId -> handleRelay) excludes the sender", () => {
    it("offer sent with no targetId: sender does NOT receive it back; other members DO", async () => {
      const beforeA = memberA.received.length;
      const beforeB = memberB.received.length;
      memberA.send({ type: "offer", ...relayEnvelope(memberASeq), sdp: { type: "offer", sdp: "v=0\r\no=- 9 9 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n" } });
      const msg = await memberB.waitFor((m: any) => m.type === "offer" && m.senderId === memberAUserId);
      expect(msg.senderId).toBe(memberAUserId);

      const senderSawOwnOffer = memberA.received.slice(beforeA).some((m: any) => m.type === "offer" && m.senderId === memberAUserId);
      expect(senderSawOwnOffer).toBe(false);
      void beforeB;
    });
  });

  describe("message-recall / message-edit / view-once-opened exclude the ORIGINATING CONNECTION (single-connection scope — see test/part9-chat-content-delivery.test.ts's \"Self-sync\" block for the multi-device angle: since the self-sync fix, this is excludeConnectionId, not excludeUserId, so it excludes only the one socket that sent it, not every device of that user)", () => {
    it("message-recall: sender does NOT receive it back; other members DO", async () => {
      const beforeA = memberA.received.length;
      memberA.send({ type: "message-recall", envelope: { probe: "recall" } });
      await memberB.waitFor((m: any) => m.type === "message-recall" && m.userId === memberAUserId);
      const senderSawOwn = memberA.received.slice(beforeA).some((m: any) => m.type === "message-recall" && m.userId === memberAUserId);
      expect(senderSawOwn).toBe(false);
    });

    it("message-edit: sender does NOT receive it back; other members DO", async () => {
      const beforeA = memberA.received.length;
      memberA.send({ type: "message-edit", envelope: { probe: "edit" } });
      await memberB.waitFor((m: any) => m.type === "message-edit" && m.userId === memberAUserId);
      const senderSawOwn = memberA.received.slice(beforeA).some((m: any) => m.type === "message-edit" && m.userId === memberAUserId);
      expect(senderSawOwn).toBe(false);
    });

    it("view-once-opened: sender does NOT receive it back; other members DO", async () => {
      const beforeA = memberA.received.length;
      memberA.send({ type: "view-once-opened", envelope: { probe: "viewonce" } });
      await memberB.waitFor((m: any) => m.type === "view-once-opened" && m.userId === memberAUserId);
      const senderSawOwn = memberA.received.slice(beforeA).some((m: any) => m.type === "view-once-opened" && m.userId === memberAUserId);
      expect(senderSawOwn).toBe(false);
    });

    it("FIX: message-read follows the same exclude-the-ORIGINATING-CONNECTION convention as message-recall/message-edit/view-once-opened (the reader's own connection already knows locally that it read the message)", async () => {
      const beforeA = memberA.received.length;
      memberA.send({ type: "message-read", envelope: { probe: "read" } });
      await memberB.waitFor((m: any) => m.type === "message-read" && m.userId === memberAUserId);
      const senderSawOwn = memberA.received.slice(beforeA).some((m: any) => m.type === "message-read" && m.userId === memberAUserId);
      expect(senderSawOwn).toBe(false);
    });

    it("Feature: message-reaction-added follows the same exclude-the-ORIGINATING-CONNECTION convention (the reacting connection already knows locally that it added the reaction)", async () => {
      const beforeA = memberA.received.length;
      memberA.send({ type: "message-reaction-added", messageId: "part3-reaction-probe", emoji: "🧪" });
      await memberB.waitFor((m: any) => m.type === "message-reaction-added" && m.userId === memberAUserId);
      const senderSawOwn = memberA.received.slice(beforeA).some((m: any) => m.type === "message-reaction-added" && m.userId === memberAUserId);
      expect(senderSawOwn).toBe(false);
    });

    it("Feature: message-reaction-removed follows the same exclude-the-ORIGINATING-CONNECTION convention", async () => {
      const beforeA = memberA.received.length;
      memberA.send({ type: "message-reaction-removed", messageId: "part3-reaction-probe", emoji: "🧪" });
      await memberB.waitFor((m: any) => m.type === "message-reaction-removed" && m.userId === memberAUserId);
      const senderSawOwn = memberA.received.slice(beforeA).some((m: any) => m.type === "message-reaction-removed" && m.userId === memberAUserId);
      expect(senderSawOwn).toBe(false);
    });
  });

  describe("FIX: live-chat-attachment includes the actor (no excludeUserId) — same reasoning as live-chat-message: no dedicated ack, and the sender's own other devices need the self-sync copy", () => {
    it("live-chat-attachment: sender DOES receive its own broadcast back (echoed)", async () => {
      memberA.send({ type: "live-chat-attachment", envelope: { probe: "attachment-exclude" }, id: "part3-attach-probe" });
      await memberB.waitFor((m: any) => m.type === "live-chat-attachment" && m.userId === memberAUserId);
      const senderOwnCopy = await memberA.waitFor((m: any) => m.type === "live-chat-attachment" && m.userId === memberAUserId);
      expect(senderOwnCopy.envelope.probe).toBe("attachment-exclude");
    });
  });

  describe("RESOLVED (verification pass): live-chat-message, reaction, and stream-chat-message do NOT exclude the sender — investigated against message-recall/message-edit/view-once-opened above (which DO) and confirmed INTENTIONAL, not a bug. None of these three has a separate direct ack (matching this codebase's dominant no-ack-=>-include-actor pattern — reaction is CLAUDE.md's own cited precedent for it), and live-chat-message/stream-chat-message additionally need the broadcast copy to learn the server-stamped timestamp / server-generated messageId, which recall/edit/view-once-opened never need since they only ever reference a message the sender already fully knows. See the doc comments on handleLiveChatMessage/handleReaction/handleStreamChatMessage in server.ts.", () => {
    it("live-chat-message: sender DOES receive its own broadcast back (echoed)", async () => {
      memberA.send({ type: "live-chat-message", text: "part3 exclude probe" });
      await memberB.waitFor((m: any) => m.type === "live-chat-message" && m.userId === memberAUserId);
      const senderOwnCopy = await memberA.waitFor((m: any) => m.type === "live-chat-message" && m.userId === memberAUserId);
      expect(senderOwnCopy.text).toBe("part3 exclude probe");
    });

    it("reaction: sender DOES receive its own broadcast back (echoed)", async () => {
      const beforeA = memberA.received.length;
      memberA.send({ type: "reaction", emoji: "🧪" });
      await memberB.waitFor((m: any) => m.type === "reaction" && m.userId === memberAUserId && m.emoji === "🧪");
      const senderOwnCopy = await memberA.waitFor((m: any) => m.type === "reaction" && m.userId === memberAUserId && m.emoji === "🧪");
      expect(senderOwnCopy.emoji).toBe("🧪");
      void beforeA;
    });

    it("stream-chat-message: sender DOES receive its own broadcast back (echoed)", async () => {
      memberA.send({ type: "stream-chat-message", text: "part3 stream chat exclude probe" });
      await memberB.waitFor((m: any) => m.type === "stream-chat-message" && m.userId === memberAUserId);
      const senderOwnCopy = await memberA.waitFor((m: any) => m.type === "stream-chat-message" && m.userId === memberAUserId);
      expect(senderOwnCopy.userId).toBe(memberAUserId);
    });
  });

  describe("host/moderator room-control broadcasts include the actor (no excludeUserId) — pin-message, unpin-message, set-slow-mode, host-mute-participant, room-lock-changed", () => {
    it("pin-message: acting host DOES receive \"message-pinned\" back", async () => {
      host.send({ type: "pin-message", messageId: "part3-pin-probe" });
      await memberA.waitFor((m: any) => m.type === "message-pinned" && m.messageId === "part3-pin-probe");
      const hostOwnCopy = await host.waitFor((m: any) => m.type === "message-pinned" && m.messageId === "part3-pin-probe");
      expect(hostOwnCopy.messageId).toBe("part3-pin-probe");
    });

    it("unpin-message: acting host DOES receive \"message-unpinned\" back", async () => {
      host.send({ type: "unpin-message" });
      await memberA.waitFor((m: any) => m.type === "message-unpinned");
      const hostOwnCopy = await host.waitFor((m: any) => m.type === "message-unpinned");
      expect(hostOwnCopy.type).toBe("message-unpinned");
    });

    it("set-slow-mode: acting host DOES receive \"slow-mode-changed\" back", async () => {
      host.send({ type: "set-slow-mode", seconds: 0 });
      await memberA.waitFor((m: any) => m.type === "slow-mode-changed");
      const hostOwnCopy = await host.waitFor((m: any) => m.type === "slow-mode-changed");
      expect(hostOwnCopy.type).toBe("slow-mode-changed");
    });

    it("host-mute-participant: acting host DOES receive \"participant-mute-changed\" back", async () => {
      host.send({ type: "host-mute-participant", targetId: memberAUserId, muted: true });
      await memberB.waitFor((m: any) => m.type === "participant-mute-changed");
      const hostOwnCopy = await host.waitFor((m: any) => m.type === "participant-mute-changed");
      expect(hostOwnCopy.type).toBe("participant-mute-changed");
    });

    it("host-lock-room / host-unlock-room: acting host DOES receive \"room-lock-changed\" back (dedicated room)", async () => {
      const lockRoomId = freshRoomId("part3-lock-room");
      const lockHost = await joinRoom(server.wsUrl, freshUserId("part3-lock-host"), lockRoomId, { asHost: true });
      lockHost.send({ type: "host-lock-room" });
      const msg = await lockHost.waitFor((m: any) => m.type === "room-lock-changed" && m.locked === true);
      expect(msg.locked).toBe(true);
      lockHost.close();
    });
  });

  // Fix round 3 (JRN-B49): guest requests reach the hosts only (not other
  // viewers), and approve/reject name a requestId, not an account id.
  let guestRequestId = "";
  describe("guest-request-received goes to the host only", () => {
    it("the host receives it; the requester and other viewers do NOT", async () => {
      const beforeA = memberA.received.length;
      const beforeB = memberB.received.length;
      memberA.send({ type: "guest-request" });
      const msg = await host.waitFor((m: any) => m.type === "guest-request-received");
      expect(JSON.stringify(msg)).not.toContain(memberAUserId);
      guestRequestId = msg.requestId;
      const requesterSawOwn = memberA.received.slice(beforeA).some((m: any) => m.type === "guest-request-received");
      expect(requesterSawOwn).toBe(false);
      const otherViewerSawIt = await receivedWithinWindow(memberB, (m: any) => m.type === "guest-request-received" && memberB.received.indexOf(m) >= beforeB);
      expect(otherViewerSawIt).toBe(false);
    });
  });

  describe("guest-approved / guest-rejected", () => {
    it("guest-approved: the acting host and the guest receive it; other viewers do NOT", async () => {
      const beforeB = memberB.received.length;
      host.send({ type: "guest-approve", requestId: guestRequestId });
      const guestCopy = await memberA.waitFor((m: any) => m.type === "guest-approved");
      expect(guestCopy.isMe).toBe(true);
      const hostOwnCopy = await host.waitFor((m: any) => m.type === "guest-approved");
      expect(hostOwnCopy.requestId).toBe(guestRequestId);
      const otherViewerSawIt = await receivedWithinWindow(memberB, (m: any) => m.type === "guest-approved" && memberB.received.indexOf(m) >= beforeB);
      expect(otherViewerSawIt).toBe(false);
    });

    it("guest-rejected: the requester and the hosts receive it; other viewers do NOT; a used requestId is refused", async () => {
      const beforeB = memberB.received.length;
      const beforeHost = host.received.length;
      memberA.send({ type: "guest-request" });
      const req = await host.waitFor((m: any) => m.type === "guest-request-received" && host.received.indexOf(m) >= beforeHost);
      host.send({ type: "guest-reject", requestId: req.requestId });
      const msg = await memberA.waitFor((m: any) => m.type === "guest-rejected");
      expect(msg).toMatchObject({ requestId: req.requestId, isMe: true });
      await host.waitFor((m: any) => m.type === "guest-rejected" && m.requestId === req.requestId);
      const memberBSawIt = await receivedWithinWindow(memberB, (m: any) => m.type === "guest-rejected" && memberB.received.indexOf(m) >= beforeB);
      expect(memberBSawIt).toBe(false);

      host.send({ type: "guest-reject", requestId: req.requestId });
      const err = await host.waitFor((m: any) => m.type === "error" && m.code === "NOT_FOUND");
      expect(err.code).toBe("NOT_FOUND");
    });
  });

  describe("raise-hand-update includes the raiser (documented intentional — no separate ack the way \"join\" has \"joined\")", () => {
    it("the raiser DOES receive its own \"raise-hand-update\" back", async () => {
      memberA.send({ type: "raise-hand", raised: true });
      await memberB.waitFor((m: any) => m.type === "raise-hand-update" && m.userId === memberAUserId);
      const raiserOwnCopy = await memberA.waitFor((m: any) => m.type === "raise-hand-update" && m.userId === memberAUserId);
      expect(raiserOwnCopy.raised).toBe(true);
    });
  });

  describe("task-created / task-updated / task-deleted include the actor (no excludeUserId)", () => {
    it("task-create/toggle/delete: the acting member DOES receive each broadcast back", async () => {
      memberA.send({ type: "task-create", text: "part3 task probe" });
      const created = await memberB.waitFor((m: any) => m.type === "task-created" && m.task.text === "part3 task probe");
      const taskId = created.task.id;
      const createdOwnCopy = await memberA.waitFor((m: any) => m.type === "task-created" && m.task.id === taskId);
      expect(createdOwnCopy.task.id).toBe(taskId);

      memberA.send({ type: "task-toggle", taskId, completed: true });
      await memberB.waitFor((m: any) => m.type === "task-updated" && m.task.id === taskId);
      const updatedOwnCopy = await memberA.waitFor((m: any) => m.type === "task-updated" && m.task.id === taskId);
      expect(updatedOwnCopy.task.completed).toBe(true);

      memberA.send({ type: "task-delete", taskId });
      await memberB.waitFor((m: any) => m.type === "task-deleted" && m.taskId === taskId);
      const deletedOwnCopy = await memberA.waitFor((m: any) => m.type === "task-deleted" && m.taskId === taskId);
      expect(deletedOwnCopy.taskId).toBe(taskId);
    });
  });

  describe("reaction-burst-update includes every contributor (aggregate broadcast, no exclude)", () => {
    it("the contributor DOES receive the aggregated \"reaction-burst-update\" back", async () => {
      memberA.send({ type: "reaction-burst", emoji: "🎈" });
      await memberB.waitFor((m: any) => m.type === "reaction-burst-update", 3000);
      const contributorOwnCopy = await memberA.waitFor((m: any) => m.type === "reaction-burst-update", 3000);
      expect(contributorOwnCopy.type).toBe("reaction-burst-update");
    });
  });

  describe("poll-started / poll-vote-update / poll-ended include the actor (documented intentional, dedicated room)", () => {
    it("host and voter each receive their own broadcast back", async () => {
      const pollRoomId = freshRoomId("part3-poll-room");
      const pollVoterUserId = freshUserId("part3-poll-voter");
      const pollHost = await joinRoom(server.wsUrl, freshUserId("part3-poll-host"), pollRoomId, {
        asHost: true,
        inviteeIds: [pollVoterUserId],
      });
      const pollVoter = await joinRoom(server.wsUrl, pollVoterUserId, pollRoomId);

      pollHost.send({
        type: "poll-start",
        question: "Part 3 exclude probe?",
        options: [
          { id: "a", text: "Yes" },
          { id: "b", text: "No" },
        ],
      });
      const started = await pollVoter.waitFor((m: any) => m.type === "poll-started");
      const hostOwnPollStarted = await pollHost.waitFor((m: any) => m.type === "poll-started");
      expect(hostOwnPollStarted.pollId).toBe(started.pollId);

      pollVoter.send({ type: "poll-vote", pollId: started.pollId, optionId: "a" });
      // Await BOTH deliveries explicitly — each client's delivery is a
      // separate socket, so checking one client's buffer synchronously
      // right after awaiting the OTHER client's copy is a race, not a
      // real finding.
      await pollHost.waitFor((m: any) => m.type === "poll-vote-update");
      const voterOwnCopy = await pollVoter.waitFor((m: any) => m.type === "poll-vote-update");
      expect(voterOwnCopy.type).toBe("poll-vote-update");

      pollHost.send({ type: "poll-end", pollId: started.pollId });
      await pollVoter.waitFor((m: any) => m.type === "poll-ended");
      const hostOwnCopy = await pollHost.waitFor((m: any) => m.type === "poll-ended");
      expect(hostOwnCopy.type).toBe("poll-ended");

      pollHost.close();
      pollVoter.close();
    });
  });

  describe("live-viewer-count-update includes everyone (informational, not actor-tied, no exclude concept applies)", () => {
    it("every room member (including whoever triggered a role change) receives the viewer-count update", async () => {
      const beforeHost = host.received.length;
      memberB.send({ type: "guest-request" });
      const req = await host.waitFor((m: any) => m.type === "guest-request-received" && host.received.indexOf(m) >= beforeHost, 3000);
      host.send({ type: "guest-approve", requestId: req.requestId }); // promotes memberB to "streamer", triggers broadcastViewerCount
      // Each client's delivery is a separate socket — await both
      // explicitly rather than racing a buffer-slice check.
      const hostCopy = await host.waitFor((m: any) => m.type === "live-viewer-count-update", 3000);
      const memberBCopy = await memberB.waitFor((m: any) => m.type === "live-viewer-count-update", 3000);
      expect(hostCopy.type).toBe("live-viewer-count-update");
      expect(memberBCopy.type).toBe("live-viewer-count-update");
    });
  });

  describe("participant-removed: target is naturally absent (force-disconnected before the broadcast, not via excludeUserId); other members receive it", () => {
    it("host-remove-participant: the removed target's connection closes; other members receive \"participant-removed\"", async () => {
      const victimUserId = freshUserId("part3-victim");
      await inviteToRoom(roomId, hostUserId, victimUserId);
      const victim = await joinRoom(server.wsUrl, victimUserId, roomId);
      host.send({ type: "host-remove-participant", targetId: victim.userId });
      const msg = await memberB.waitFor((m: any) => m.type === "participant-removed" && m.targetId === victim.userId);
      expect(msg.targetId).toBe(victim.userId);
      await victim.waitForClose(5000);
    });
  });
});
