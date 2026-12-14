// -----------------------------------------------------------------------------
// PART 37 — Signal fixes: new notification kinds (follow / message requests,
// game challenges, comment replies + mentions, new Vibes from people you
// follow, Blaze Run reminders), likes only at milestones, delete / clear.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { runBlazeReminderCheck } from "../src/jobs/blazeReminderJob.js";

describe("Part 37 — Signal fixes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [a, b, c] = ["a", "b", "c"].map((n) => `part37-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const types = async (u: string) =>
    (await pool.query(`SELECT type FROM notifications WHERE recipient_user_id = $1 ORDER BY created_at`, [u])).rows.map((r) => r.type);
  const wait = () => new Promise((r) => setTimeout(r, 300));

  beforeAll(async () => {
    server = await getTestServer();
    for (const [u, n] of [[a, "Alpha"], [b, "Bravo"], [c, "Charlie"]] as const) {
      await http("PATCH", "/users/me", u, { username: `p37${n.toLowerCase()}${stamp}`.slice(0, 30), displayName: n });
    }
  });
  afterAll(async () => {
    for (const t of ["notifications WHERE recipient_user_id", "follows WHERE follower_id", "follow_requests WHERE requester_id", "message_requests WHERE requester_id", "vibes WHERE author_user_id", "pulse_posts WHERE author_user_id", "content_comments WHERE author_user_id", "content_reactions WHERE user_id", "user_stats WHERE user_id", "notification_preferences WHERE user_id"]) {
      await pool.query(`DELETE FROM ${t} LIKE 'part37-%'`).catch(() => {});
    }
    await pool.query(`UPDATE users SET is_private = false WHERE user_id LIKE 'part37-%'`).catch(() => {});
  });

  it("new settings save and come back", async () => {
    const p = await http("PATCH", "/notifications/preferences", a, { newVibesEnabled: false, reactionMilestonesOnly: true, blazeReminderTime: "20:00" });
    expect(p.status).toBe(200);
    expect((await http("GET", "/notifications/preferences", a)).j.preferences).toMatchObject({ newVibesEnabled: false, reactionMilestonesOnly: true, blazeReminderTime: "20:00" });
    expect((await http("PATCH", "/notifications/preferences", a, { blazeReminderTime: "25:00" })).status).toBe(400);
    await http("PATCH", "/notifications/preferences", a, { newVibesEnabled: true });
  });

  it("follow request and message request notify the person", async () => {
    await http("PATCH", "/users/me/privacy", b, { isPrivate: true });
    await http("POST", `/follows/${b}`, a);
    await http("POST", "/message-requests", a, { recipientId: c, introText: "hi there" });
    await wait();
    expect(await types(b)).toContain("follow_request");
    expect(await types(c)).toContain("message_request");
  });

  it("a reply tells the person replied to; an @mention in a comment tells them", async () => {
    const post = (await http("POST", "/posts", a, { caption: "p37 post" })).j.post;
    const top = (await http("POST", `/comments/pulse_post/${post.id}`, b, { text: "first" })).j.comment;
    await http("POST", `/comments/pulse_post/${post.id}`, c, { text: `reply @p37bravo${stamp}`.slice(0, 60), replyToId: top.id });
    await wait();
    expect((await types(b)).filter((t) => t === "comment_reply")).toHaveLength(1); // not also a "mention" for the same person
    const post2 = (await http("POST", "/posts", c, { caption: "p37 post 2" })).j.post;
    await http("POST", `/comments/pulse_post/${post2.id}`, b, { text: `hey @p37alpha${stamp}`.slice(0, 60) });
    await wait();
    expect(await types(a)).toContain("mention");
  });

  it("likes only at milestones when that setting is on", async () => {
    const post = (await http("POST", "/posts", a, { caption: "milestone post" })).j.post;
    await pool.query(`DELETE FROM notifications WHERE recipient_user_id = $1 AND type = 'reaction'`, [a]);
    await http("PUT", `/reactions/pulse_post/${post.id}`, b, { reactionType: "pulse" }); // 1st -> milestone
    await http("PUT", `/reactions/pulse_post/${post.id}`, c, { reactionType: "pulse" }); // 2nd -> no
    expect((await types(a)).filter((t) => t === "reaction")).toHaveLength(1);
  });

  it("a new Vibe tells followers (once per few hours)", async () => {
    await http("POST", `/follows/${a}`, c);
    await http("POST", "/vibes", a, { vibeType: "text", caption: "new vibe 1" });
    await http("POST", "/vibes", a, { vibeType: "text", caption: "new vibe 2" });
    await wait();
    expect((await types(c)).filter((t) => t === "new_vibe")).toHaveLength(1);
  });

  it("Blaze Run reminder at the chosen hour, once a day, only if not active today", async () => {
    const now = new Date("2026-11-15T14:40:00Z"); // 20:10 IST
    await pool.query(
      `INSERT INTO user_stats (user_id, blaze_run_days, blaze_run_last_active_date) VALUES ($1, 5, '2026-11-14')
       ON CONFLICT (user_id) DO UPDATE SET blaze_run_days = 5, blaze_run_last_active_date = '2026-11-14'`,
      [a],
    );
    await runBlazeReminderCheck(now);
    await runBlazeReminderCheck(now);
    expect((await types(a)).filter((t) => t === "blaze_reminder")).toHaveLength(1);
  });

  it("delete one / clear all", async () => {
    const list = (await http("GET", "/notifications", a)).j.notifications;
    expect(list.length).toBeGreaterThan(1);
    expect((await http("DELETE", `/notifications/${list[0].id}`, b)).status).toBe(404); // not yours
    expect((await http("DELETE", `/notifications/${list[0].id}`, a)).status).toBe(200);
    expect((await http("DELETE", "/notifications", a)).j.deleted).toBe(list.length - 1);
    expect((await http("GET", "/notifications", a)).j.notifications).toEqual([]);
  });
});
