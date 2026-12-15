// -----------------------------------------------------------------------------
// PART 26 — Offline delivery: the encrypted inbox.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { joinRoom } from "./helpers/roomHelpers.js";
import type { TestClient } from "./helpers/wsClient.js";
import { pool } from "../src/db/pool.js";
import { sweepInbox } from "../src/services/inboxService.js";

describe("Part 26 — offline delivery (encrypted inbox)", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [ann, bob, cat] = ["ann", "bob", "cat"].map((n) => `part26-${n}-${stamp}`);
  const dev = { ann: `p26-ann-d-${stamp}`, bob: `p26-bob-d-${stamp}`, cat: `p26-cat-d-${stamp}` };
  const pairRoom = (a: string, b: string) => `chat_${[a, b].sort().join("_")}`;
  const clients: TestClient[] = [];
  const http = (method: string, path: string, u: string, body?: unknown) =>
    fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const env = (tag: string) => ({ ratchet: { header: { dhPublicKey: "k", previousChainLength: 0, messageNumber: 0 }, iv: "aXY=", ciphertext: tag } });
  const inbox = async (u: string, deviceId: string, roomId: string) =>
    (await (await http("GET", `/inbox?deviceId=${encodeURIComponent(deviceId)}&roomId=${encodeURIComponent(roomId)}`, u)).json()).entries as any[];
  const until = async (fn: () => Promise<boolean>) => { for (let i = 0; i < 40; i++) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };

  beforeAll(async () => {
    server = await getTestServer();
    // Groups only add real accounts (Medium round 2), so these test users get a profile row.
    for (const u of [ann, bob, cat]) await pool.query(`INSERT INTO users (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`, [u]);
    for (const [u, d] of [[ann, dev.ann], [bob, dev.bob], [cat, dev.cat]]) {
      await pool.query(`INSERT INTO devices (device_id, user_id, device_name, device_type, platform) VALUES ($1,$2,'t','web','web')`, [d, u]);
    }
  });
  afterAll(async () => {
    for (const c of clients) c.close();
    await pool.query("DELETE FROM message_inbox WHERE sender_user_id LIKE 'part26-%'");
    await pool.query("DELETE FROM devices WHERE user_id LIKE 'part26-%'");
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'part26-%'");
    await pool.query("DELETE FROM room_members WHERE user_id LIKE 'part26-%'");
    await pool.query("DELETE FROM rooms WHERE created_by LIKE 'part26-%'");
    await pool.query("DELETE FROM conversations WHERE created_by LIKE 'part26-%'");
  });

  it("1:1: a copy for an offline device is kept, fetched later, and deleted on ack", async () => {
    const room = pairRoom(ann, bob);
    const a = await joinRoom(server.wsUrl, ann, room, { inviteeIds: [bob] });
    clients.push(a);
    a.send({ type: "live-chat-message", envelope: env("hello-offline-bob"), id: "m1", senderDeviceId: dev.ann, targetDeviceId: dev.bob, recipientUserId: bob });
    // a copy aimed at a device of someone who isn't in this chat is NOT kept
    a.send({ type: "live-chat-message", envelope: env("sneaky"), id: "m2", senderDeviceId: dev.ann, targetDeviceId: dev.cat, recipientUserId: bob });
    expect(await until(async () => (await inbox(bob, dev.bob, room)).length === 1)).toBe(true);
    const [entry] = await inbox(bob, dev.bob, room);
    expect(entry.frame).toMatchObject({ type: "live-chat-message", userId: ann, id: "m1", targetDeviceId: dev.bob, envelope: env("hello-offline-bob") });
    // exact text, key order included — the ratchet authenticates the header's JSON text
    expect(JSON.stringify(entry.frame.envelope)).toBe(JSON.stringify(env("hello-offline-bob")));
    expect(await inbox(cat, dev.cat, room)).toEqual([]);
    // someone else can't read or ack it
    expect(await inbox(cat, dev.bob, room)).toEqual([]);
    expect((await (await http("POST", "/inbox/ack", cat, { deviceId: dev.cat, ids: [entry.inboxId] })).json()).deleted).toBe(0);
    const summary = (await (await http("GET", `/inbox/summary?deviceId=${dev.bob}`, bob)).json()).rooms;
    expect(summary[room]).toBe(1);
    // SYS-B04: another of Bob's devices (wrong deviceId) can't clear this device's copy.
    expect((await (await http("POST", "/inbox/ack", bob, { deviceId: "some-other-device", ids: [entry.inboxId] })).json()).deleted).toBe(0);
    expect((await (await http("POST", "/inbox/ack", bob, { deviceId: dev.bob, ids: [entry.inboxId] })).json()).deleted).toBe(1);
    expect(await inbox(bob, dev.bob, room)).toEqual([]);
  });

  it("1:1: an online device gets the live copy with its inboxId", async () => {
    const room = pairRoom(ann, bob);
    const b = await joinRoom(server.wsUrl, bob, room);
    clients.push(b);
    clients[0].send({ type: "message-edit", envelope: env("edit"), senderDeviceId: dev.ann, targetDeviceId: dev.bob });
    const live = await b.waitFor((m) => m.type === "message-edit");
    expect(live.inboxId).toMatch(/^[0-9]+$/);
    expect((await inbox(bob, dev.bob, room)).map((e) => e.inboxId)).toEqual([live.inboxId]);
    await http("POST", "/inbox/ack", bob, { deviceId: dev.bob, ids: [live.inboxId] });
  });

  it("groups: each member device's copy is kept; spoofed or non-member copies are not; one notification per cooldown", async () => {
    const gid = (await (await http("POST", "/groups", ann, { name: "Inbox Squad", memberIds: [bob, cat] })).json()).group.conversationId;
    const a = await joinRoom(server.wsUrl, ann, gid);
    clients.push(a);
    const frame = (tag: string) => ({
      type: "group-envelopes", senderDeviceId: dev.ann, envelopes: [
        { targetUserId: bob, targetDeviceId: dev.bob, envelope: env(`${tag}-bob`) },
        { targetUserId: cat, targetDeviceId: dev.cat, envelope: env(`${tag}-cat`) },
        { targetUserId: bob, targetDeviceId: dev.cat, envelope: env(`${tag}-spoof`) },
      ],
    });
    a.send(frame("g1"));
    a.send(frame("g2"));
    expect(await until(async () => (await inbox(bob, dev.bob, gid)).length === 2)).toBe(true);
    const bobs = await inbox(bob, dev.bob, gid);
    expect(bobs[0].frame).toMatchObject({ type: "group-envelopes", userId: ann, senderDeviceId: dev.ann, roomId: gid });
    expect(JSON.stringify(bobs[0].frame.envelopes[0].envelope.ratchet.header)).toBe(JSON.stringify(env("x").ratchet.header));
    expect(bobs.map((e) => e.frame.envelopes[0].envelope.ratchet.ciphertext).sort()).toEqual(["g1-bob", "g2-bob"]); // two frames from one socket may be stored in either order
    const cats = await inbox(cat, dev.cat, gid);
    expect(cats.map((e) => e.frame.envelopes[0].envelope.ratchet.ciphertext).sort()).toEqual(["g1-cat", "g2-cat"]);
    const noteCount = async () => (await pool.query(`SELECT count(*)::int AS n FROM notifications WHERE recipient_user_id = $1 AND content_id = $2`, [bob, gid])).rows[0].n;
    expect(await until(async () => (await noteCount()) >= 1)).toBe(true);
    await new Promise((r) => setTimeout(r, 300));
    expect(await noteCount()).toBe(1); // two messages, one notification (cooldown)

    // removed members' leftover copies stay theirs to fetch, but nothing new is kept for them
    await http("DELETE", `/groups/${gid}/members/${cat}`, ann);
    a.send(frame("g3"));
    expect(await until(async () => (await inbox(bob, dev.bob, gid)).length === 3)).toBe(true);
    expect((await inbox(cat, dev.cat, gid)).length).toBe(2);
  });

  it("your own message never makes the chat unread for you (read time + inbox summary)", async () => {
    const room = pairRoom(ann, bob);
    const dmId = `dm-${[ann, bob].sort().join(":")}`;
    const ann2 = `p26-ann-d2-${stamp}`;
    await pool.query(`INSERT INTO devices (device_id, user_id, device_name, device_type, platform) VALUES ($1,$2,'t','web','web')`, [ann2, ann]);
    await pool.query(`INSERT INTO conversations (conversation_id, is_group, last_message_at) VALUES ($1, false, now() - interval '1 hour') ON CONFLICT DO NOTHING`, [dmId]);
    await pool.query(`INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1,$2),($1,$3) ON CONFLICT DO NOTHING`, [dmId, ann, bob]);
    try {
      clients[0].send({ type: "live-chat-message", envelope: env("mine"), id: "own1", senderDeviceId: dev.ann, targetDeviceId: dev.bob, recipientUserId: bob });
      clients[0].send({ type: "live-chat-message", envelope: env("mine-sync"), id: "own1", senderDeviceId: dev.ann, targetDeviceId: ann2, recipientUserId: bob });
      const row = async (u: string) => (await pool.query(
        `SELECT c.last_message_at, cm.last_read_at FROM conversations c JOIN conversation_members cm USING (conversation_id) WHERE c.conversation_id = $1 AND cm.user_id = $2`, [dmId, u])).rows[0];
      expect(await until(async () => (await row(ann)).last_read_at !== null)).toBe(true);
      const mine = await row(ann);
      expect(new Date(mine.last_read_at).getTime()).toBe(new Date(mine.last_message_at).getTime()); // read, but never past the last recorded message
      expect((await row(bob)).last_read_at).toBeNull(); // still unread for the other person
      expect(await until(async () => (await inbox(ann, ann2, room)).length === 1)).toBe(true);
      const summary = (await (await http("GET", `/inbox/summary?deviceId=${ann2}`, ann)).json()).rooms;
      expect(summary[room]).toBeUndefined(); // my own synced copy isn't a "new message"
    } finally {
      await pool.query(`DELETE FROM conversations WHERE conversation_id = $1`, [dmId]);
    }
  });

  it("the hourly sweep removes expired copies", async () => {
    await pool.query(`UPDATE message_inbox SET expires_at = now() - interval '1 minute' WHERE recipient_user_id = $1`, [cat]);
    await sweepInbox();
    const r = await pool.query(`SELECT count(*)::int AS n FROM message_inbox WHERE recipient_user_id = $1`, [cat]);
    expect(r.rows[0].n).toBe(0);
  });

  it("validates input", async () => {
    expect((await http("GET", `/inbox?deviceId=${dev.bob}`, bob)).status).toBe(400);
    expect((await http("POST", "/inbox/ack", bob, { ids: [] })).status).toBe(400);
    expect((await fetch(`${server.baseUrl}/inbox/summary?deviceId=x`)).status).toBe(401);
  });
});
