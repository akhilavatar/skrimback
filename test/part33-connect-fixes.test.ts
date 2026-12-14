// -----------------------------------------------------------------------------
// PART 33 — Connect fixes: real online status (with privacy), mute / pin /
// delete a chat for yourself, a short hello with message requests, group
// invite links, Vibe stories, call bookmarks.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { setPresence } from "../src/redis/presence.js";

describe("Part 33 — Connect fixes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [a, b, c, d] = ["a", "b", "c", "d"].map((n) => `part33-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const dm = [a, b].sort();
  const dmId = `dm-${dm[0]}:${dm[1]}`;
  let groupId = "";

  beforeAll(async () => {
    server = await getTestServer();
    for (const [u, name] of [[a, "Alpha"], [b, "Bravo"], [c, "Charlie"], [d, "Delta"]] as const) {
      await http("PATCH", "/users/me", u, { username: `p33${name.toLowerCase()}${stamp}`.slice(0, 30), displayName: name });
    }
    // a <-> b follow each other, so they can chat.
    await http("POST", `/follows/${b}`, a);
    await http("POST", `/follows/${a}`, b);
    expect((await http("POST", "/conversations", a, { participantUserId: b })).status).toBeLessThan(300);
    const g = await http("POST", "/groups", a, { name: "P33 Group", memberIds: [b] });
    expect(g.status).toBe(201);
    groupId = g.j.group.conversationId;
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM conversations WHERE conversation_id IN ($1, $2)`, [dmId, groupId]);
    await pool.query(`DELETE FROM message_requests WHERE requester_id LIKE 'part33-%'`);
    await pool.query(`DELETE FROM vibe_stories WHERE user_id LIKE 'part33-%'`);
    await pool.query(`DELETE FROM call_bookmarks WHERE user_id LIKE 'part33-%'`);
    await pool.query(`DELETE FROM follows WHERE follower_id LIKE 'part33-%'`);
  });

  it("online status is real, only for people you chat with, and hidden both ways when you turn it off", async () => {
    expect((await http("GET", `/presence/users/${b}`, a)).j.online).toBe(false);
    await setPresence(b, "online");
    expect((await http("GET", `/presence/users/${b}`, a)).j.online).toBe(true);
    expect((await http("GET", `/presence/users/${b}`, c)).j.online).toBeNull(); // no shared chat
    await http("PUT", "/users/me/online-status", b, { visible: false });
    expect((await http("GET", `/presence/users/${b}`, a)).j.online).toBeNull();
    expect((await http("GET", `/presence/users/${a}`, b)).j.online).toBeNull(); // you hid yours -> you can't see others'
    await http("PUT", "/users/me/online-status", b, { visible: true });
  });

  it("mute / pin / delete are just for you; a deleted chat comes back when there's a new message", async () => {
    const p = await http("PATCH", `/conversations/${dmId}/me`, a, { muted: true, pinned: true });
    expect(p.j).toMatchObject({ muted: true, pinned: true, hidden: false });
    let list = (await http("GET", "/conversations", a)).j.conversations;
    expect(list[0]).toMatchObject({ conversationId: dmId, muted: true, pinned: true });
    expect((await http("GET", "/conversations", b)).j.conversations.find((x: any) => x.conversationId === dmId).muted).toBe(false);
    await http("PATCH", `/conversations/${dmId}/me`, a, { hidden: true });
    list = (await http("GET", "/conversations", a)).j.conversations;
    expect(list.find((x: any) => x.conversationId === dmId)).toBeUndefined();
    await pool.query(`UPDATE conversations SET last_message_at = now() + interval '1 second' WHERE conversation_id = $1`, [dmId]);
    list = (await http("GET", "/conversations", a)).j.conversations;
    expect(list.find((x: any) => x.conversationId === dmId)).toBeTruthy();
    expect((await http("PATCH", `/conversations/${dmId}/me`, c, { muted: true })).status).toBe(404);
  });

  it("a message request can carry a short hello that the recipient sees", async () => {
    const r = await http("POST", "/message-requests", c, { recipientId: a, introText: "Hi! We met at the meetup" });
    expect(r.status).toBeLessThan(300);
    const reqs = (await http("GET", "/message-requests", a)).j.requests;
    expect(reqs.find((x: any) => x.requester.userId === c).introText).toBe("Hi! We met at the meetup");
    expect((await http("POST", "/message-requests", d, { recipientId: a, introText: "x".repeat(201) })).status).toBe(400);
  });

  it("group invite links: admins get one, anyone with it can join, reset kills the old one", async () => {
    expect((await http("POST", `/groups/${groupId}/invite-link`, b)).status).toBe(403); // plain member
    const t1 = (await http("POST", `/groups/${groupId}/invite-link`, a)).j.token;
    expect((await http("POST", `/groups/${groupId}/invite-link`, a)).j.token).toBe(t1); // stable
    const preview = await http("GET", `/group-invites/${t1}`, c);
    expect(preview.j.group).toMatchObject({ name: "P33 Group", memberCount: 2, alreadyMember: false });
    expect((await http("POST", `/group-invites/${t1}/join`, c)).j).toMatchObject({ conversationId: groupId, alreadyMember: false });
    expect((await http("POST", `/group-invites/${t1}/join`, c)).j.alreadyMember).toBe(true);
    const t2 = (await http("POST", `/groups/${groupId}/invite-link`, a, { reset: true })).j.token;
    expect(t2).not.toBe(t1);
    expect((await http("POST", `/group-invites/${t1}/join`, d)).status).toBe(404);
    expect((await http("GET", "/groups", c)).j.groups.some((g: any) => g.conversationId === groupId)).toBe(true);
  });

  it("Vibe stories are seen by people you chat with — not strangers — and can be deleted", async () => {
    expect((await http("POST", "/vibe-stories", a, { emoji: "🍲", text: "COOKING", caption: "Biryani time" })).status).toBe(201);
    const forB = (await http("GET", "/vibe-stories", b)).j.stories;
    expect(forB.find((s: any) => s.userId === a)).toMatchObject({ content: { emoji: "🍲", text: "COOKING", caption: "Biryani time" }, displayName: "Alpha" });
    expect((await http("GET", "/vibe-stories", d)).j.stories.find((s: any) => s.userId === a)).toBeUndefined();
    // A new one replaces the old.
    await http("POST", "/vibe-stories", a, { emoji: "☕", text: "CHAI" });
    expect((await http("GET", "/vibe-stories", a)).j.stories.filter((s: any) => s.userId === a).length).toBe(1);
    await http("DELETE", "/vibe-stories/me", a);
    expect((await http("GET", "/vibe-stories", b)).j.stories.find((s: any) => s.userId === a)).toBeUndefined();
    expect((await http("POST", "/vibe-stories", a, {})).status).toBe(400);
  });

  it("call bookmarks are saved on the server", async () => {
    const bm = { id: "cb_1_x", contactId: b, contactName: "Bravo", type: "audio", isGroupCall: false, bookmarkedAt: Date.now(), durationAtBookmark: 42 };
    expect((await http("POST", "/call-bookmarks", a, bm)).status).toBe(201);
    expect((await http("GET", "/call-bookmarks", a)).j.bookmarks).toEqual([bm]);
    expect((await http("GET", "/call-bookmarks", b)).j.bookmarks).toEqual([]);
    await http("DELETE", "/call-bookmarks/cb_1_x", a);
    expect((await http("GET", "/call-bookmarks", a)).j.bookmarks).toEqual([]);
  });
});
