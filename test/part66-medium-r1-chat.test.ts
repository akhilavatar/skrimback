// -----------------------------------------------------------------------------
// PART 66 — Medium round 1 (chat): the hello from a chat request stays with
// the chat, a new chat isn't "unread", a declined sender can't keep
// re-sending, blocked senders' requests are hidden, mood is only for people
// you chat with, and Vibe story photos must come from the app's storage.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 66 — Medium round 1: chat", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [a, b, c, d, e] = ["a", "b", "c", "d", "e"].map((n) => `part66-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    for (const [u, name] of [[a, "Alpha"], [b, "Bravo"], [c, "Charlie"], [d, "Delta"], [e, "Echo"]] as const) {
      await http("PATCH", "/users/me", u, { username: `p66${name.toLowerCase()}${stamp}`.slice(0, 30), displayName: name });
    }
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM conversations WHERE conversation_id IN (SELECT conversation_id FROM conversation_members WHERE user_id LIKE 'part66-%')`);
    await pool.query(`DELETE FROM message_requests WHERE requester_id LIKE 'part66-%' OR recipient_id LIKE 'part66-%'`);
    await pool.query(`DELETE FROM blocked_users WHERE blocker_id LIKE 'part66-%'`);
    await pool.query(`DELETE FROM vibe_stories WHERE user_id LIKE 'part66-%'`);
  });

  it("keeps the request's hello with the chat, and a brand-new chat isn't unread", async () => {
    const sent = await http("POST", "/message-requests", b, { recipientId: a, introText: "Hi, we met at the meetup" });
    expect(sent.status).toBe(201);
    const accepted = await http("POST", `/message-requests/${sent.j.request.id}/accept`, a);
    expect(accepted.status).toBeLessThan(300);
    const list = (await http("GET", "/conversations", a)).j.conversations as any[];
    const chat = list.find((x) => x.participants.some((p: any) => p.userId === b));
    expect(chat.requestIntro).toEqual({ fromUserId: b, text: "Hi, we met at the meetup" });
    // Both people have a read position from the start, so nothing shows as unread.
    expect(chat.lastReadAt).not.toBeNull();
    const fromB = ((await http("GET", "/conversations", b)).j.conversations as any[]).find((x) => x.conversationId === chat.conversationId);
    expect(fromB.requestIntro?.text).toBe("Hi, we met at the meetup");
    expect(fromB.lastReadAt).not.toBeNull();
  });

  it("after a decline, sending again doesn't reopen the request or notify again", async () => {
    const first = await http("POST", "/message-requests", c, { recipientId: a, introText: "hello?" });
    expect(first.status).toBe(201);
    expect((await http("POST", `/message-requests/${first.j.request.id}/decline`, a)).status).toBeLessThan(300);
    const again = await http("POST", "/message-requests", c, { recipientId: a, introText: "hello again?" });
    expect(again.status).toBeLessThan(300);
    const row = await pool.query(`SELECT status FROM message_requests WHERE requester_id = $1 AND recipient_id = $2`, [c, a]);
    expect(row.rows[0].status).toBe("declined");
    const incoming = (await http("GET", "/message-requests", a)).j.requests as any[];
    expect(incoming.some((r) => r.requesterId === c || r.requester?.userId === c)).toBe(false);
  });

  it("hides a pending request from someone you've since blocked", async () => {
    const sent = await http("POST", "/message-requests", d, { recipientId: a, introText: "hey" });
    expect(sent.status).toBe(201);
    let incoming = (await http("GET", "/message-requests", a)).j.requests as any[];
    expect(incoming.some((r) => r.id === sent.j.request.id)).toBe(true);
    expect((await http("POST", `/blocked-users/${d}`, a)).status).toBeLessThan(300);
    incoming = (await http("GET", "/message-requests", a)).j.requests as any[];
    expect(incoming.some((r) => r.id === sent.j.request.id)).toBe(false);
  });

  it("shows a mood only to people you chat with", async () => {
    expect((await http("PATCH", "/users/me/mood", a, { mood: "happy" })).status).toBe(200);
    expect((await http("GET", `/users/${a}/mood`, a)).status).toBe(200); // yourself
    expect((await http("GET", `/users/${a}/mood`, b)).status).toBe(200); // shares a chat
    const stranger = await http("GET", `/users/${a}/mood`, e);
    expect(stranger.status).toBe(403);
    expect(stranger.j.code).toBe("NOT_A_CONTACT");
  });

  it("only takes Vibe story photos from the app's own storage", async () => {
    const bad = await http("POST", "/vibe-stories", e, { text: "look", imageUrl: "http://tracker.example.com/pixel.gif" });
    expect(bad.status).toBe(400);
    const notUrl = await http("POST", "/vibe-stories", e, { text: "look", imageUrl: "javascript:alert(1)" });
    expect(notUrl.status).toBe(400);
    const textOnly = await http("POST", "/vibe-stories", e, { text: "just text" });
    expect(textOnly.status).toBe(201);
  });
});
