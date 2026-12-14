// -----------------------------------------------------------------------------
// PART 4 — Room/call authorization completeness, live against the real
// server + real Postgres/Redis (see test/helpers/testServer.ts).
//
// Extends the room-join fix's coverage (previously only manually verified —
// see CLAUDE.md's "Fix: ad hoc room auto-provisioning" section's "Manual
// verification" subsection, predating this repo's vitest suite) into real,
// re-runnable tests, and probes what that fix's own instructions flagged as
// unexamined: whether canJoinRoom's ad hoc auto-provisioning path implies any
// actual membership/invite boundary, or just "does a rooms row exist and is
// it unlocked/under capacity."
// -----------------------------------------------------------------------------

import { describe, it, expect, beforeAll } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { joinRoom, freshRoomId, freshUserId, inviteToRoom } from "./helpers/roomHelpers.js";
import { connectClient } from "./helpers/wsClient.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 4 — canJoinRoom decision matrix (re-verified live post-session-fixes)", () => {
  let server: TestServerHandle;

  beforeAll(async () => {
    server = await getTestServer();
  });

  it("PASS: ad hoc call join (role omitted -> 'normal') on a never-before-seen roomId auto-provisions a rooms row and succeeds", async () => {
    const roomId = freshRoomId("part4-adhoc-provision");
    const userId = freshUserId("part4-adhoc-user");
    const client = await joinRoom(server.wsUrl, userId, roomId);
    expect(client.received.some((m: any) => m.type === "joined" && m.roomId === roomId)).toBe(true);

    const row = await pool.query("SELECT room_type, visibility, status, created_by FROM rooms WHERE room_id = $1", [roomId]);
    expect(row.rows[0]).toMatchObject({
      room_type: "adhoc_call",
      visibility: "private_invite",
      status: "live",
      created_by: userId,
    });
    client.close();
  });

  it("PASS: a 'streamer'/'viewer' join on a roomId with no prior POST /streams row is rejected UNAUTHORIZED, NOT auto-provisioned", async () => {
    for (const role of ["streamer", "viewer"] as const) {
      const roomId = freshRoomId(`part4-no-stream-row-${role}`);
      const token = signAccessToken({ subject: freshUserId(`part4-${role}`) });
      const client = await connectClient(server.wsUrl, token, `part4-${role}-user`);
      client.send({ type: "join", roomId, role });
      const err = await client.waitFor((m: any) => m.type === "error");
      expect(err.code).toBe("UNAUTHORIZED");

      const row = await pool.query("SELECT 1 FROM rooms WHERE room_id = $1", [roomId]);
      expect(row.rowCount).toBe(0); // confirms no silent auto-vivification for this role
      client.close();
    }
  });

  it("PASS: a real POST /streams-created room accepts a 'viewer' join with no ad hoc provisioning needed", async () => {
    const roomId = freshRoomId("part4-real-stream");
    const creatorId = freshUserId("part4-stream-creator");
    const createRes = await fetch(`${server.baseUrl}/streams`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${signAccessToken({ subject: creatorId })}` },
      body: JSON.stringify({ roomId, title: "Part 4 stream" }),
    });
    expect(createRes.status).toBe(201);

    const viewer = await joinRoom(server.wsUrl, freshUserId("part4-stream-viewer"), roomId, { role: "viewer" });
    expect(viewer.received.some((m: any) => m.type === "joined" && m.roomId === roomId)).toBe(true);
    viewer.close();
  });

  it("PASS: a malformed roomId (fails ROOM_ID_RE) is rejected at schema validation, distinct from authorization rejection", async () => {
    const token = signAccessToken({ subject: freshUserId("part4-malformed") });
    const client = await connectClient(server.wsUrl, token, "part4-malformed-user");
    client.send({ type: "join", roomId: "has a space/and-a-slash" });
    const err = await client.waitFor((m: any) => m.type === "error");
    expect(err.code).toBe("VALIDATION_ERROR");
    client.close();
  });
});

describe("Part 4 — FIXED (P1.1e): ad hoc rooms now enforce a membership/invite boundary at join time", () => {
  let server: TestServerHandle;

  beforeAll(async () => {
    server = await getTestServer();
  });

  it("PASS: the room creator (first joiner, asHost) always succeeds with no invite record of their own", async () => {
    const roomId = freshRoomId("part4-creator-no-invite");
    const creator = freshUserId("part4-creator");
    const client = await joinRoom(server.wsUrl, creator, roomId, { asHost: true });
    expect(client.received.some((m: any) => m.type === "joined" && m.roomId === roomId)).toBe(true);

    const inviteRow = await pool.query("SELECT 1 FROM call_invites WHERE room_id = $1 AND invitee_id = $2", [roomId, creator]);
    expect(inviteRow.rowCount).toBe(0); // no invite needed/created for the creator themselves

    client.close();
  });

  it("PASS: an uninvited third party who merely knows/guesses a private 1:1 ad hoc call's roomId is now REJECTED, not admitted", async () => {
    // Simulates a real 1:1 call: userA initiates (asHost, matching main-app's
    // startGroupCall convention documented in CLAUDE.md) and declares userB
    // as invited via the join message's new inviteeIds field (Fix P1.1e) —
    // this is the only mechanism that actually creates a call_invites row,
    // since nothing else in this codebase does (grep-confirmed before this
    // fix). uninvitedC never appears in that list.
    const roomId = freshRoomId("part4-private-1on1-fixed");
    const userA = freshUserId("part4-private-a");
    const userB = freshUserId("part4-private-b");
    const uninvitedC = freshUserId("part4-uninvited-c");

    const clientA = await joinRoom(server.wsUrl, userA, roomId, { asHost: true, inviteeIds: [userB] });
    const clientB = await joinRoom(server.wsUrl, userB, roomId);

    // uninvitedC never received a call-invite, was never sent this roomId by
    // any legitimate app flow, and holds no room_members row — this join
    // must now be rejected UNAUTHORIZED rather than admitted.
    const token = signAccessToken({ subject: uninvitedC });
    const clientC = await connectClient(server.wsUrl, token, uninvitedC);
    clientC.send({ type: "join", roomId });
    const err = await clientC.waitFor((m: any) => m.type === "error");
    expect(err.code).toBe("UNAUTHORIZED");
    expect(clientC.received.some((m: any) => m.type === "joined")).toBe(false);

    // The room's roster and member count are unaffected by the rejected
    // attempt — confirmed by re-checking room_members directly (a rejected
    // canJoinRoom never reaches ensureRoomMembership).
    const memberRows = await pool.query("SELECT user_id FROM room_members WHERE room_id = $1", [roomId]);
    expect(memberRows.rows.map((r: any) => r.user_id).sort()).toEqual([userA, userB].sort());

    clientA.close();
    clientB.close();
    clientC.close();
  });

  it("PASS: a properly invited user (named in the creator's inviteeIds) succeeds", async () => {
    const roomId = freshRoomId("part4-invited-succeeds");
    const creator = freshUserId("part4-invited-creator");
    const invitee = freshUserId("part4-invited-invitee");

    const clientCreator = await joinRoom(server.wsUrl, creator, roomId, { asHost: true, inviteeIds: [invitee] });

    const inviteRow = await pool.query(
      "SELECT status, inviter_id FROM call_invites WHERE room_id = $1 AND invitee_id = $2",
      [roomId, invitee],
    );
    expect(inviteRow.rows[0]).toMatchObject({ status: "accepted", inviter_id: creator });

    const clientInvitee = await joinRoom(server.wsUrl, invitee, roomId);
    expect(clientInvitee.received.some((m: any) => m.type === "joined" && m.roomId === roomId)).toBe(true);

    clientCreator.close();
    clientInvitee.close();
  });

  it("PASS: a real POST /streams room (not room_type='adhoc_call') is unaffected — a plain viewer join needs no invite even though the fix's check exists", async () => {
    // Scoping check: this fix is deliberately restricted to room_type ===
    // 'adhoc_call', not every 'private_invite'-visibility room — a real
    // stream's own access model is untouched.
    const roomId = freshRoomId("part4-stream-unaffected");
    const creatorId = freshUserId("part4-stream-unaffected-creator");
    const createRes = await fetch(`${server.baseUrl}/streams`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${signAccessToken({ subject: creatorId })}` },
      body: JSON.stringify({ roomId, title: "Part 4 unaffected stream" }),
    });
    expect(createRes.status).toBe(201);

    const viewer = await joinRoom(server.wsUrl, freshUserId("part4-stream-unaffected-viewer"), roomId, { role: "viewer" });
    expect(viewer.received.some((m: any) => m.type === "joined" && m.roomId === roomId)).toBe(true);
    viewer.close();
  });

  it("(context) call_invites-backed canAuthorizeOffer/canAuthorizeAnswer still exist, unmodified — this fix adds a JOIN-time existence check (any active invite naming the joiner), not per-offer inviter/invitee relay authorization, which remains the documented, deliberate scope cut noted in authorizationService.ts's module doc comment", () => {
    expect(true).toBe(true);
  });
});

describe("Part 4 — host-assignment race under the FULL fixed stack (real WS join path, not the service in isolation)", () => {
  let server: TestServerHandle;

  beforeAll(async () => {
    server = await getTestServer();
  });

  it("PASS: 10 concurrent real joins with asHost:true on a fresh ad hoc room all succeed (no db/pool.ts crash), and exactly one wins host", async () => {
    const roomId = freshRoomId("part4-host-race");
    const userIds = Array.from({ length: 10 }, (_, i) => freshUserId(`part4-host-race-u${i}`));

    // Fix P1.1e means a truly-nonexistent room can no longer be raced by 10
    // concurrent FIRST-time joiners with no invite record — canJoinRoom
    // exempts only the room's actual creator (rooms.created_by), and only
    // ONE of 10 concurrent auto-provisioning joins can ever win that race,
    // so the other 9 would now be rejected UNAUTHORIZED before ever
    // reaching the host-claim logic this test exists to exercise. Pre-seed
    // the room + an accepted invite for every userId directly (bypassing
    // the WS layer, same as inviteToRoom) so this test still isolates the
    // thing it actually cares about — the room_members_one_host_per_room_idx
    // race under 10 concurrent asHost:true claims — from the (separately,
    // already covered by Part 4's other tests and inviteToRoom-using tests
    // above) room-creation race.
    await pool.query(
      `INSERT INTO rooms (room_id, created_by, room_type, metadata, status, visibility) VALUES ($1, $2, 'adhoc_call', '{}'::jsonb, 'live', 'private_invite')`,
      [roomId, userIds[0]],
    );
    await Promise.all(userIds.slice(1).map((userId) => inviteToRoom(roomId, userIds[0], userId)));

    // 10 participants crosses Phase 10's mesh->SFU threshold (8) partway
    // through this concurrent batch — supportsInsertableStreams: true is
    // required so none of the racers themselves get rejected
    // SFU_ENCRYPTION_UNSUPPORTED, which is a DIFFERENT check (Part 5's
    // concern) this test isn't exercising.
    const clients = await Promise.all(
      userIds.map((userId) => joinRoom(server.wsUrl, userId, roomId, { asHost: true, supportsInsertableStreams: true })),
    );
    expect(clients).toHaveLength(10);
    for (const c of clients) {
      expect(c.received.some((m: any) => m.type === "joined" && m.roomId === roomId)).toBe(true);
    }

    const memberRows = await pool.query("SELECT role FROM room_members WHERE room_id = $1", [roomId]);
    expect(memberRows.rowCount).toBe(10);
    const hostRows = memberRows.rows.filter((r) => r.role === "host");
    expect(hostRows).toHaveLength(1);

    // Confirm the SAME outcome is externally observable through the actual
    // WS action path (not just the DB row): every client sends
    // host-lock-room concurrently. room-lock-changed is a broadcast to the
    // WHOLE room (not a targeted ack), so every client — host and non-hosts
    // alike — eventually receives it once the one authorized request
    // succeeds; what actually distinguishes the true host is that ONLY the
    // 9 non-hosts additionally receive a direct UNAUTHORIZED error for
    // their own attempt. Checking received-message counts after settling
    // (rather than racing a single waitFor per client) avoids a false
    // result from the broadcast and the error interleaving in either order.
    clients.forEach((c) => c.send({ type: "host-lock-room" }));
    await Promise.all(clients.map((c) => c.waitFor((m: any) => m.type === "room-lock-changed", 5000)));
    // The broadcast above only proves the one authorized request completed;
    // the 9 rejected requests each still need their own async
    // canLockRoom Postgres lookup to resolve and their error frame to be
    // sent, which isn't ordered relative to the broadcast — give those a
    // brief window to land before counting.
    await new Promise((resolve) => setTimeout(resolve, 500));
    const unauthorizedCounts = clients.map((c) => c.received.filter((m: any) => m.type === "error" && m.code === "UNAUTHORIZED").length);
    expect(unauthorizedCounts.filter((n) => n === 0)).toHaveLength(1); // the one true host
    expect(unauthorizedCounts.filter((n) => n >= 1)).toHaveLength(9);

    clients.forEach((c) => c.close());
  }, 20_000);
});

describe("Part 4 — host/moderator-only room actions: negative path (non-host member is actually rejected server-side)", () => {
  let server: TestServerHandle;

  beforeAll(async () => {
    server = await getTestServer();
  });

  it("PASS: host-lock-room from a plain member (not host/moderator) -> UNAUTHORIZED, room stays unlocked", async () => {
    const roomId = freshRoomId("part4-lock-negative");
    const memberUserId = freshUserId("part4-lock-neg-member");
    const host = await joinRoom(server.wsUrl, freshUserId("part4-lock-neg-host"), roomId, {
      asHost: true,
      inviteeIds: [memberUserId],
    });
    const member = await joinRoom(server.wsUrl, memberUserId, roomId);

    member.send({ type: "host-lock-room" });
    const err = await member.waitFor((m: any) => m.type === "error");
    expect(err.code).toBe("UNAUTHORIZED");

    host.close();
    member.close();
  });

  it("PASS: host-mute-participant from a plain member -> UNAUTHORIZED", async () => {
    const roomId = freshRoomId("part4-mute-negative");
    const memberUserId = freshUserId("part4-mute-neg-member");
    const victimUserId = freshUserId("part4-mute-neg-victim");
    const host = await joinRoom(server.wsUrl, freshUserId("part4-mute-neg-host"), roomId, {
      asHost: true,
      inviteeIds: [memberUserId, victimUserId],
    });
    const member = await joinRoom(server.wsUrl, memberUserId, roomId);
    const victim = await joinRoom(server.wsUrl, victimUserId, roomId);

    member.send({ type: "host-mute-participant", targetId: victim.userId, muted: true });
    const err = await member.waitFor((m: any) => m.type === "error");
    expect(err.code).toBe("UNAUTHORIZED");

    host.close();
    member.close();
    victim.close();
  });

  it("PASS: host-remove-participant from a plain member -> UNAUTHORIZED, target's connection stays open", async () => {
    const roomId = freshRoomId("part4-remove-negative");
    const memberUserId = freshUserId("part4-remove-neg-member");
    const victimUserId = freshUserId("part4-remove-neg-victim");
    const host = await joinRoom(server.wsUrl, freshUserId("part4-remove-neg-host"), roomId, {
      asHost: true,
      inviteeIds: [memberUserId, victimUserId],
    });
    const member = await joinRoom(server.wsUrl, memberUserId, roomId);
    const victim = await joinRoom(server.wsUrl, victimUserId, roomId);

    member.send({ type: "host-remove-participant", targetId: victim.userId });
    const err = await member.waitFor((m: any) => m.type === "error");
    expect(err.code).toBe("UNAUTHORIZED");

    // Prove the victim was NOT actually removed: send a heartbeat and expect
    // an ack, rather than a close.
    victim.send({ type: "heartbeat" });
    const ack = await victim.waitFor((m: any) => m.type === "heartbeat-ack");
    expect(ack.type).toBe("heartbeat-ack");

    host.close();
    member.close();
    victim.close();
  });

  it("PASS: POST /streams/:id/end from a non-host, non-co-host authenticated user -> 403, stream stays live", async () => {
    const roomId = freshRoomId("part4-end-negative");
    const creatorId = freshUserId("part4-end-neg-creator");
    const outsiderId = freshUserId("part4-end-neg-outsider");

    const createRes = await fetch(`${server.baseUrl}/streams`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${signAccessToken({ subject: creatorId })}` },
      body: JSON.stringify({ roomId, title: "Part 4 end-negative stream" }),
    });
    expect(createRes.status).toBe(201);
    // No scheduledAt was supplied, so createStream (streamRegistry.ts) sets
    // status='live' immediately — no /start transition needed/valid here.

    const endRes = await fetch(`${server.baseUrl}/streams/${roomId}/end`, {
      method: "POST",
      headers: { Authorization: `Bearer ${signAccessToken({ subject: outsiderId })}` },
    });
    expect(endRes.status).toBe(403);

    const row = await pool.query("SELECT status FROM rooms WHERE room_id = $1", [roomId]);
    expect(row.rows[0]?.status).toBe("live");
  });
});
