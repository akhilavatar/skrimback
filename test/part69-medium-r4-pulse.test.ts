// -----------------------------------------------------------------------------
// PART 69 — Medium round 4 (Pulse): nobody can react to, comment on, vote on
// or save a sealed Time Capsule, a scheduled post that isn't live yet, a
// post from someone they blocked (or who blocked them) or a private
// account they don't follow; blocked people's comments are hidden; pins
// follow the same rule; the author can list, move and post-now their
// scheduled posts; Hindi/Telugu hashtags are accepted.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 69 — Medium round 4: Pulse", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [author, fan, blocked, priv, stranger] = ["author", "fan", "blocked", "priv", "stranger"].map((n) => `part69-${n}-${stamp}`);
  let livePost = "";
  let sealedPost = "";
  let scheduledPost = "";
  let privPost = "";
  const http = async (method: string, path: string, u: string | null, body?: unknown) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (u) headers.Authorization = `Bearer ${signAccessToken({ subject: u })}`;
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const insertPost = async (who: string, extra = "", values: unknown[] = []) => {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO pulse_posts (author_user_id, caption${extra ? ", " + extra.split("=")[0] : ""}) VALUES ($1, 'p69'${extra ? ", $2" : ""}) RETURNING id`,
      [who, ...values],
    );
    return r.rows[0].id;
  };

  beforeAll(async () => {
    server = await getTestServer();
    for (const u of [author, fan, blocked, priv, stranger]) await pool.query(`INSERT INTO users (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [u]);
    await pool.query(`UPDATE users SET is_private = true WHERE user_id = $1`, [priv]);
    livePost = await insertPost(author);
    sealedPost = await insertPost(author, "unlock_at", [new Date(Date.now() + 86_400_000)]);
    scheduledPost = await insertPost(author, "created_at", [new Date(Date.now() + 86_400_000)]);
    privPost = await insertPost(priv);
    await pool.query(`INSERT INTO blocked_users (blocker_id, blocked_id) VALUES ($1, $2)`, [author, blocked]);
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM content_comments WHERE author_user_id LIKE 'part69-%'`);
    await pool.query(`DELETE FROM content_reactions WHERE user_id LIKE 'part69-%'`).catch(() => undefined);
    await pool.query(`DELETE FROM notifications WHERE recipient_user_id LIKE 'part69-%'`);
    await pool.query(`DELETE FROM blocked_users WHERE blocker_id LIKE 'part69-%'`);
    await pool.query(`DELETE FROM pulse_posts WHERE author_user_id LIKE 'part69-%'`);
  });

  it("blocks reacting, commenting, voting and saving where the person can't see the post", async () => {
    for (const [who, id] of [[fan, sealedPost], [fan, scheduledPost], [blocked, livePost], [stranger, privPost]] as const) {
      expect((await http("PUT", `/reactions/pulse_post/${id}`, who, { reactionType: "blaze" })).status).toBe(404);
      expect((await http("POST", `/comments/pulse_post/${id}`, who, { text: "hi" })).status).toBe(404);
      expect((await http("GET", `/comments/pulse_post/${id}`, who)).status).toBe(404);
      expect((await http("POST", `/skrimchat-saved-items/save`, who, { postId: id })).status).toBe(404);
      expect((await http("POST", `/posts/${id}/poll-vote`, who, { optionId: "o1" })).status).toBe(404);
    }
    // The blocker can't interact with the blocked person's side either.
    const blockedsPost = await insertPost(blocked);
    expect((await http("PUT", `/reactions/pulse_post/${blockedsPost}`, author, { reactionType: "blaze" })).status).toBe(404);
    // Normal case still works, and the author can still use their own sealed post.
    expect((await http("PUT", `/reactions/pulse_post/${livePost}`, fan, { reactionType: "blaze" })).status).toBe(200);
    expect((await http("POST", `/comments/pulse_post/${sealedPost}`, author, { text: "note to self" })).status).toBe(201);
  });

  it("hides comments from blocked people and sends them no notifications", async () => {
    const other = await insertPost(stranger);
    // Comment written before the block took effect.
    await pool.query(`INSERT INTO content_comments (content_type, content_id, author_user_id, text) VALUES ('pulse_post', $1, $2, 'from blocked')`, [other, blocked]);
    const list = await http("GET", `/comments/pulse_post/${other}`, author);
    expect(list.status).toBe(200);
    expect(list.j.comments.some((c: { authorUserId: string }) => c.authorUserId === blocked)).toBe(false);
    const { createNotification } = await import("../src/services/notificationsService.js");
    expect(await createNotification({ recipientUserId: author, actorUserId: blocked, type: "reaction" })).toBeNull();
  });

  it("shows pins only to people who can see the account", async () => {
    expect((await http("PUT", `/users/me/pinned-posts`, priv, { postIds: [privPost] })).status).toBe(200);
    expect((await http("GET", `/users/${priv}/pinned-posts`, stranger)).j.postIds).toEqual([]);
    expect((await http("GET", `/users/${priv}/pinned-posts`, priv)).j.postIds).toEqual([privPost]);
    expect((await http("GET", `/users/bad%20id!/pinned-posts`, stranger)).status).toBe(400);
  });

  it("lets the author list, move and post their scheduled posts now", async () => {
    const mine = await http("GET", `/posts/scheduled/mine`, author);
    expect(mine.status).toBe(200);
    expect(mine.j.posts.map((p: { id: string }) => p.id)).toContain(scheduledPost);
    expect((await http("PATCH", `/posts/${scheduledPost}/schedule`, fan, { scheduledFor: null })).status).toBe(403);
    const later = new Date(Date.now() + 2 * 86_400_000).toISOString();
    expect((await http("PATCH", `/posts/${scheduledPost}/schedule`, author, { scheduledFor: later })).status).toBe(200);
    expect((await http("PATCH", `/posts/${scheduledPost}/schedule`, author, { scheduledFor: null })).status).toBe(200);
    expect((await http("GET", `/posts/${scheduledPost}`, fan)).status).toBe(200);
    expect((await http("PATCH", `/posts/${scheduledPost}/schedule`, author, { scheduledFor: null })).status).toBe(409);
  });

  it("accepts Hindi and Telugu hashtags", async () => {
    expect((await http("GET", `/posts?hashtag=${encodeURIComponent("पोस्ट")}`, fan)).status).toBe(200);
    expect((await http("GET", `/posts?hashtag=${encodeURIComponent("తెలుగు")}`, fan)).status).toBe(200);
    const bad = await http("GET", `/posts?hashtag=${encodeURIComponent("a b")}`, fan);
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.j)).toContain("valid hashtag");
  });
});
