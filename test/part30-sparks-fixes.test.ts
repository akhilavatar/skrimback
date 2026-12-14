// -----------------------------------------------------------------------------
// PART 30 — Sparks fixes: real music + video length, photo/video captions
// reaching others (with @mentions), private Spark replies that notify the
// creator, replies respecting "who can see", re-share as a Spark.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 30 — Sparks fixes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [ann, bob, cat] = ["ann", "bob", "cat"].map((n) => `part30-${n}-${stamp}`);
  const uname = (u: string) => `${u.split("-")[1]}30_${stamp}`;
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const spark = async (u: string, body: Record<string, unknown>) => (await http("POST", "/sparks", u, body)).j.spark;
  const notes = async (u: string) =>
    (await pool.query(`SELECT type, content_type, content_id, metadata FROM notifications WHERE recipient_user_id = $1`, [u])).rows;

  beforeAll(async () => {
    server = await getTestServer();
    for (const u of [ann, bob, cat]) await http("PATCH", "/users/me", u, { username: uname(u) });
  });
  afterAll(async () => {
    await pool.query("DELETE FROM content_comments WHERE author_user_id LIKE 'part30-%'");
    await pool.query("DELETE FROM sparks WHERE author_user_id LIKE 'part30-%'");
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'part30-%'");
    await pool.query("DELETE FROM follows WHERE follower_id LIKE 'part30-%'");
  });

  it("stores a Spark's music and a video Spark's real length", async () => {
    const music = { url: "https://cdn.example/song.mp3", title: "Night Drive", startMs: 2000, durationS: 15 };
    const s = await spark(ann, { type: "video", mediaUrl: "https://cdn.example/v.mp4", music, mediaDurationS: 7.5 });
    expect(s.music).toEqual(music);
    expect(s.mediaDurationS).toBe(7.5);
    const seen = (await http("GET", `/sparks/${s.id}`, bob)).j.spark;
    expect(seen.music).toEqual(music);
    expect(seen.mediaDurationS).toBe(7.5);
    // A text Spark never carries a video length.
    expect((await spark(ann, { type: "text", textContent: "hi", mediaDurationS: 9 })).mediaDurationS).toBeNull();
    expect((await http("POST", "/sparks", ann, { type: "text", textContent: "x", music: { url: "http://insecure", title: "t" } })).status).toBe(400);
  });

  it("a photo Spark's caption reaches others and its @mentions notify", async () => {
    const s = await spark(ann, { type: "image", mediaUrl: "https://cdn.example/p.jpg", textContent: `sunset with @${uname(bob)}`, mood: "chill" });
    expect((await http("GET", `/sparks/${s.id}`, cat)).j.spark.textContent).toBe(`sunset with @${uname(bob)}`);
    await new Promise((r) => setTimeout(r, 300));
    expect((await notes(bob)).some((n) => n.type === "mention" && n.content_id === s.id)).toBe(true);
  });

  it("Spark replies are private: the creator sees all, others only their own; the creator is notified", async () => {
    const s = await spark(ann, { type: "text", textContent: `private replies ${stamp}` });
    expect((await http("POST", `/comments/spark/${s.id}`, bob, { text: "bob says hi" })).status).toBe(201);
    expect((await http("POST", `/comments/spark/${s.id}`, cat, { text: "cat says hi" })).status).toBe(201);
    const forAnn = (await http("GET", `/comments/spark/${s.id}`, ann)).j.comments.map((c: any) => c.text).sort();
    expect(forAnn).toEqual(["bob says hi", "cat says hi"]);
    expect((await http("GET", `/comments/spark/${s.id}`, bob)).j.comments.map((c: any) => c.text)).toEqual(["bob says hi"]);
    const n = (await notes(ann)).find((x) => x.type === "comment" && x.content_id === s.id);
    expect(n?.metadata?.isSparkReply).toBe(true);
  });

  it("you can't reply to a Spark you aren't allowed to see", async () => {
    const s = await spark(ann, { type: "text", textContent: "followers only", visibility: "followers" });
    expect((await http("POST", `/comments/spark/${s.id}`, cat, { text: "sneaky" })).status).toBe(404);
    await http("POST", `/follows/${ann}`, cat);
    expect((await http("POST", `/comments/spark/${s.id}`, cat, { text: "now allowed" })).status).toBe(201);
  });

  it("re-sharing someone's Spark as your own Spark is saved and the original author is notified", async () => {
    const orig = await spark(cat, { type: "text", textContent: "original" });
    const re = await spark(bob, { type: "text", textContent: "original", resharedFromContentType: "spark", resharedFromContentId: orig.id });
    expect(re.resharedFromContentId).toBe(orig.id);
    expect((await http("GET", `/sparks/${re.id}`, ann)).status).toBe(200);
    expect((await notes(cat)).some((n) => n.type === "spark_reshare" && n.content_id === orig.id)).toBe(true);
  });

  it("a Collab Spark notifies the invited partner, and only the partner can accept", async () => {
    const s = await spark(ann, { type: "text", textContent: "collab time", collabPartnerUserId: bob });
    expect(s.collabStatus).toBe("pending");
    await new Promise((r) => setTimeout(r, 300));
    expect((await notes(bob)).some((n) => n.type === "spark_collab_invite" && n.content_id === s.id)).toBe(true);
    expect((await http("POST", `/sparks/${s.id}/collab-respond`, cat, { accept: true })).status).toBe(403);
    expect((await http("POST", `/sparks/${s.id}/collab-respond`, bob, { accept: true })).j.spark.collabStatus).toBe("accepted");
    expect((await notes(ann)).some((n) => n.type === "spark_collab_accepted" && n.content_id === s.id)).toBe(true);
  });

  it("Highlights are named collections saved on the server, visible to others, renamable and deletable", async () => {
    const s1 = await spark(ann, { type: "text", textContent: "trip day 1" });
    const s2 = await spark(ann, { type: "text", textContent: "trip day 2" });
    const s3 = await spark(ann, { type: "text", textContent: "food" });
    expect((await http("POST", `/sparks/${s1.id}/highlight`, ann, { collectionId: "trip1", title: "Trip", emoji: "✈️", cover: "purple" })).j.isNew).toBe(true);
    // Adding to an existing collection keeps its name.
    expect((await http("POST", `/sparks/${s2.id}/highlight`, ann, { collectionId: "trip1" })).status).toBe(200);
    expect((await http("POST", `/sparks/${s3.id}/highlight`, ann, { collectionId: "food1", title: "Food", emoji: "🍜" })).status).toBe(200);
    // Someone else can't add your Spark to a highlight.
    expect((await http("POST", `/sparks/${s3.id}/highlight`, bob, { collectionId: "x" })).status).toBe(403);
    expect((await http("POST", `/sparks/${s3.id}/highlight`, ann, { cover: "data:image/png;base64,AAA" })).status).toBe(400);

    const seen = (await http("GET", `/users/${ann}/highlights`, bob)).j.highlights as any[];
    const trip = seen.filter((h) => h.highlight.collectionId === "trip1");
    expect(trip.map((h) => h.id)).toEqual([s1.id, s2.id]);
    expect(trip.every((h) => h.highlight.title === "Trip" && h.highlight.emoji === "✈️")).toBe(true);

    expect((await http("PATCH", "/highlight-collections/trip1", ann, { title: "Goa Trip" })).status).toBe(200);
    expect((await http("PATCH", "/highlight-collections/trip1", bob, { title: "hack" })).status).toBe(404);
    expect(((await http("GET", `/users/${ann}/highlights`, cat)).j.highlights as any[]).filter((h) => h.highlight.title === "Goa Trip")).toHaveLength(2);

    expect((await http("DELETE", "/highlight-collections/food1", ann)).status).toBe(200);
    expect(((await http("GET", `/users/${ann}/highlights`, ann)).j.highlights as any[]).some((h) => h.id === s3.id)).toBe(false);
    await pool.query("DELETE FROM spark_highlights WHERE user_id LIKE 'part30-%'");
  });
});
