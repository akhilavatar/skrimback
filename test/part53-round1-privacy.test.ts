// -----------------------------------------------------------------------------
// PART 53 — Fix round 1: private accounts and blocks are respected
// everywhere (SET-B08, PUL-B17/18/19, SPK-B22, VIB-B10, IDN-B40/41/42,
// DIS-B03), and data retention keeps everything until the owner picks a
// time limit (SET-B19). Every case is checked from a second account.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { runDailyRetentionCheck } from "../src/jobs/dataRetentionJob.js";

describe("Part 53 — round 1 privacy and blocks", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  // priv = private account, fan = approved follower, out = not a follower,
  // blk = blocked by priv, pub = public account that blocks out.
  const [priv, fan, out, blk, pub] = ["priv", "fan", "out", "blk", "pub"].map((n) => `part53-${n}-${stamp}`);
  const uname = (u: string) => `${u.split("-")[1]}53_${stamp}`;
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const word = `R1SECRET${stamp}`;
  let privPost: any;
  let privSpark: any;
  let privVibe: any;
  let pubPost: any;

  beforeAll(async () => {
    server = await getTestServer();
    for (const u of [priv, fan, out, blk, pub]) {
      await http("PATCH", "/users/me", u, { username: uname(u), bio: `bio of ${u}`, location: "Hyderabad" });
    }
    await pool.query(`INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [fan, priv]);
    expect((await http("PATCH", "/users/me/privacy", priv, { isPrivate: true })).status).toBe(200);
    expect((await http("POST", `/blocked-users/${blk}`, priv)).status).toBeLessThan(300);
    expect((await http("POST", `/blocked-users/${out}`, pub)).status).toBeLessThan(300);
    privPost = (await http("POST", "/posts", priv, { caption: `post ${word}` })).j.post;
    privSpark = (await http("POST", "/sparks", priv, { type: "text", textContent: `spark ${word}` })).j.spark;
    privVibe = (await http("POST", "/vibes", priv, { vibeType: "text", caption: `vibe ${word}` })).j.vibe;
    pubPost = (await http("POST", "/posts", pub, { caption: `public ${word}` })).j.post;
    await http("POST", "/users/me/portfolio", priv, { title: `work ${word}` });
  });
  afterAll(async () => {
    await pool.query("DELETE FROM reposts WHERE reposter_user_id LIKE 'part53-%'");
    await pool.query("DELETE FROM pulse_posts WHERE author_user_id LIKE 'part53-%'");
    await pool.query("DELETE FROM sparks WHERE author_user_id LIKE 'part53-%'");
    await pool.query("DELETE FROM vibes WHERE author_user_id LIKE 'part53-%'");
    await pool.query("DELETE FROM portfolio_entries WHERE user_id LIKE 'part53-%'");
    await pool.query("DELETE FROM data_retention_settings WHERE user_id LIKE 'part53-%'");
    await pool.query("DELETE FROM blocked_users WHERE blocker_id LIKE 'part53-%'");
    await pool.query("DELETE FROM follows WHERE follower_id LIKE 'part53-%'");
  });

  const ids = (list: any[] | undefined) => (list ?? []).map((x) => x.id);

  it("feeds hide private and blocked authors (SET-B08, PUL-B18, VIB-B10)", async () => {
    for (const viewer of [out, blk]) {
      expect(ids((await http("GET", "/posts?limit=50", viewer)).j.posts)).not.toContain(privPost.id);
      expect(ids((await http("GET", "/sparks?limit=50", viewer)).j.sparks)).not.toContain(privSpark.id);
      expect(ids((await http("GET", "/vibes?limit=50", viewer)).j.vibes)).not.toContain(privVibe.id);
    }
    expect(ids((await http("GET", "/posts?limit=50", out)).j.posts)).not.toContain(pubPost.id);
    expect(ids((await http("GET", "/posts?limit=50", fan)).j.posts)).toContain(privPost.id);
    expect(ids((await http("GET", "/vibes?limit=50", fan)).j.vibes)).toContain(privVibe.id);
  });

  it("opening one item by id is a 404 for people who can't see it (PUL-B17, SPK-B22)", async () => {
    for (const viewer of [out, blk]) {
      expect((await http("GET", `/posts/${privPost.id}`, viewer)).status).toBe(404);
      expect((await http("GET", `/sparks/${privSpark.id}`, viewer)).status).toBe(404);
      expect((await http("GET", `/vibes/${privVibe.id}`, viewer)).status).toBe(404);
    }
    expect((await http("GET", `/posts/${pubPost.id}`, out)).status).toBe(404);
    expect((await http("GET", `/posts/${privPost.id}`, fan)).status).toBe(200);
    expect((await http("GET", `/posts/${privPost.id}`, priv)).status).toBe(200);
  });

  it("can't repost what you can't see (PUL-B19)", async () => {
    const r = await http("POST", "/reposts", out, { originalContentType: "pulse_post", originalContentId: privPost.id });
    expect(r.status).toBe(404);
  });

  it("followers lists and portfolio stay locked (IDN-B40, IDN-B41)", async () => {
    const f = await http("GET", `/users/${priv}/followers`, out);
    expect(f.status).toBe(200);
    expect(f.j.followers).toEqual([]);
    expect((await http("GET", `/users/${priv}/following`, out)).j.following).toEqual([]);
    expect((await http("GET", `/users/${priv}/followers`, blk)).status).toBe(404);
    expect((await http("GET", `/users/${priv}/followers`, fan)).j.followers.map((x: any) => x.userId)).toContain(fan);
    expect((await http("GET", `/users/${priv}/portfolio`, out)).j.entries).toEqual([]);
    expect((await http("GET", `/users/${priv}/portfolio`, fan)).j.entries).toHaveLength(1);
  });

  it("search hides blocked people, private details and hidden content (IDN-B42, DIS-B03)", async () => {
    const outUsers = (await http("GET", `/discover/search?q=${uname(priv)}`, out)).j.users as any[];
    const shown = outUsers.find((u) => u.userId === priv);
    expect(shown).toBeTruthy();
    expect(shown.bio).toBeNull();
    expect(shown.location).toBeNull();
    expect((await http("GET", `/discover/search?q=${uname(priv)}`, fan)).j.users.find((u: any) => u.userId === priv).bio).toBe(`bio of ${priv}`);
    expect(((await http("GET", `/discover/search?q=${uname(priv)}`, blk)).j.users as any[]).some((u) => u.userId === priv)).toBe(false);
    expect(((await http("GET", `/discover/search?q=${uname(pub)}`, out)).j.users as any[]).some((u) => u.userId === pub)).toBe(false);

    const outPosts = (await http("GET", `/discover/search?q=${word}`, out)).j.posts as any[];
    expect(outPosts.map((p) => p.id)).not.toEqual(expect.arrayContaining([privPost.id]));
    expect(outPosts.some((p) => [privPost.id, privSpark.id, privVibe.id, pubPost.id].includes(p.id))).toBe(false);
    const fanPosts = ((await http("GET", `/discover/search?q=${word}`, fan)).j.posts as any[]).map((p) => p.id);
    expect(fanPosts).toEqual(expect.arrayContaining([privPost.id, privSpark.id, privVibe.id, pubPost.id]));

    const suggested = ((await http("GET", "/discover/suggested-creators", blk)).j.creators as any[]).map((c) => c.userId);
    expect(suggested).not.toContain(priv);
  });

  it("data retention keeps everything until the owner picks a limit (SET-B19)", async () => {
    const settings = (await http("GET", "/data-retention-settings", pub)).j;
    const row = (settings.settings as any[]).find((s: any) => s.contentType === "pulse_posts");
    expect(row.retentionDays).toBe(0);
    expect(row.isDefault).toBe(true);

    await pool.query(`UPDATE pulse_posts SET created_at = now() - interval '800 days' WHERE id = $1`, [pubPost.id]);
    await runDailyRetentionCheck();
    expect((await pool.query(`SELECT 1 FROM pulse_posts WHERE id = $1`, [pubPost.id])).rowCount).toBe(1);

    expect((await http("PATCH", "/data-retention-settings", pub, { contentType: "pulse_posts", retentionDays: 0 })).status).toBe(200);
    await runDailyRetentionCheck();
    expect((await pool.query(`SELECT 1 FROM pulse_posts WHERE id = $1`, [pubPost.id])).rowCount).toBe(1);

    expect((await http("PATCH", "/data-retention-settings", pub, { contentType: "pulse_posts", retentionDays: 365 })).status).toBe(200);
    await runDailyRetentionCheck();
    expect((await pool.query(`SELECT 1 FROM pulse_posts WHERE id = $1`, [pubPost.id])).rowCount).toBe(0);
  });
});
