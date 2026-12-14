// -----------------------------------------------------------------------------
// PART 5 — LiveKit SFU integration enforcement, live against the real server.
//
// test/helpers/testEnv.ts sets LIVEKIT_URL/LIVEKIT_API_KEY/LIVEKIT_API_SECRET
// for the whole suite so config.livekit (and server.ts's module-level
// liveKitMediaServerAdapter) is actually constructed — required for ANY of
// this file's tests to be possible at all. No real LiveKit deployment is
// needed: token minting (AccessToken.toJwt()) and webhook signature
// verification (WebhookReceiver) are both pure local JWT operations that
// never dial LIVEKIT_URL.
// -----------------------------------------------------------------------------

import { describe, it, expect, beforeAll } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { joinRoom, freshRoomId, freshUserId, inviteToRoom } from "./helpers/roomHelpers.js";
import { connectClient, type TestClient } from "./helpers/wsClient.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { scrapeMetric } from "./helpers/metricsHelpers.js";
import { signWebhookPayload, shaOf } from "./helpers/livekitWebhookHelpers.js";
import { pool } from "../src/db/pool.js";

const MESH_MAX = 8;

describe("Part 5 — mesh baseline (room at/under the threshold)", () => {
  let server: TestServerHandle;
  beforeAll(async () => {
    server = await getTestServer();
  });

  it("PASS: a 2-participant room gets topology 'mesh' with peerLinks, null credential/endpoint/encryptionGroupId", async () => {
    const roomId = freshRoomId("part5-mesh-baseline");
    const bUserId = freshUserId("part5-mesh-b");
    const a = await joinRoom(server.wsUrl, freshUserId("part5-mesh-a"), roomId, { inviteeIds: [bUserId] });
    const b = await joinRoom(server.wsUrl, bUserId, roomId);

    const plan = await b.waitFor((m: any) => m.type === "media-routing-plan");
    expect(plan.topology).toBe("mesh");
    expect(plan.peerLinks.length).toBeGreaterThan(0);
    expect(plan.mediaServerEndpoint).toBeNull();
    expect(plan.participantCredential).toBeNull();
    expect(plan.encryptionGroupId).toBeNull();

    a.close();
    b.close();
  });
});

describe("Part 5 — mesh -> SFU cutover at MESH_RECOMMENDED_MAX_PARTICIPANTS (8)", () => {
  let server: TestServerHandle;
  let roomId: string;
  let members: TestClient[] = [];

  // Fix P1.1e: this describe block's room needs every userId that will
  // EVER join it (the 8 initial mesh members, plus the blocked/real 9th
  // joiners used by later tests in this block) declared as invitees on the
  // very first join, since inviteeIds is only consumed on the room's
  // creating join. Precomputed here so it's available to both beforeAll and
  // the later tests' own `it` blocks.
  const cutoverMemberUserIds = Array.from({ length: MESH_MAX }, (_, i) => freshUserId(`part5-cutover-m${i}`));
  const blockedNinthUserId = freshUserId("part5-blocked-9th");
  const ninthUserId = freshUserId("part5-ninth-sfu");

  beforeAll(async () => {
    server = await getTestServer();
    roomId = freshRoomId("part5-cutover");
    // Fill the room to exactly MESH_MAX (8) participants, all mesh. Each
    // join's own media-routing-plan is sent as a follow-up message AFTER
    // the "joined" ack (see server.ts's handleJoin) — explicitly awaited
    // here rather than read from the buffer immediately, since it may not
    // have arrived over the socket yet at that point.
    for (let i = 0; i < MESH_MAX; i++) {
      const opts = i === 0 ? { inviteeIds: [...cutoverMemberUserIds.slice(1), blockedNinthUserId, ninthUserId] } : {};
      const c = await joinRoom(server.wsUrl, cutoverMemberUserIds[i], roomId, opts);
      await c.waitFor((m: any) => m.type === "media-routing-plan");
      members.push(c);
    }
  }, 30_000);

  it("PASS: the 8th participant's own plan is still 'mesh'", () => {
    const plan = members[MESH_MAX - 1].received.find((m: any) => m.type === "media-routing-plan") as any;
    expect(plan.topology).toBe("mesh");
  });

  it("PASS (mandatory E2EE enforcement): the join that would bring the room to 9 is BLOCKED server-side if it doesn't declare Insertable Streams support — never silently downgraded, never added to the room", async () => {
    const blockedBefore = await scrapeMetric(server.baseUrl, "skrimchat_sfu_join_blocked_total");

    const token = signAccessToken({ subject: blockedNinthUserId });
    const blockedClient = await connectClient(server.wsUrl, token, blockedNinthUserId);
    blockedClient.send({ type: "join", roomId }); // supportsInsertableStreams omitted -> fail-closed as unsupported
    const err = await blockedClient.waitFor((m: any) => m.type === "error");
    expect(err.code).toBe("SFU_ENCRYPTION_UNSUPPORTED");
    expect(blockedClient.received.some((m: any) => m.type === "joined")).toBe(false);
    blockedClient.close();

    const blockedAfter = await scrapeMetric(server.baseUrl, "skrimchat_sfu_join_blocked_total");
    expect(blockedAfter).toBeGreaterThan(blockedBefore);

    // Confirm the blocked client left no trace in room membership: proven
    // by the NEXT test below, whose properly-declared 9th join sees a
    // "joined" ack with exactly MESH_MAX (8) pre-existing members, not 9 —
    // if the blocked join above had left a phantom membership entry, that
    // count would be off by one.
  });

  it("PASS: the join that actually crosses to 9 participants, declaring Insertable Streams support, is admitted with topology 'sfu' and a real, correctly-scoped LiveKit credential", async () => {
    const token = signAccessToken({ subject: ninthUserId });
    const ninth = await connectClient(server.wsUrl, token, ninthUserId);
    ninth.send({ type: "join", roomId, supportsInsertableStreams: true });
    const joined = await ninth.waitFor((m: any) => m.type === "joined");
    expect(joined.members).toHaveLength(MESH_MAX);

    const plan = await ninth.waitFor((m: any) => m.type === "media-routing-plan");
    expect(plan.topology).toBe("sfu");
    expect(plan.mediaServerEndpoint).toBe("wss://livekit-test.invalid");
    expect(plan.encryptionGroupId).toBe(roomId);
    expect(plan.participantCredential).toMatchObject({ roomName: roomId, identity: ninthUserId });
    expect(typeof plan.participantCredential.token).toBe("string");
    expect(plan.participantCredential.token.split(".")).toHaveLength(3); // a JWT

    members.push(ninth);
  });

  it("PASS: every ALREADY-connected participant is proactively re-sent a fresh 'sfu' media-routing-plan (with their own distinct credential) the moment the room crosses over", async () => {
    // waitFor's "already received" fast path (see wsClient.ts's doc
    // comment) would just re-resolve to the FIRST (mesh) media-routing-plan
    // for these clients, since it can't distinguish two structurally-similar
    // events by type alone — poll for the received count to reach 2 instead.
    async function waitForSecondPlan(client: (typeof members)[number], timeoutMs = 5000): Promise<any> {
      const deadline = Date.now() + timeoutMs;
      return new Promise<any>((resolve, reject) => {
        const check = () => {
          const plans = client.received.filter((msg: any) => msg.type === "media-routing-plan");
          if (plans.length >= 2) return resolve(plans[plans.length - 1]);
          if (Date.now() > deadline) return reject(new Error(`Timed out waiting for a 2nd media-routing-plan for ${client.userId}`));
          setTimeout(check, 50);
        };
        check();
      });
    }

    for (const m of members.slice(0, MESH_MAX)) {
      const sfuPlan = await waitForSecondPlan(m);
      expect(sfuPlan.topology).toBe("sfu");
      expect(sfuPlan.participantCredential.identity).toBe(m.userId);
    }
    // Every participant's credential is genuinely distinct (never shared).
    const tokens = new Set(
      members.map((m) => {
        const plans = m.received.filter((msg: any) => msg.type === "media-routing-plan") as any[];
        return plans[plans.length - 1].participantCredential.token;
      }),
    );
    expect(tokens.size).toBe(members.length);
  });

  it("cleanup", () => {
    members.forEach((m) => m.close());
  });
});

describe("Part 5 — FIXED (P2.4b): SFU routing decision is now persisted per-room, surviving a post-cutover membership drop", () => {
  let server: TestServerHandle;

  beforeAll(async () => {
    server = await getTestServer();
  });

  it("PASS: after a room crosses to SFU and then shrinks back under the threshold, the NEXT joining participant still gets 'sfu', matching the surviving participants — no topology split", async () => {
    const roomId = freshRoomId("part5-drift-fixed");
    const all: TestClient[] = [];

    // Fix P1.1e: every userId that will EVER join this ad hoc room must be
    // known up front, since inviteeIds is only consumed on the room's
    // creating (first) join.
    const memberUserIds = Array.from({ length: MESH_MAX + 1 }, (_, i) => freshUserId(`part5-drift-fixed-u${i}`));
    const newUserId = freshUserId("part5-drift-fixed-newcomer");

    // Cross to SFU: 9 participants, all declaring support.
    for (let i = 0; i < MESH_MAX + 1; i++) {
      const userId = memberUserIds[i];
      const token = signAccessToken({ subject: userId });
      const c = await connectClient(server.wsUrl, token, userId);
      c.send({
        type: "join",
        roomId,
        supportsInsertableStreams: true,
        ...(i === 0 ? { inviteeIds: [...memberUserIds.slice(1), newUserId] } : {}),
      });
      await c.waitFor((m: any) => m.type === "joined");
      all.push(c);
    }
    const ninthPlan = await all[MESH_MAX].waitFor((m: any) => m.type === "media-routing-plan");
    expect(ninthPlan.topology).toBe("sfu"); // sanity: room really did cross over

    const persisted = await pool.query("SELECT media_topology FROM rooms WHERE room_id = $1", [roomId]);
    expect(persisted.rows[0]?.media_topology).toBe("sfu"); // the crossover was persisted, not just implied by live membership

    // Shrink well back under the threshold: leave 6 of the 9, leaving 3.
    for (let i = 0; i < 6; i++) {
      all[i].send({ type: "leave" });
    }
    // Give the leaves a moment to be processed (Redis membership removal).
    await new Promise((resolve) => setTimeout(resolve, 300));

    const survivors = all.slice(6); // 3 remaining, all still hold SFU credentials from before
    // Captured BEFORE the newcomer joins: survivors[0]/[1] each already hold
    // 2 plans (their original mesh plan, plus the sfu-relay they got the
    // moment the room crossed over); survivors[2] (the 9th joiner itself)
    // holds 1 (sfu, sent directly as its own join response). What matters
    // for this fix isn't the absolute count, just that the newcomer's join
    // doesn't add another one to any of them.
    const planCountsBefore = survivors.map((s) => s.received.filter((m: any) => m.type === "media-routing-plan").length);

    // A brand-new participant now joins. Before the fix, this would have
    // been decided ONLY from the room's current live membership count (3 +
    // this joiner = 4) and resolved to 'mesh' -- disagreeing with the
    // survivors' still-held 'sfu' credentials. Fix P2.4b: selectMediaServerAdapter
    // now consults the persisted media_topology read above FIRST, so this
    // newcomer is still routed to SFU regardless of the room's shrunken
    // live headcount. Declares Insertable Streams support since an
    // sfu-routed join now requires it even at this smaller size.
    const newToken = signAccessToken({ subject: newUserId });
    const newcomer = await connectClient(server.wsUrl, newToken, newUserId);
    newcomer.send({ type: "join", roomId, supportsInsertableStreams: true });
    const newcomerJoined = await newcomer.waitFor((m: any) => m.type === "joined" || m.type === "error");
    expect(newcomerJoined.type).toBe("joined");
    const newcomerPlan = await newcomer.waitFor((m: any) => m.type === "media-routing-plan");

    // The fix: the newcomer's plan now agrees with the survivors' — no
    // topology split.
    expect(newcomerPlan.topology).toBe("sfu");
    for (const survivor of survivors) {
      const lastPlan = (survivor.received.filter((m: any) => m.type === "media-routing-plan") as any[]).slice(-1)[0];
      expect(lastPlan.topology).toBe("sfu");
    }

    // The already-SFU survivors are NOT re-sent a redundant fresh credential
    // just because the newcomer joined (roomWasAlreadySfu === true, driven
    // by the persisted state read at the top of this join) — give any
    // stray relay a moment to land, then confirm each survivor's plan count
    // is unchanged from before the newcomer's join.
    await new Promise((resolve) => setTimeout(resolve, 200));
    const planCountsAfter = survivors.map((s) => s.received.filter((m: any) => m.type === "media-routing-plan").length);
    expect(planCountsAfter).toEqual(planCountsBefore);

    all.forEach((c) => c.close());
    newcomer.close();
  }, 20_000);
});

describe("Part 5 — LiveKit webhook signature verification (POST /webhooks/livekit)", () => {
  let server: TestServerHandle;
  beforeAll(async () => {
    server = await getTestServer();
  });

  it("PASS: a validly-signed payload is accepted (200) and updates the driven metric", async () => {
    const before = await scrapeMetric(server.baseUrl, "skrimchat_sfu_active_sessions");
    const validBefore = await scrapeMetric(server.baseUrl, "skrimchat_sfu_webhook_events_total", { event: "room_started", outcome: "valid" });

    const { body, authHeader } = await signWebhookPayload({
      event: "room_started",
      room: { sid: "RM_part5test", name: "part5-webhook-room" },
    });
    const res = await fetch(`${server.baseUrl}/webhooks/livekit`, {
      method: "POST",
      headers: { "Content-Type": "application/webhook+json", Authorize: authHeader },
      body,
    });
    expect(res.status).toBe(200);

    const after = await scrapeMetric(server.baseUrl, "skrimchat_sfu_active_sessions");
    expect(after).toBe(before + 1);
    const validAfter = await scrapeMetric(server.baseUrl, "skrimchat_sfu_webhook_events_total", { event: "room_started", outcome: "valid" });
    expect(validAfter).toBe(validBefore + 1);
  });

  it("PASS: a payload with a tampered body (signature no longer matches) is REJECTED (401), no metric side effect applied", async () => {
    const invalidBefore = await scrapeMetric(server.baseUrl, "skrimchat_sfu_webhook_events_total", { event: "unknown", outcome: "invalid_signature" });
    const sessionsBefore = await scrapeMetric(server.baseUrl, "skrimchat_sfu_active_sessions");

    const { authHeader } = await signWebhookPayload({ event: "room_started", room: { sid: "RM_tampered", name: "part5-tampered" } });
    // Sign one body, send a DIFFERENT one -- the sha256 claim inside authHeader won't match this body's digest.
    const tamperedBody = JSON.stringify({ event: "room_started", room: { sid: "RM_ATTACKER_INJECTED", name: "attacker-room" } });

    const res = await fetch(`${server.baseUrl}/webhooks/livekit`, {
      method: "POST",
      headers: { "Content-Type": "application/webhook+json", Authorize: authHeader },
      body: tamperedBody,
    });
    expect(res.status).toBe(401);

    const sessionsAfter = await scrapeMetric(server.baseUrl, "skrimchat_sfu_active_sessions");
    expect(sessionsAfter).toBe(sessionsBefore); // the forged room_started was NOT applied
    const invalidAfter = await scrapeMetric(server.baseUrl, "skrimchat_sfu_webhook_events_total", { event: "unknown", outcome: "invalid_signature" });
    expect(invalidAfter).toBe(invalidBefore + 1);
  });

  it("PASS: a payload signed with the WRONG secret is REJECTED (401)", async () => {
    const { body, authHeader } = await signWebhookPayload(
      { event: "room_started", room: { sid: "RM_wrongsecret", name: "part5-wrong-secret" } },
      "an-attacker-controlled-secret-that-does-not-match",
    );
    const res = await fetch(`${server.baseUrl}/webhooks/livekit`, {
      method: "POST",
      headers: { "Content-Type": "application/webhook+json", Authorize: authHeader },
      body,
    });
    expect(res.status).toBe(401);
  });

  it("PASS: a request with NO Authorize header at all is REJECTED (401), never trusted by presence of a well-formed body alone", async () => {
    const body = JSON.stringify({ event: "room_started", room: { sid: "RM_noauth", name: "part5-no-auth" } });
    const res = await fetch(`${server.baseUrl}/webhooks/livekit`, {
      method: "POST",
      headers: { "Content-Type": "application/webhook+json" },
      body,
    });
    expect(res.status).toBe(401);
  });

  it("(sanity) shaOf helper matches the sha256-then-base64 convention WebhookReceiver itself expects", () => {
    // Cross-checked against node_modules/livekit-server-sdk's own
    // WebhookReceiver.test.ts fixture (same body/sha pair as its README
    // example) so this file's signing helper is proven correct independent
    // of the live 200 test above.
    const body =
      '{"event":"room_started", "room":{"sid":"RM_TkVjUvAqgzKz", "name":"mytestroom", "emptyTimeout":300, "creationTime":"1628545903", "turnPassword":"ICkSr2rEeslkN6e9bXL4Ji5zzMD5Z7zzr6ulOaxMj6N", "enabledCodecs":[{"mime":"audio/opus"}, {"mime":"video/VP8"}]}}';
    expect(shaOf(body)).toBe("CoEQz1chqJ9bnZRcORddjplkvpjmPujmLTR42DbefYI=");
  });
});
