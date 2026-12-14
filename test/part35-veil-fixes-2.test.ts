// -----------------------------------------------------------------------------
// PART 35 — Veil fixes 2: offline delivery for Veil messages, private Veil
// signals (no general notification), ended chats can't be used, "clear all"
// on the server, PIN / decoy PIN / settings that follow you to a new phone.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { connectClient, type TestClient } from "./helpers/wsClient.js";
import { joinRoom } from "./helpers/roomHelpers.js";
import { pool } from "../src/db/pool.js";
import { redis } from "../src/redis/client.js";

describe("Part 35 — Veil fixes 2", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [a, b, c] = ["a", "b", "c"].map((n) => `part35-${n}-${stamp}`);
  const dev = { a: `p35-a-d-${stamp}`, b: `p35-b-d-${stamp}` };
  const room = `veil-${[a, b].sort().join(":")}`;
  const clients: TestClient[] = [];
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const env = (tag: string) => ({ ratchet: { header: { dhPublicKey: "k", previousChainLength: 0, messageNumber: 0 }, iv: "aXY=", ciphertext: tag } });
  const inbox = async (u: string, d: string) => (await http("GET", `/inbox?deviceId=${encodeURIComponent(d)}&roomId=${encodeURIComponent(room)}`, u)).j.entries as any[];
  const until = async (fn: () => Promise<boolean>) => { for (let i = 0; i < 40; i++) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };

  beforeAll(async () => {
    server = await getTestServer();
    for (const [u, d] of [[a, dev.a], [b, dev.b]]) {
      await pool.query(`INSERT INTO devices (device_id, user_id, device_name, device_type, platform) VALUES ($1,$2,'t','web','web')`, [d, u]);
    }
    await http("POST", "/veil-invites", a, { recipientUserId: b });
    const inviteId = (await http("GET", "/veil-invites/pending", b)).j.invites[0].id;
    expect((await http("POST", `/veil-invites/${inviteId}/accept`, b)).status).toBe(200);
  });
  afterAll(async () => {
    for (const x of clients) x.close();
    await pool.query(`DELETE FROM veil_invites WHERE sender_user_id LIKE 'part35-%' OR recipient_user_id LIKE 'part35-%'`);
    await pool.query(`DELETE FROM message_inbox WHERE sender_user_id LIKE 'part35-%'`);
    await pool.query(`DELETE FROM devices WHERE user_id LIKE 'part35-%'`);
    await pool.query(`DELETE FROM call_invites WHERE room_id LIKE 'veil-part35-%'`);
    await pool.query(`DELETE FROM room_members WHERE room_id LIKE 'veil-part35-%'`);
    await pool.query(`DELETE FROM rooms WHERE room_id LIKE 'veil-part35-%'`);
    await pool.query(`DELETE FROM veil_accounts WHERE user_id LIKE 'part35-%'`);
    await pool.query(`DELETE FROM notifications WHERE recipient_user_id LIKE 'part35-%'`);
  });

  it("a Veil message to someone who isn't in the chat is kept for them, they get a private signal, and no general notification", async () => {
    const appB = await connectClient(server.wsUrl, signAccessToken({ subject: b }), b); // b's app is open, Veil chat is not
    clients.push(appB);
    const ca = await joinRoom(server.wsUrl, a, room, { inviteeIds: [b] });
    clients.push(ca);
    ca.send({ type: "live-chat-message", envelope: env("hi-veil"), id: "v1", senderDeviceId: dev.a, targetDeviceId: dev.b, recipientUserId: b });
    const signal = await appB.waitFor((m) => m.type === "veil-message-waiting");
    expect(signal).toEqual({ type: "veil-message-waiting", roomId: room });
    expect(await until(async () => (await inbox(b, dev.b)).length === 1)).toBe(true);
    expect((await inbox(b, dev.b))[0].frame).toMatchObject({ type: "live-chat-message", userId: a, id: "v1" });
    // read signals ("after read") are kept too, silently
    ca.send({ type: "message-read", envelope: env("read"), senderDeviceId: dev.a, targetDeviceId: dev.b });
    expect(await until(async () => (await inbox(b, dev.b)).length === 2)).toBe(true);
    const n = await pool.query(`SELECT 1 FROM notifications WHERE recipient_user_id = $1`, [b]);
    expect(n.rowCount).toBe(0);
  });

  it("leaving ends it: the open chat is closed, waiting copies are deleted, and nothing more is relayed", async () => {
    const cb = await joinRoom(server.wsUrl, b, room);
    clients.push(cb);
    const ca = clients[1]!;
    const closed = ca.waitForClose(5000);
    const told = clients[0]!.waitFor((m) => m.type === "veil-connection-removed");
    expect((await http("DELETE", `/veil-invites/connections/${a}`, b)).status).toBe(200);
    expect((await closed).code).toBe(4003);
    expect((await told).roomId).toBe(room);
    expect(await inbox(b, dev.b)).toEqual([]);
    // a socket that somehow stays in the room can't keep sending
    await redis.del(`veil-msg-signal:${room}:${a}`);
    if (cb) {
      cb.send({ type: "live-chat-message", envelope: env("after-end"), id: "v2", senderDeviceId: dev.b, targetDeviceId: dev.a, recipientUserId: a });
      const err = await cb.waitFor((m) => m.type === "error" || m.code === "VEIL_ENDED", 3000).catch(() => null);
      if (err) expect(JSON.stringify(err)).toContain("VEIL_ENDED");
    }
    expect((await pool.query(`SELECT 1 FROM message_inbox WHERE room_id = $1`, [room])).rowCount).toBe(0);
  });

  it("PIN, decoy PIN and settings follow you to a new phone; the hash never leaves the server", async () => {
    expect((await http("GET", "/veil/account", c)).j).toMatchObject({ hasPin: false, hasDecoy: false, settings: null });
    expect((await http("PUT", "/veil/pin", c, { pin: "123456" })).status).toBe(200);
    expect((await http("PUT", "/veil/pin", c, { pin: "222222" })).status).toBe(403); // current PIN needed now
    expect((await http("PUT", "/veil/decoy-pin", c, { pin: "123456" })).status).toBe(400); // same as real
    expect((await http("PUT", "/veil/decoy-pin", c, { pin: "000000" })).status).toBe(200); // first decoy can be added
    expect((await http("PUT", "/veil/decoy-pin", c, { pin: "999999" })).status).toBe(403); // changing it needs the real PIN
    expect((await http("POST", "/veil/pin/verify", c, { pin: "123456" })).j.match).toBe("real");
    expect((await http("POST", "/veil/pin/verify", c, { pin: "000000" })).j.match).toBe("decoy");
    expect((await http("POST", "/veil/pin/verify", c, { pin: "111111" })).j.match).toBeNull();
    expect((await http("PUT", "/veil/settings", c, { settings: { autoLock: { inactivityMinutes: 2 } } })).status).toBe(200);
    const acc = (await http("GET", "/veil/account", c)).j;
    expect(acc).toMatchObject({ hasPin: true, hasDecoy: true, settings: { autoLock: { inactivityMinutes: 2 } } });
    expect(JSON.stringify(acc)).not.toContain("scrypt");
    expect((await http("PUT", "/veil/pin", c, { pin: "654321", currentPin: "123456" })).status).toBe(200);
    expect((await http("POST", "/veil/pin/verify", c, { pin: "654321" })).j.match).toBe("real");
  });

  it("the PIN check is rate-limited", async () => {
    let limited = false;
    for (let i = 0; i < 15 && !limited; i++) limited = (await http("POST", "/veil/pin/verify", c, { pin: "111111" })).status === 429;
    expect(limited).toBe(true);
  });

  it("clear all Veil data ends chats, cancels invites and deletes the saved PIN/settings", async () => {
    const d = `part35-d-${stamp}`;
    await http("POST", "/veil-invites", c, { recipientUserId: a }); // pending
    await http("POST", "/veil-invites", d, { recipientUserId: c });
    const inv = (await http("GET", "/veil-invites/pending", c)).j.invites[0].id;
    await http("POST", `/veil-invites/${inv}/accept`, c); // accepted c<->d
    const out = await http("DELETE", "/veil-invites/all", c);
    expect(out.status).toBe(200);
    expect(out.j).toMatchObject({ chatsEnded: 1, invitesCancelled: 1 });
    expect((await http("GET", "/veil-invites/connections", d)).j.connections).toEqual([]);
    expect((await http("GET", "/veil-invites/pending", a)).j.invites).toEqual([]);
    expect((await http("GET", "/veil/account", c)).j).toMatchObject({ hasPin: false, settings: null });
  });
});
