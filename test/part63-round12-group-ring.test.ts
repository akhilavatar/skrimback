// -----------------------------------------------------------------------------
// PART 63 — fix round 12 (CALL-B18): starting a group call rings the
// group's other members; non-members are never rung.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { connectClient, type TestClient } from "./helpers/wsClient.js";
import { joinRoom } from "./helpers/roomHelpers.js";
import { pool } from "../src/db/pool.js";
import { createGroupChat, addMember } from "../src/services/groupChatService.js";
import { createGroup } from "../src/services/groupsService.js";

describe("Part 63 — round 12: group call ringing", () => {
  let server: TestServerHandle;
  const stamp = randomUUID().slice(0, 8);
  const [admin, member, outsider] = ["admin", "member", "outsider"].map((n) => `part63-${n}-${stamp}`);
  const chatId = `group-part63-${stamp}`;
  const clients: TestClient[] = [];

  beforeAll(async () => {
    server = await getTestServer();
    // Groups only add real accounts (Medium round 2), so these test users get a profile row.
    for (const u of [admin, member, outsider, `part63-owner-${stamp}`, `part63-friend-${stamp}`]) await pool.query(`INSERT INTO users (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`, [u]);
    await createGroupChat(chatId, admin);
    await addMember(chatId, admin, member, "member");
  });
  afterAll(async () => {
    for (const c of clients) c.close();
    await pool.query("DELETE FROM group_chats WHERE chat_id = $1", [chatId]);
  });

  it("rings members (not outsiders) once when the call starts", async () => {
    const m = await connectClient(server.wsUrl, signAccessToken({ subject: member }), member);
    const o = await connectClient(server.wsUrl, signAccessToken({ subject: outsider }), outsider);
    clients.push(m, o);
    const a = await joinRoom(server.wsUrl, admin, chatId, { inviteeIds: [member, outsider], callType: "audio" } as any);
    clients.push(a);
    const ring = await m.waitFor((x: any) => x.type === "group-call-ring" && x.roomId === chatId);
    expect(ring).toMatchObject({ from: admin, callType: "audio" });
    await new Promise((r) => setTimeout(r, 300));
    expect(o.received.some((x: any) => x.type === "group-call-ring")).toBe(false);
  });

  it("rings members of a group made in the groups system too", async () => {
    const [owner, friend] = ["owner", "friend"].map((n) => `part63-${n}-${stamp}`);
    const made: any = await createGroup(owner, { name: "Part 63", memberIds: [friend] });
    const groupId = made.group?.conversationId ?? made.value?.conversationId ?? made.conversationId;
    expect(typeof groupId).toBe("string");
    const f = await connectClient(server.wsUrl, signAccessToken({ subject: friend }), friend);
    clients.push(f);
    const o = await joinRoom(server.wsUrl, owner, groupId, { inviteeIds: [friend] } as any);
    clients.push(o);
    const ring = await f.waitFor((x: any) => x.type === "group-call-ring" && x.roomId === groupId);
    expect(ring).toMatchObject({ from: owner, callType: "video" });
    await pool.query("DELETE FROM conversations WHERE conversation_id = $1", [groupId]);
  });

  describe("live streams (CALL-B19, JRN-B53)", () => {
    const host = `part63-host-${stamp}`;
    const watcher = `part63-watcher-${stamp}`;
    const http = async (method: string, path: string, user: string, body?: unknown) => {
      const r = await fetch(`${server.baseUrl}${path}`, {
        method,
        headers: { Authorization: `Bearer ${signAccessToken({ subject: user })}`, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
    };
    afterAll(async () => {
      await pool.query("DELETE FROM room_members WHERE user_id LIKE 'part63-%'");
      await pool.query("DELETE FROM rooms WHERE created_by LIKE 'part63-%'");
      await pool.query("DELETE FROM users WHERE user_id LIKE 'part63-%'");
    });

    it("viewers count as viewers, the list names the host, and everyone hears when it ends", async () => {
      await pool.query(`INSERT INTO users (user_id, username, display_name) VALUES ($1, $2, 'Asha') ON CONFLICT DO NOTHING`, [host, `h${stamp}`]);
      const made = await http("POST", "/streams", host, {});
      expect(made.status).toBe(201);
      const roomId = made.j.stream.room_id as string;
      if (made.j.stream.status !== "live") expect((await http("POST", `/streams/${roomId}/start`, host)).status).toBe(200);

      const h = await joinRoom(server.wsUrl, host, roomId, { role: "streamer" });
      clients.push(h);
      const w = await connectClient(server.wsUrl, signAccessToken({ subject: watcher }), watcher);
      clients.push(w);
      // The app used to join as "normal"; the server now makes them a viewer.
      w.send({ type: "join", roomId });
      const joined = await w.waitFor((m: any) => m.type === "joined" && m.roomId === roomId);
      expect(joined.role).toBe("viewer");
      const seen = await h.waitFor((m: any) => m.type === "user-joined" && m.userId === watcher);
      expect(seen.role).toBe("viewer");

      const list = await http("GET", "/streams?status=live&sort=trending&pageSize=50", watcher);
      const card = list.j.streams.find((s: any) => s.room_id === roomId);
      expect(card.host_name).toBe("Asha");

      expect((await http("POST", `/streams/${roomId}/end`, host)).status).toBe(200);
      const ended = await w.waitFor((m: any) => m.type === "stream-status" && m.roomId === roomId);
      expect(ended.status).toBe("ended");
    });
  });
});
