// -----------------------------------------------------------------------------
// PART 27 — "silent" inbox copies (not counted as unread, no notification)
// and history-sync between one account's own devices.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { joinRoom } from "./helpers/roomHelpers.js";
import type { TestClient } from "./helpers/wsClient.js";
import { pool } from "../src/db/pool.js";

describe("Part 27 — silent copies & history sync", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [ann, bob] = ["ann", "bob"].map((n) => `part27-${n}-${stamp}`);
  const dev = { ann1: `p27-a1-${stamp}`, ann2: `p27-a2-${stamp}`, bob: `p27-b-${stamp}` };
  const room = `chat_${[ann, bob].sort().join("_")}`;
  const clients: TestClient[] = [];
  const http = (method: string, path: string, u: string, body?: unknown) =>
    fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const env = (tag: string) => ({ ratchet: { header: { dhPublicKey: "k", previousChainLength: 0, messageNumber: 0 }, iv: "aXY=", ciphertext: tag } });
  const until = async (fn: () => Promise<boolean>) => { for (let i = 0; i < 40; i++) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };
  const count = async (u: string, d: string) => (await pool.query(`SELECT count(*)::int n FROM message_inbox WHERE recipient_user_id=$1 AND recipient_device_id=$2`, [u, d])).rows[0].n;

  beforeAll(async () => {
    server = await getTestServer();
    for (const [u, d] of [[ann, dev.ann1], [ann, dev.ann2], [bob, dev.bob]]) {
      await pool.query(`INSERT INTO devices (device_id, user_id, device_name, device_type, platform) VALUES ($1,$2,'t','web','web')`, [d, u]);
    }
  });
  afterAll(async () => {
    for (const c of clients) c.close();
    await pool.query("DELETE FROM message_inbox WHERE sender_user_id LIKE 'part27-%'");
    await pool.query("DELETE FROM devices WHERE user_id LIKE 'part27-%'");
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'part27-%'");
    await pool.query("DELETE FROM room_members WHERE user_id LIKE 'part27-%'");
    await pool.query("DELETE FROM rooms WHERE created_by LIKE 'part27-%'");
  });

  it("reactions and silent attachments (poll votes) are kept but not counted as unread, and don't notify", async () => {
    const a = await joinRoom(server.wsUrl, ann, room, { inviteeIds: [bob] });
    clients.push(a);
    a.send({ type: "live-chat-message", envelope: env("hello"), id: "m1", senderDeviceId: dev.ann1, targetDeviceId: dev.bob, recipientUserId: bob });
    a.send({ type: "message-reaction-added", envelope: env("react"), senderDeviceId: dev.ann1, targetDeviceId: dev.bob });
    a.send({ type: "live-chat-attachment", envelope: env("vote"), id: "pv_1", silent: true, senderDeviceId: dev.ann1, targetDeviceId: dev.bob, recipientUserId: bob });
    expect(await until(async () => (await count(bob, dev.bob)) === 3)).toBe(true);
    const summary = (await (await http("GET", `/inbox/summary?deviceId=${dev.bob}`, bob)).json()).rooms;
    expect(summary[room]).toBe(1); // only the real message
    await new Promise((r) => setTimeout(r, 300));
    const notes = (await pool.query(`SELECT count(*)::int n FROM notifications WHERE recipient_user_id=$1 AND type='new_message'`, [bob])).rows[0].n;
    expect(notes).toBeLessThanOrEqual(1); // the message may notify; the vote never does
  });

  it("history-sync reaches only the sender's OTHER device (live + inbox), never someone else", async () => {
    const a = clients[0];
    a.send({ type: "history-sync", envelope: env("history"), senderDeviceId: dev.ann1, targetDeviceId: dev.ann2 });
    const echo = await a.waitFor((m) => m.type === "history-sync");
    expect(echo).toMatchObject({ userId: ann, targetDeviceId: dev.ann2, senderDeviceId: dev.ann1 });
    expect(echo.inboxId).toMatch(/^[0-9]+$/);
    expect(await count(ann, dev.ann2)).toBe(1);
    const summary = (await (await http("GET", `/inbox/summary?deviceId=${dev.ann2}`, ann)).json()).rooms;
    expect(summary[room]).toBeUndefined(); // silent
    // aiming it at someone else's device is refused and nothing is kept
    a.send({ type: "history-sync", envelope: env("leak"), senderDeviceId: dev.ann1, targetDeviceId: dev.bob });
    expect(await a.waitFor((m) => m.type === "error" && /own active devices/.test(m.message))).toBeTruthy();
    expect(await count(bob, dev.bob)).toBe(3);
  });
});
