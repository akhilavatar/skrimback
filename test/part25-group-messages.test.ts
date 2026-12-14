// -----------------------------------------------------------------------------
// PART 25 — Group messages (Part 2): end-to-end-encrypted group delivery.
//   * content only moves as "group-envelopes"; each member gets ONLY the
//     copies addressed to them; plaintext group content is refused
//   * removing someone drops their live connection at once
//   * membership notices are broadcast live and kept for offline members
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { joinRoom } from "./helpers/roomHelpers.js";
import type { TestClient } from "./helpers/wsClient.js";
import { pool } from "../src/db/pool.js";

describe("Part 25 — group messages", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [owner, ann, bob, cat] = ["owner", "ann", "bob", "cat"].map((n) => `part25-${n}-${stamp}`);
  const clients: TestClient[] = [];
  let gid = "";

  const http = (method: string, path: string, u: string, body?: unknown) =>
    fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const join = async (u: string) => { const c = await joinRoom(server.wsUrl, u, gid); clients.push(c); return c; };
  const env = (tag: string) => ({ ratchet: { header: { dhPublicKey: "k", previousChainLength: 0, messageNumber: 0 }, iv: "aXY=", ciphertext: tag } });
  const quiet = (c: TestClient, pred: (m: any) => boolean, ms = 400) =>
    new Promise<boolean>((resolve) => { const n = c.received.length; setTimeout(() => resolve(!c.received.slice(n).some(pred)), ms); });

  beforeAll(async () => {
    server = await getTestServer();
    await pool.query(
      `INSERT INTO users (user_id, username, display_name) VALUES ($1,$2,'Owner'),($3,$4,'Ann'),($5,$6,'Bob'),($7,$8,'Cat') ON CONFLICT DO NOTHING`,
      [owner, `o${stamp}`, ann, `a${stamp}`, bob, `b${stamp}`, cat, `c${stamp}`],
    ).catch(() => undefined);
    const r = await http("POST", "/groups", owner, { name: "Hyd Squad", memberIds: [ann, bob] });
    gid = (await r.json()).group.conversationId;
  });
  afterAll(async () => {
    for (const c of clients) c.close();
    await pool.query("DELETE FROM room_members WHERE user_id LIKE 'part25-%'");
    await pool.query("DELETE FROM rooms WHERE created_by LIKE 'part25-%'");
    await pool.query("DELETE FROM conversations WHERE created_by LIKE 'part25-%'");
    await pool.query("DELETE FROM users WHERE user_id LIKE 'part25-%'").catch(() => undefined);
    await pool.query("DELETE FROM devices WHERE user_id LIKE 'part25-%'");
  });

  it("each member receives only their own encrypted copies; the sender gets an ack", async () => {
    const [o, a, b] = [await join(owner), await join(ann), await join(bob)];
    o.send({
      type: "group-envelopes",
      senderDeviceId: "dev-o1",
      envelopes: [
        { targetUserId: ann, targetDeviceId: "dev-a1", envelope: env("for-ann-1") },
        { targetUserId: ann, targetDeviceId: "dev-a2", envelope: env("for-ann-2") },
        { targetUserId: bob, targetDeviceId: "dev-b1", envelope: env("for-bob") },
        { targetUserId: cat, targetDeviceId: "dev-c1", envelope: env("for-cat-not-a-member") },
      ],
    });
    const atAnn = await a.waitFor((m) => m.type === "group-envelopes");
    const atBob = await b.waitFor((m) => m.type === "group-envelopes");
    expect(atAnn.userId).toBe(owner);
    expect(atAnn.senderDeviceId).toBe("dev-o1");
    expect(atAnn.envelopes.map((e: any) => e.targetDeviceId).sort()).toEqual(["dev-a1", "dev-a2"]);
    expect(atBob.envelopes.map((e: any) => e.envelope.ratchet.ciphertext)).toEqual(["for-bob"]);
    const ack = await o.waitFor((m) => m.type === "group-envelopes-ack");
    expect(ack.deliveredTo).toBe(2);
    expect(JSON.stringify(atBob)).not.toContain("for-ann");
  });

  it("refuses readable (plaintext) group content and 1:1-style broadcasts in a group room", async () => {
    const a = clients[1];
    for (const msg of [
      { type: "live-chat-message", text: "hello in the clear", id: "m1" },
      { type: "live-chat-attachment", payload: { cdnUrl: "x" }, id: "m2" },
      { type: "message-reaction-added", messageId: "m1", emoji: "🔥" },
      { type: "live-chat-message", envelope: env("x"), id: "m3" },
    ]) {
      a.send(msg);
      const err = await a.waitFor((m) => m.type === "error" && m.code === "GROUP_E2E_REQUIRED");
      expect(err).toBeTruthy();
      a.received.length = 0;
    }
    expect(await quiet(clients[2], (m) => m.type === "live-chat-message")).toBe(true);
  });

  it("group-envelopes outside a group room are rejected", async () => {
    const stray = await joinRoom(server.wsUrl, owner, `part25-room-${stamp}`);
    clients.push(stray);
    stray.send({ type: "group-envelopes", senderDeviceId: "d", envelopes: [{ targetUserId: ann, targetDeviceId: "x", envelope: env("x") }] });
    expect(await stray.waitFor((m) => m.type === "error")).toBeTruthy();
  });

  it("removing a member drops their live connection immediately and they get nothing more", async () => {
    const [o, a, b] = clients;
    const r = await http("DELETE", `/groups/${gid}/members/${bob}`, owner);
    expect(r.status).toBe(200);
    const revoked = await b.waitFor((m) => m.type === "room-access-revoked");
    expect(revoked.reason).toBe("removed");
    const notice = await a.waitFor((m) => m.type === "group-member-event" && m.event.kind === "removed");
    expect(notice.event).toMatchObject({ actorUserId: owner, actorName: "Owner", targetUserId: bob, targetName: "Bob" });
    o.send({ type: "group-envelopes", senderDeviceId: "dev-o1", envelopes: [{ targetUserId: bob, targetDeviceId: "dev-b1", envelope: env("after-removal") }] });
    expect(await quiet(b, (m) => m.type === "group-envelopes")).toBe(true);
    // and they can't come back in
    b.send({ type: "join", roomId: gid });
    expect(await b.waitFor((m) => m.type === "error")).toBeTruthy();
  });

  it("notices are saved: added / left / owner hand-over, visible via /events (members only, since they joined)", async () => {
    await http("POST", `/groups/${gid}/members`, owner, { userIds: [cat] });
    await http("PATCH", `/groups/${gid}/members/${ann}`, owner, { role: "admin" });
    await http("PATCH", `/groups/${gid}`, owner, { name: "Hyd Squad 2" });
    await http("POST", `/groups/${gid}/leave`, owner);

    const annEvents = (await (await http("GET", `/groups/${gid}/events`, ann)).json()).events;
    expect(annEvents.map((e: any) => e.kind)).toEqual(["created", "removed", "added", "role", "renamed", "left", "owner"]);
    expect(annEvents.find((e: any) => e.kind === "owner").targetUserId).toBe(ann);
    expect(annEvents.find((e: any) => e.kind === "renamed").detail).toEqual({ name: "Hyd Squad 2" });

    const catEvents = (await (await http("GET", `/groups/${gid}/events`, cat)).json()).events;
    expect(catEvents[0].kind).toBe("added"); // nothing from before cat joined
    const after = catEvents[0].id;
    const later = (await (await http("GET", `/groups/${gid}/events?after=${after}`, cat)).json()).events;
    expect(later.every((e: any) => Number(e.id) > Number(after))).toBe(true);

    expect((await http("GET", `/groups/${gid}/events`, bob)).status).toBe(403);
    expect((await http("GET", `/groups/gconv-nope/events`, ann)).status).toBe(404);
  });

  it("POST /devices/lookup returns every member's active devices in one call", async () => {
    await pool.query(
      `INSERT INTO devices (device_id, user_id, device_name, device_type, platform, status) VALUES
        ($1,$2,'p','web','web','active'),($3,$2,'p','web','web','active'),($4,$5,'p','web','web','revoked'),($6,$5,'p','web','web','active')`,
      [`part25-d1-${stamp}`, ann, `part25-d2-${stamp}`, `part25-d3-${stamp}`, cat, `part25-d4-${stamp}`],
    );
    const r = await http("POST", "/devices/lookup", owner, { userIds: [ann, cat, "part25-nobody"] });
    expect(r.status).toBe(200);
    const { devices } = await r.json();
    expect(devices[ann].sort()).toEqual([`part25-d1-${stamp}`, `part25-d2-${stamp}`].sort());
    expect(devices[cat]).toEqual([`part25-d4-${stamp}`]);
    expect(devices["part25-nobody"]).toEqual([]);
    expect((await http("POST", "/devices/lookup", owner, { userIds: [] })).status).toBe(400);
    expect((await fetch(`${server.baseUrl}/devices/lookup`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userIds: [ann] }) })).status).toBe(401);
  });
});
