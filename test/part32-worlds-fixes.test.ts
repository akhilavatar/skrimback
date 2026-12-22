// -----------------------------------------------------------------------------
// PART 32 — Worlds fixes: single-World page for non-members, members list,
// real comments + likes, owners told about join requests, https-only post
// media, rules saved on the server, Report, owner-only pricing, "My
// membership", per-World notification settings, events without a time.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { giveAdultDob } from "./helpers/adultDob.js";
import { installRazorpayMock } from "./helpers/razorpayMock.js";

describe("Part 32 — Worlds fixes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [owner, member, outsider] = ["owner", "member", "outsider"].map((n) => `part32-${n}-${stamp}`);
  let openId = "";
  let privId = "";
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const notes = async (u: string, type: string) => (await pool.query(`SELECT * FROM notifications WHERE recipient_user_id = $1 AND type = $2`, [u, type])).rows;
  let postId = "";

  beforeAll(async () => {
    server = await getTestServer();
    installRazorpayMock();
    await giveAdultDob(owner, member);
    const open = await http("POST", "/worlds", owner, { name: "Open Thirty Two", memberRules: ["Be kind"] });
    expect(open.status).toBe(201);
    openId = open.j.world.worldId;
    const priv = await http("POST", "/worlds", owner, { name: "Secret Thirty Two", isPrivate: true, memberRules: ["Hidden rule"] });
    expect(priv.status).toBe(201);
    privId = priv.j.world.worldId;
    expect((await http("POST", "/skrimchat-world-members/join", member, { worldId: openId })).status).toBeLessThan(300);
    const p = await http("POST", `/worlds/${openId}/posts`, member, { type: "text", text: "Hello world" });
    expect(p.status).toBe(201);
    postId = p.j.post.id;
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM worlds WHERE world_id IN ($1, $2)`, [openId, privId]);
    await pool.query(`DELETE FROM notifications WHERE recipient_user_id LIKE 'part32-%'`);
  });

  it("anyone can open a World's page; a private one shows a request-to-join card without its rules; a deleted one is 404", async () => {
    const pub = await http("GET", `/worlds/${openId}`, outsider);
    expect(pub.j.world).toMatchObject({ name: "Open Thirty Two", members: 2, joined: false, rules: ["Be kind"] });
    const priv = await http("GET", `/worlds/${privId}`, outsider);
    expect(priv.status).toBe(200);
    expect(priv.j.world).toMatchObject({ isPrivate: true, joined: false, pending: false, rules: [] });
    expect((await http("GET", `/worlds/p32-gone-${stamp}`, outsider)).status).toBe(404);
  });

  it("a join request to a private World notifies the owner, and the page then shows it as pending", async () => {
    expect((await http("POST", "/skrimchat-world-members/request-join", outsider, { worldId: privId })).status).toBe(202);
    await new Promise((r) => setTimeout(r, 300));
    const n = await notes(owner, "world_join_request");
    expect(n.length).toBe(1);
    expect(n[0].actor_user_id).toBe(outsider);
    expect(n[0].metadata.worldName).toBe("Secret Thirty Two");
    expect((await http("GET", `/worlds/${privId}`, outsider)).j.world.pending).toBe(true);
  });

  it("members (only) can see the real members list, owner first", async () => {
    // Fix round 3 (WLD-B31): a plain member sees no account ids, only who is "me".
    const r = await http("GET", `/worlds/${openId}/members`, member);
    expect(r.j.members.map((m: any) => [m.role, m.isMe])).toEqual([["owner", false], ["member", true]]);
    expect(JSON.stringify(r.j.members)).not.toContain(owner);
    // The owner still gets ids, to change roles.
    const asOwner = await http("GET", `/worlds/${openId}/members`, owner);
    expect(asOwner.j.members.map((m: any) => [m.userId, m.role])).toEqual([[owner, "owner"], [member, "member"]]);
    expect((await http("GET", `/worlds/${openId}/members`, outsider)).status).toBe(403);
  });

  it("comments and likes are saved for everyone, notify the post author, and show on the post", async () => {
    const c = await http("POST", `/worlds/${openId}/posts/${postId}/comments`, owner, { text: "Welcome!" });
    expect(c.status).toBe(201);
    expect((await http("POST", `/worlds/${openId}/posts/${postId}/spark`, owner)).j).toMatchObject({ sparkCount: 1, mySparked: true });
    await http("POST", `/worlds/${openId}/posts/${postId}/spark`, owner); // twice = still one
    const list = await http("GET", `/worlds/${openId}/posts/${postId}/comments`, member);
    expect(list.j.comments.map((x: any) => x.text)).toEqual(["Welcome!"]);
    const posts = (await http("GET", `/worlds/${openId}/posts`, member)).j.posts;
    expect(posts[0]).toMatchObject({ sparkCount: 1, mySparked: false, commentCount: 1, authorRole: "member" });
    await new Promise((r) => setTimeout(r, 300));
    expect((await notes(member, "world_post_comment")).length).toBe(1);
    expect((await http("POST", `/worlds/${openId}/posts/${postId}/comments`, outsider, { text: "hi" })).status).toBe(403);
    // Someone else can't delete it; the author can.
    expect((await http("DELETE", `/worlds/${openId}/posts/${postId}/comments/${c.j.comment.id}`, member)).status).toBe(403);
    expect((await http("DELETE", `/worlds/${openId}/posts/${postId}/comments/${c.j.comment.id}`, owner)).status).toBe(200);
    expect((await http("DELETE", `/worlds/${openId}/posts/${postId}/spark`, owner)).j.sparkCount).toBe(0);
  });

  it("post photos/videos must be uploaded https links", async () => {
    expect((await http("POST", `/worlds/${openId}/posts`, member, { type: "text", text: "pic", imageUrl: "data:image/png;base64,AAAA" })).status).toBe(400);
    expect((await http("POST", `/worlds/${openId}/posts`, member, { type: "text", text: "vid", videoUrl: "blob:http://x/1" })).status).toBe(400);
    expect((await http("POST", `/worlds/${openId}/posts`, member, { type: "text", text: "pic", imageUrl: "https://cdn.example/a.jpg" })).status).toBe(201);
  });

  it("an event with no time has no time (not 00:00)", async () => {
    const e = await http("POST", `/worlds/${openId}/posts`, owner, { type: "event", eventTitle: "Meetup", eventDate: "2030-01-05" });
    expect(e.j.post.eventTime).toBe("");
    const t = await http("POST", `/worlds/${openId}/posts`, owner, { type: "event", eventTitle: "Late", eventDate: "2030-01-05", eventTime: "20:00" });
    expect(t.j.post.eventTime).toBe("20:00");
  });

  it("rules are saved on the server by the owner only", async () => {
    expect((await http("PUT", `/worlds/${openId}/rules`, member, { rules: ["x"] })).status).toBe(403);
    expect((await http("PUT", `/worlds/${openId}/rules`, owner, { rules: ["Be kind", "No spam"] })).j.rules).toEqual(["Be kind", "No spam"]);
    expect((await http("GET", `/worlds/${openId}`, outsider)).j.world.rules).toEqual(["Be kind", "No spam"]);
  });

  it("Report saves a real report (once per person)", async () => {
    expect((await http("POST", `/worlds/${openId}/report`, outsider, { reason: "spam", details: "ads" })).status).toBe(201);
    expect((await http("POST", `/worlds/${openId}/report`, outsider, { reason: "scam" })).status).toBe(409); // Low WLD-B41: one report per person
    const rows = (await pool.query(`SELECT reason FROM world_reports WHERE world_id = $1`, [openId])).rows;
    expect(rows).toEqual([{ reason: "spam" }]);
  });

  it("only the owner can set a one-time price", async () => {
    expect((await http("PUT", `/worlds/${openId}/pricing`, member, { isPaid: true, pricePaise: 9900 })).status).toBe(403);
    expect((await http("PUT", `/worlds/${openId}/pricing`, owner, { isPaid: true, pricePaise: 50 })).status).toBe(400);
    expect((await http("PUT", `/worlds/${openId}/pricing`, owner, { isPaid: true, pricePaise: 9900 })).j).toMatchObject({ paid: true, price: 9900 });
    expect((await http("PUT", `/worlds/${openId}/pricing`, owner, { isPaid: false })).j.paid).toBe(false);
  });

  it("paying for a World always charges the World's real price (not what the app sends)", async () => {
    await http("PUT", `/worlds/${openId}/pricing`, owner, { isPaid: true, pricePaise: 24900 });
    const o = await http("POST", "/payments/create-order", outsider, { amount: 9900, purchaseType: "world_subscription", referenceId: openId });
    expect(o.status).toBeLessThan(300);
    expect(o.j.amount).toBe(24900);
    await http("PUT", `/worlds/${openId}/pricing`, owner, { isPaid: false });
    expect((await http("POST", "/payments/create-order", outsider, { amount: 9900, purchaseType: "world_subscription", referenceId: openId })).status).toBe(400);
  });

  it("My membership shows the real role, join date and payment (if any)", async () => {
    const r = await http("GET", `/worlds/${openId}/my-access`, member);
    expect(r.j.access).toMatchObject({ role: "member", payment: null });
    expect(typeof r.j.access.joinedAt).toBe("string");
    expect((await http("GET", `/worlds/${openId}/my-access`, outsider)).status).toBe(403);
  });

  it("World notification settings are saved and actually stop announcements", async () => {
    expect((await http("GET", `/worlds/${openId}/notification-settings`, member)).j.settings.announcements).toBe(true);
    expect((await http("PUT", `/worlds/${openId}/notification-settings`, member, { announcements: false })).j.settings).toMatchObject({ announcements: false, events: true });
    await http("POST", `/worlds/${openId}/posts`, owner, { type: "announcement", text: "Big news" });
    await new Promise((r) => setTimeout(r, 400));
    expect((await notes(member, "world_announcement")).length).toBe(0);
    expect((await notes(member, "world_event")).length).toBe(2); // events still on
    // Turning off comments stops comment notifications too.
    await http("PUT", `/worlds/${openId}/notification-settings`, member, { comments: false });
    await http("POST", `/worlds/${openId}/posts/${postId}/comments`, owner, { text: "quiet" });
    await new Promise((r) => setTimeout(r, 300));
    expect((await notes(member, "world_post_comment")).length).toBe(1); // still just the earlier one
  });
});
