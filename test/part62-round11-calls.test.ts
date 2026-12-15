// -----------------------------------------------------------------------------
// PART 62 — fix round 11 (calls): a call to someone who isn't connected is
// answered straight away, unanswered or cancelled calls leave the callee a
// missed-call notice, and read receipts no longer share the chat send limit.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { joinRoom, freshRoomId, freshUserId, seqCounter, relayEnvelope } from "./helpers/roomHelpers.js";
import type { TestClient } from "./helpers/wsClient.js";
import { pool } from "../src/db/pool.js";
import { config } from "../src/config.js";
import { readFileSync } from "node:fs";

const SDP = { type: "offer", sdp: "v=0\r\no=- 9 9 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n" };

async function missedCalls(recipient: string) {
  const r = await pool.query<{ actor_user_id: string; metadata: any }>(
    "SELECT actor_user_id, metadata FROM notifications WHERE recipient_user_id = $1 AND type = 'missed_call'",
    [recipient],
  );
  return r.rows;
}

async function waitForRows(recipient: string, n: number) {
  for (let i = 0; i < 40; i++) {
    const rows = await missedCalls(recipient);
    if (rows.length >= n) return rows;
    await new Promise((res) => setTimeout(res, 50));
  }
  return missedCalls(recipient);
}

describe("Part 62 — round 11: calls", () => {
  let server: TestServerHandle;
  const clients: TestClient[] = [];
  const users: string[] = [];

  beforeAll(async () => {
    server = await getTestServer();
  });
  afterAll(async () => {
    for (const c of clients) c.close();
    await pool.query("DELETE FROM notifications WHERE recipient_user_id = ANY($1)", [users]);
  });

  it("calling someone who isn't connected tells the caller at once and leaves one missed call", async () => {
    const caller = freshUserId("p62-caller");
    const callee = freshUserId("p62-callee");
    users.push(caller, callee);
    const a = await joinRoom(server.wsUrl, caller, freshRoomId("p62"));
    clients.push(a);
    const next = seqCounter();
    a.send({ type: "offer", ...relayEnvelope(next, callee), sdp: SDP });
    const msg = await a.waitFor((m: any) => m.type === "call-unavailable");
    expect(msg.targetId).toBe(callee);
    // The caller's later timeout for the same call doesn't add a second one.
    a.send({ type: "call-timeout", ...relayEnvelope(next, callee), callType: "video" });
    await new Promise((res) => setTimeout(res, 300));
    const rows = await waitForRows(callee, 1);
    expect(rows).toHaveLength(1);
    expect(rows[0].actor_user_id).toBe(caller);
    expect(rows[0].metadata.conversationId).toMatch(/^dm-/);
  });

  it("a cancelled call records a missed call with its type", async () => {
    const caller = freshUserId("p62-c2");
    const callee = freshUserId("p62-d2");
    users.push(caller, callee);
    const a = await joinRoom(server.wsUrl, caller, freshRoomId("p62"));
    clients.push(a);
    a.send({ type: "call-cancel", ...relayEnvelope(seqCounter(), callee), callType: "video" });
    const rows = await waitForRows(callee, 1);
    expect(rows).toHaveLength(1);
    expect(rows[0].metadata.callType).toBe("video");
  });

  it("an offer that does ring gets no 'unavailable' reply and no missed call", async () => {
    const caller = freshUserId("p62-c3");
    const callee = freshUserId("p62-d3");
    users.push(caller, callee);
    const room = freshRoomId("p62");
    const a = await joinRoom(server.wsUrl, caller, room, { inviteeIds: [callee] });
    const b = await joinRoom(server.wsUrl, callee, room);
    clients.push(a, b);
    a.send({ type: "offer", ...relayEnvelope(seqCounter(), callee), sdp: SDP });
    await b.waitFor((m: any) => m.type === "offer" && m.senderId === caller);
    await new Promise((res) => setTimeout(res, 300));
    expect(a.received.some((m: any) => m.type === "call-unavailable")).toBe(false);
    expect(await missedCalls(callee)).toHaveLength(0);
  });

  it("read receipts have their own limit, and the chat limit fits per-device sends", () => {
    const src = readFileSync(new URL("../src/ratelimit/wsRateLimiter.ts", import.meta.url), "utf8");
    expect(src).toMatch(/"message-read": "receipt"/);
    expect(config.wsRateLimits.receipt.max).toBeGreaterThanOrEqual(240);
    expect(config.wsRateLimits.chat.max).toBeGreaterThanOrEqual(120);
  });
});
