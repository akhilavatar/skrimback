// -----------------------------------------------------------------------------
// PART 95 — Improvement round 6 (Pulse + Spark): drafts on the server, photo
// descriptions, link cards, the "edited" mark, own-post numbers, save
// folders, Pulse search and trending tags, Question and Poll stickers, and
// the link preview's guard against local addresses.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { isAllowedPreviewUrl, isBlockedAddress, parseLinkPreview, fetchLinkPreview } from "../src/pulseExtrasRegistry.js";

describe("Part 95 — round 6 Pulse and Spark extras", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = (n: string) => `part95-${n}-${stamp}`;
  const http = async (method: string, path: string, user: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: user })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    for (const n of ["ana", "ben", "cal"]) {
      await pool.query(`INSERT INTO users (user_id, display_name, username) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO NOTHING`, [u(n), `${n} ${stamp}`, `p95${n}${stamp}`]);
    }
  });
  afterAll(async () => {
    await pool.query("DELETE FROM pulse_drafts WHERE user_id LIKE 'part95-%'");
    await pool.query("DELETE FROM saved_items WHERE user_id LIKE 'part95-%'");
    await pool.query("DELETE FROM spark_sticker_responses WHERE user_id LIKE 'part95-%'");
    await pool.query("DELETE FROM sparks WHERE author_user_id LIKE 'part95-%'");
    await pool.query("DELETE FROM pulse_posts WHERE author_user_id LIKE 'part95-%'");
    await pool.query("DELETE FROM users WHERE user_id LIKE 'part95-%'");
  });

  it("keeps drafts on the server for the owner only", async () => {
    const made = await http("POST", "/pulse-drafts", u("ana"), { text: "half a thought", extras: { mood: "happy" } });
    expect(made.status).toBe(201);
    const id = made.j.draft.id;
    expect((await http("PUT", `/pulse-drafts/${id}`, u("ana"), { text: "a whole thought" })).status).toBe(200);
    expect((await http("PUT", `/pulse-drafts/${id}`, u("ben"), { text: "not mine" })).status).toBe(404);
    const list = await http("GET", "/pulse-drafts", u("ana"));
    expect(list.j.drafts[0]).toMatchObject({ id, text: "a whole thought" });
    expect((await http("GET", "/pulse-drafts", u("ben"))).j.drafts).toHaveLength(0);
    expect((await http("POST", "/pulse-drafts", u("ana"), { text: "  " })).status).toBe(400);
    await http("DELETE", `/pulse-drafts/${id}`, u("ana"));
    expect((await http("GET", "/pulse-drafts", u("ana"))).j.drafts).toHaveLength(0);
  });

  it("stores a photo description and link card, and marks edits", async () => {
    const made = await http("POST", "/posts", u("ana"), {
      caption: `sunset #p95tag${stamp}`,
      mediaUrl: "https://cdn.example.com/p.jpg",
      mediaKind: "image",
      mediaAlt: "Orange sky over the sea",
      linkPreview: { url: "https://example.com/a", title: "A page" },
    });
    expect(made.status).toBe(201);
    const post = made.j.post ?? made.j.data?.post ?? made.j;
    expect(post).toMatchObject({ mediaAlt: "Orange sky over the sea", linkPreview: { url: "https://example.com/a", title: "A page" }, editedAt: null });
    expect((await http("POST", "/posts", u("ana"), { caption: "x", linkPreview: { url: "http://example.com", title: "t" } })).status).toBe(400);

    const same = await http("PATCH", `/posts/${post.id}`, u("ana"), { caption: `sunset #p95tag${stamp}` });
    expect((same.j.post ?? same.j.data?.post ?? same.j).editedAt).toBeNull();
    const edited = await http("PATCH", `/posts/${post.id}`, u("ana"), { caption: `sunset again #p95tag${stamp}` });
    expect((edited.j.post ?? edited.j.data?.post ?? edited.j).editedAt).toBeTruthy();
  });

  it("shows own-post numbers to the author only", async () => {
    const made = await http("POST", "/posts", u("ben"), { caption: "numbers please" });
    const post = made.j.post ?? made.j.data?.post ?? made.j;
    await http("POST", "/skrimchat-saved-items/save", u("cal"), { postId: post.id });
    const mine = await http("GET", `/posts/${post.id}/insights`, u("ben"));
    expect(mine.status).toBe(200);
    expect(mine.j.insights).toMatchObject({ saves: 1, shares: 0 });
    expect((await http("GET", `/posts/${post.id}/insights`, u("cal"))).status).toBe(403);
  });

  it("puts saved posts in folders", async () => {
    const made = await http("POST", "/posts", u("ben"), { caption: "recipe" });
    const post = made.j.post ?? made.j.data?.post ?? made.j;
    expect((await http("POST", "/skrimchat-saved-items/save", u("ana"), { postId: post.id, collection: "Food" })).status).toBe(200);
    let list = await http("GET", "/skrimchat-saved-items", u("ana"));
    expect(list.j.collections[post.id]).toBe("Food");
    expect((await http("POST", "/skrimchat-saved-items/move", u("ana"), { postId: post.id, collection: "Later" })).status).toBe(200);
    list = await http("GET", "/skrimchat-saved-items", u("ana"));
    expect(list.j.collections[post.id]).toBe("Later");
    await http("POST", "/skrimchat-saved-items/save", u("ana"), { postId: post.id, collection: "" });
    list = await http("GET", "/skrimchat-saved-items", u("ana"));
    expect(list.j.collections[post.id]).toBeUndefined();
    expect((await http("POST", "/skrimchat-saved-items/move", u("cal"), { postId: post.id, collection: "X" })).status).toBe(404);
  });

  it("searches Pulse posts, people and tags, and lists trending tags", async () => {
    const r = await http("GET", `/pulse/search?q=${encodeURIComponent(`#p95tag${stamp}`)}`, u("cal"));
    expect(r.status).toBe(200);
    expect(r.j.posts.length).toBeGreaterThanOrEqual(1);
    expect(r.j.tags[0]).toMatchObject({ tag: `p95tag${stamp}` });
    const people = await http("GET", `/pulse/search?q=p95ana${stamp}&type=people`, u("cal"));
    expect(people.j.people.map((p: any) => p.userId ?? p.user_id)).toContain(u("ana"));
    const trending = await http("GET", "/pulse/trending-tags", u("cal"));
    expect(trending.j.tags.some((t: any) => t.tag === `p95tag${stamp}`)).toBe(true);
    expect((await http("GET", "/pulse/search?q=", u("cal"))).status).toBe(400);
  });

  it("answers Question and Poll stickers", async () => {
    const made = await http("POST", "/sparks", u("ana"), {
      type: "text",
      textContent: "Pick one",
      decorations: { question: { prompt: "Best snack?" }, poll: { question: "Tea or coffee?", options: ["Tea", "Coffee"] } },
    });
    expect(made.status).toBe(201);
    const spark = made.j.spark ?? made.j.data?.spark ?? made.j;
    const vote = await http("POST", `/sparks/${spark.id}/sticker-response`, u("ben"), { kind: "poll", optionIndex: 1 });
    expect(vote.status).toBe(200);
    expect(vote.j).toMatchObject({ pollCounts: [0, 1], myPollChoice: 1 });
    expect((await http("POST", `/sparks/${spark.id}/sticker-response`, u("ben"), { kind: "poll", optionIndex: 3 })).status).toBe(400);
    await http("POST", `/sparks/${spark.id}/sticker-response`, u("ben"), { kind: "question", answer: "Samosa" });
    expect((await http("POST", `/sparks/${spark.id}/sticker-response`, u("ana"), { kind: "poll", optionIndex: 0 })).status).toBe(400);
    const owner = await http("GET", `/sparks/${spark.id}/sticker-responses`, u("ana"));
    expect(owner.j.answers.map((a: any) => a.answer)).toEqual(["Samosa"]);
    const other = await http("GET", `/sparks/${spark.id}/sticker-responses`, u("cal"));
    expect(other.j.answers).toBeUndefined();
    expect(other.j.pollCounts).toEqual([0, 1]);
    expect((await http("POST", "/sparks", u("ana"), { type: "text", textContent: "x", decorations: { poll: { question: "q", options: ["one"] } } })).status).toBe(400);
  });

  it("never previews local or private addresses", async () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) {
      expect(isBlockedAddress(ip)).toBe(true);
    }
    expect(isBlockedAddress("93.184.216.34")).toBe(false);
    for (const bad of ["http://example.com", "https://localhost/", "https://127.0.0.1/", "https://[::1]/", "https://user:pw@example.com/", "https://example.com:8443/", "https://printer.local/"]) {
      expect(isAllowedPreviewUrl(bad)).toBeNull();
    }
    expect(isAllowedPreviewUrl("https://example.com/a?b=1")).not.toBeNull();
    expect(await fetchLinkPreview("https://127.0.0.1/")).toBeNull();
    expect((await http("GET", `/link-preview?url=${encodeURIComponent("http://example.com")}`, u("ana"))).status).toBe(400);
  });

  it("reads a page's og tags into a card", () => {
    const html = `<html><head><title>Fallback</title><meta property="og:title" content="Big &amp; Bold">
      <meta name="description" content="Short &#39;desc&#39;"><meta property="og:image" content="/img.png"><meta property="og:site_name" content="Site"></head></html>`;
    expect(parseLinkPreview(html, "https://example.com/post")).toEqual({
      url: "https://example.com/post", title: "Big & Bold", description: "Short 'desc'", siteName: "Site", imageUrl: "https://example.com/img.png",
    });
    expect(parseLinkPreview("<html><head><title>Only title</title></head></html>", "https://x.com/")).toEqual({ url: "https://x.com/", title: "Only title" });
    expect(parseLinkPreview("<html></html>", "https://x.com/")).toBeNull();
    expect(parseLinkPreview(`<meta property="og:title" content="t"><meta property="og:image" content="http://insecure/img.png">`, "https://x.com/")?.imageUrl).toBeUndefined();
  });
});
