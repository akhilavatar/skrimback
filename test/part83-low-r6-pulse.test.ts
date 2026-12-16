// -----------------------------------------------------------------------------
// PART 83 — Low round 6 (Pulse, Sparks, Vibes): posts and Vibes carry the real
// repost count and "reposted by me" (PUL-B36, VIB-B04); a reshare can be
// undone by content id (VIB-B04); "Hide this post" is kept per account and
// hides its reposts too (PUL-B31); Vibe media must be https and colours hex
// (VIB-B12); Highlights have caps and a safe cover (SPK-B25); deleting a
// Spark removes its Highlight link (SPK-B27).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 83 — Low round 6: Pulse, Sparks, Vibes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const id = (n: string) => `part83-${n}-${stamp}`;
  const [author, fan, other] = ["author", "fan", "other"].map(id);
  let postId = "";
  let vibeId = "";
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    postId = (await pool.query<{ id: string }>(`INSERT INTO pulse_posts (author_user_id, caption) VALUES ($1, 'p83 post') RETURNING id`, [author])).rows[0].id;
    const v = await http("POST", "/vibes", author, { vibeType: "text", caption: "p83 vibe", bgColor: "#FFD166" });
    expect(v.status).toBe(201);
    vibeId = v.j.vibe.id;
    await pool.query(`INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [fan, other]);
  });
  afterAll(async () => {
    for (const q of [
      "DELETE FROM reposts WHERE reposter_user_id LIKE 'part83-%'",
      "DELETE FROM hidden_items WHERE user_id LIKE 'part83-%'",
      "DELETE FROM pulse_posts WHERE author_user_id LIKE 'part83-%'",
      "DELETE FROM vibes WHERE author_user_id LIKE 'part83-%'",
      "DELETE FROM spark_highlights WHERE user_id LIKE 'part83-%'",
      "DELETE FROM sparks WHERE author_user_id LIKE 'part83-%'",
      "DELETE FROM follows WHERE follower_id LIKE 'part83-%'",
      "DELETE FROM notifications WHERE recipient_user_id LIKE 'part83-%'",
    ]) await pool.query(q).catch(() => {});
  });

  it("returns the real repost count and repostedByMe on posts and Vibes, and undoes a reshare by content id", async () => {
    expect((await http("POST", "/reposts", fan, { originalContentType: "pulse_post", originalContentId: postId })).status).toBe(201);
    expect((await http("POST", "/reposts", fan, { originalContentType: "vibe", originalContentId: vibeId })).status).toBe(201);
    const asFan = await http("GET", `/posts?authorIds=${author}`, fan);
    const p = (asFan.j.posts as any[]).find((x) => x.id === postId);
    expect(p.repostCount).toBe(1);
    expect(p.repostedByMe).toBe(true);
    const asOther = await http("GET", `/posts?authorIds=${author}`, other);
    expect((asOther.j.posts as any[]).find((x) => x.id === postId).repostedByMe).toBe(false);
    const vib = await http("GET", `/vibes/${vibeId}`, fan);
    expect(vib.j.vibe.repostCount).toBe(1);
    expect(vib.j.vibe.repostedByMe).toBe(true);
    const undo = await http("DELETE", `/reposts/of/vibe/${vibeId}`, fan);
    expect(undo.j.removed).toBe(1);
    expect((await http("GET", `/vibes/${vibeId}`, fan)).j.vibe.repostCount).toBe(0);
    expect((await http("DELETE", `/reposts/of/nope/${vibeId}`, fan)).status).toBe(400);
  });

  it("keeps Hide per account and drops the hidden post's reposts from the feed", async () => {
    // other follows nobody; fan follows `other`. other reposts the post so fan sees it in the repost feed.
    expect((await http("POST", "/reposts", other, { originalContentType: "pulse_post", originalContentId: postId })).status).toBe(201);
    const before = await http("GET", "/reposts/feed", fan);
    expect((before.j.items as any[]).some((x) => x.repost.originalContentId === postId)).toBe(true);
    expect((await http("POST", "/hidden-items", fan, { contentType: "pulse_post", contentId: postId })).status).toBe(200);
    expect((await http("GET", "/hidden-items?type=pulse_post", fan)).j.ids).toContain(postId);
    const after = await http("GET", "/reposts/feed", fan);
    expect((after.j.items as any[]).some((x) => x.repost.originalContentId === postId)).toBe(false);
    expect(((await http("GET", `/posts?authorIds=${author}`, fan)).j.posts as any[]).some((x) => x.id === postId)).toBe(false);
    // Someone else still sees it, and trending/for-you queries still run.
    expect(((await http("GET", `/posts?authorIds=${author}`, other)).j.posts as any[]).some((x) => x.id === postId)).toBe(true);
    expect((await http("GET", "/posts?sort=trending", fan)).status).toBe(200);
    expect((await http("GET", "/vibes?sort=trending", fan)).status).toBe(200);
    // Vibes too, and undo.
    expect((await http("POST", "/hidden-items", fan, { contentType: "vibe", contentId: vibeId })).status).toBe(200);
    expect(((await http("GET", `/vibes?authorIds=${author}`, fan)).j.vibes as any[]).some((x) => x.id === vibeId)).toBe(false);
    expect((await http("DELETE", `/hidden-items/vibe/${vibeId}`, fan)).j.removed).toBe(true);
    expect(((await http("GET", `/vibes?authorIds=${author}`, fan)).j.vibes as any[]).some((x) => x.id === vibeId)).toBe(true);
    expect((await http("POST", "/hidden-items", fan, { contentType: "spark", contentId: postId })).status).toBe(400);
  });

  it("rejects Vibe media that isn't https and colours that aren't hex", async () => {
    expect((await http("POST", "/vibes", author, { vibeType: "image", imageUrl: "http://example.com/a.jpg" })).status).toBe(400);
    expect((await http("POST", "/vibes", author, { vibeType: "image", imageUrl: "javascript:alert(1)" })).status).toBe(400);
    expect((await http("POST", "/vibes", author, { vibeType: "text", caption: "x", bgColor: "red; background:url(x)" })).status).toBe(400);
  });

  it("caps Highlights, checks the cover, and removes the link when the Spark is deleted", async () => {
    const mk = async () => (await http("POST", "/sparks", author, { type: "text", textContent: "p83 spark" })).j.spark.id as string;
    const s1 = await mk();
    expect((await http("POST", `/sparks/${s1}/highlight`, author, { title: "Trips", cover: "http://evil.example/x.png" })).status).toBe(400);
    expect((await http("POST", `/sparks/${s1}/highlight`, author, { title: "Trips", cover: "linear-gradient(135deg, #B026FF, #00F0FF)" })).status).toBe(200);
    expect((await http("POST", `/sparks/${s1}/highlight`, author, { title: "Trips", cover: "https://cdn.example.com/a.jpg" })).status).toBe(200);
    // 20 collections cap: fill to 20 distinct collection ids with direct rows.
    const dbSpark = async () => (await pool.query<{ id: string }>(`INSERT INTO sparks (author_user_id, type, text_content, expires_at) VALUES ($1, 'text', 'p83', now() + interval '1 day') RETURNING id`, [author])).rows[0].id;
    for (let i = 0; i < 19; i++) {
      const sid = await dbSpark();
      await pool.query(`INSERT INTO spark_highlights (user_id, spark_id, collection_id, collection_title) VALUES ($1, $2, $3, 't')`, [author, sid, `c${i}-${stamp}`]);
    }
    const sNew = await dbSpark();
    const capped = await http("POST", `/sparks/${sNew}/highlight`, author, { collectionId: `brand-new-${stamp}`, title: "One more" });
    expect(capped.status).toBe(400);
    expect(capped.j.error).toBe("too_many_collections");
    // Deleting the Spark removes its Highlight row.
    expect((await http("DELETE", `/sparks/${s1}`, author)).status).toBeLessThan(300);
    const left = await pool.query(`SELECT 1 FROM spark_highlights WHERE spark_id = $1`, [s1]);
    expect(left.rowCount).toBe(0);
  });
});
