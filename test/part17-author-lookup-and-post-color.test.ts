// -----------------------------------------------------------------------------
// PART 17 — POST /users/lookup (real author names in feeds) and coloured
// text Pulses (pulse_posts.bg_color), live against the real server.
// -----------------------------------------------------------------------------

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 17 — author lookup + coloured text posts", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const alice = `part17-alice-${stamp}`;
  const bob = `part17-bob-${stamp}`;
  const ghost = `part17-ghost-${stamp}`;

  beforeAll(async () => {
    server = await getTestServer();
  });

  afterAll(async () => {
    await pool.query("DELETE FROM pulse_posts WHERE author_user_id LIKE 'part17-%'");
    await pool.query("DELETE FROM blocks WHERE blocker_id LIKE 'part17-%' OR blocked_id LIKE 'part17-%'").catch(() => {});
    await pool.query("DELETE FROM users WHERE user_id LIKE 'part17-%'");
  });

  const auth = (u: string) => ({ Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" });
  const send = (method: string, path: string, u: string | null, body?: unknown) =>
    fetch(`${server.baseUrl}${path}`, { method, headers: u ? auth(u) : { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

  it("returns display info for ids with a profile and skips unknown ids", async () => {
    expect((await send("PATCH", "/users/me", alice, { username: `al${stamp}`.slice(0, 30), displayName: "Alice A" })).status).toBe(200);
    const res = await send("POST", "/users/lookup", bob, { userIds: [alice, ghost] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.users).toHaveLength(1);
    expect(body.users[0]).toMatchObject({ userId: alice, displayName: "Alice A", username: `al${stamp}`.slice(0, 30) });
  });

  it("rejects bad input and unauthenticated calls", async () => {
    expect((await send("POST", "/users/lookup", bob, { userIds: [] })).status).toBe(400);
    expect((await send("POST", "/users/lookup", null, { userIds: [alice] })).status).toBe(401);
  });

  it("stores and returns a text post's background colour", async () => {
    const res = await send("POST", "/posts", alice, { caption: "coloured", bgColor: "#3B82F6" });
    expect(res.status).toBe(201);
    const { post } = await res.json();
    expect(post.bgColor).toBe("#3B82F6");
    const got = await (await send("GET", `/posts/${post.id}`, bob)).json();
    expect(got.post.bgColor).toBe("#3B82F6");
  });

  it("rejects an invalid colour and ignores colour on media posts", async () => {
    expect((await send("POST", "/posts", alice, { caption: "x", bgColor: "blue" })).status).toBe(400);
    const res = await send("POST", "/posts", alice, { caption: "pic", mediaUrl: "https://example.com/a.png", mediaKind: "image", bgColor: "#3B82F6" });
    expect(res.status).toBe(201);
    expect((await res.json()).post.bgColor).toBeNull();
  });

  it("lets only the author edit a post's text, and the edit is what everyone sees", async () => {
    const created = await (await send("POST", "/posts", alice, { caption: "first draft", bgColor: "#34D399" })).json();
    const id = created.post.id;

    expect((await send("PATCH", `/posts/${id}`, bob, { caption: "hijack" })).status).toBe(403);
    expect((await send("PATCH", `/posts/${id}`, alice, { caption: "   " })).status).toBe(400);
    expect((await send("PATCH", `/posts/00000000-0000-4000-8000-000000000000`, alice, { caption: "x" })).status).toBe(404);

    const res = await send("PATCH", `/posts/${id}`, alice, { caption: "final text" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.post).toMatchObject({ id, caption: "final text", bgColor: "#34D399" });

    const seenByBob = await (await send("GET", `/posts/${id}`, bob)).json();
    expect(seenByBob.post.caption).toBe("final text");

    expect((await send("DELETE", `/posts/${id}`, alice)).status).toBe(200);
    expect((await send("GET", `/posts/${id}`, bob)).status).toBe(404);
  });

  it("filters the feed by mood (the Pulse mood tabs), and returns everything without one", async () => {
    const inspire = (await (await send("POST", "/posts", alice, { caption: "mood inspire", mood: "inspire" })).json()).post.id;
    const funny = (await (await send("POST", "/posts", alice, { caption: "mood funny", mood: "funny" })).json()).post.id;

    const ids = async (qs: string) => ((await (await send("GET", `/posts?authorIds=${alice}&limit=50${qs}`, bob)).json()).posts as any[]).map((p) => p.id);

    const onlyInspire = await ids("&mood=inspire");
    expect(onlyInspire).toContain(inspire);
    expect(onlyInspire).not.toContain(funny);

    expect(await ids("&mood=Inspire")).toContain(inspire); // case-insensitive
    const all = await ids("");
    expect(all).toEqual(expect.arrayContaining([inspire, funny]));
    expect(await ids("&mood=unhinged")).toEqual([]);
  });

  it("stores a Pulse's music link (and mute-original for videos) so it can be played back", async () => {
    const music = { url: "https://cdn.example.com/song.mp3", title: "Song 1", startMs: 15000, durationS: 30 };
    const text = (await (await send("POST", "/posts", alice, { caption: "with music", music })).json()).post;
    expect(text.music).toEqual(music);
    expect(text.muteOriginal).toBe(false);
    expect(text.audioContext).toBe("Song 1");

    const video = (await (await send("POST", "/posts", alice, { caption: "v", mediaUrl: "https://example.com/v.mp4", mediaKind: "video", music, muteOriginal: true })).json()).post;
    const got = (await (await send("GET", `/posts/${video.id}`, bob)).json()).post;
    expect(got.music).toEqual(music);
    expect(got.muteOriginal).toBe(true);

    // mute-original only applies to videos
    const img = (await (await send("POST", "/posts", alice, { caption: "i", mediaUrl: "https://example.com/i.png", mediaKind: "image", muteOriginal: true })).json()).post;
    expect(img.muteOriginal).toBe(false);

    expect((await send("POST", "/posts", alice, { caption: "x", music: { url: "http://insecure/a.mp3", title: "a" } })).status).toBe(400);
    expect((await send("POST", "/posts", alice, { caption: "x", music: { url: "javascript:alert(1)", title: "a" } })).status).toBe(400);
  });

  it("GET /users/me includes real follower and following counts", async () => {
    const before = (await (await send("GET", "/users/me", alice)).json()).profile;
    expect(typeof before.followerCount).toBe("number");
    expect((await send("POST", `/follows/${alice}`, bob)).status).toBeLessThan(300);
    const after = (await (await send("GET", "/users/me", alice)).json()).profile;
    expect(after.followerCount).toBe(before.followerCount + 1);
    const bobMe = (await (await send("GET", "/users/me", bob)).json()).profile;
    expect(bobMe.followingCount).toBeGreaterThanOrEqual(1);
    await send("DELETE", `/follows/${alice}`, bob);
  });

  it("lists who reacted to a post (real people, not samples)", async () => {
    const id = (await (await send("POST", "/posts", alice, { caption: "react to me" })).json()).post.id;
    expect((await send("PUT", `/reactions/pulse_post/${id}`, bob, { reactionType: "blaze" })).status).toBe(200);
    const res = await send("GET", `/reactions/pulse_post/${id}/users`, alice);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.reactors).toHaveLength(1);
    expect(body.reactors[0]).toMatchObject({ userId: bob, reactionType: "blaze" });
    expect((await (await send("GET", `/reactions/pulse_post/${id}/users?type=vibe`, alice)).json()).reactors).toHaveLength(0);
    expect((await send("GET", `/reactions/pulse_post/00000000-0000-4000-8000-000000000000/users`, alice)).status).toBe(404);
  });

  it("reaction set v3: one emoji each, Clap and Nope work, older names are rejected", async () => {
    const id = (await (await send("POST", "/posts", alice, { caption: "new reactions" })).json()).post.id;
    let body = await (await send("PUT", `/reactions/pulse_post/${id}`, bob, { reactionType: "nope" })).json();
    expect(body.myReaction).toBe("nope");
    expect(body.reactionCounts.nope).toBe(1);
    // switching replaces it (still one reaction per person)
    body = await (await send("PUT", `/reactions/pulse_post/${id}`, bob, { reactionType: "clap" })).json();
    expect(body.reactionCounts.nope).toBe(0);
    expect(body.reactionCounts.clap).toBe(1);
    for (const old of ["respect", "feels_worried", "mad_devil", "vibe", "slay", "wave"]) {
      expect((await send("PUT", `/reactions/pulse_post/${id}`, bob, { reactionType: old })).status).toBe(400);
    }
  });

  it("moods v2: one set, old names translated, choosing a mood is optional", async () => {
    const dana = `part17-dana-${stamp}`; // own account: this file posts a lot (write rate limit)
    const make = async (mood?: string) => (await (await send("POST", "/posts", dana, { caption: `m ${mood}`, ...(mood ? { mood } : {}) })).json()).post;
    expect((await make("deep")).mood).toBe("deep");
    expect((await make("Hype")).mood).toBe("hype");
    expect((await make("unhinged")).mood).toBe("wild");
    expect((await make("trending")).mood).toBeNull(); // Trending is a sort now
    expect((await make("😊")).mood).toBe("chill");
    expect((await make("🔥 Trending")).mood).toBeNull(); // old Spark default label
    expect((await make()).mood).toBeNull();
    const ids = async (qs: string) => ((await (await send("GET", `/posts?authorIds=${dana}&limit=100${qs}`, bob)).json()).posts as any[]).map((p) => p.mood);
    expect(new Set(await ids("&mood=unhinged"))).toEqual(new Set(["wild"]));
  });

  it("trending ranks real recent engagement (comments weigh double) and skips posts nobody engaged with", async () => {
    const carol = `part17-carol-${stamp}`; // own account: this file posts a lot (write rate limit)
    const quiet = (await (await send("POST", "/posts", carol, { caption: "quiet" })).json()).post.id;
    const liked = (await (await send("POST", "/posts", carol, { caption: "liked" })).json()).post.id;
    const discussed = (await (await send("POST", "/posts", carol, { caption: "discussed" })).json()).post.id;
    await send("PUT", `/reactions/pulse_post/${liked}`, bob, { reactionType: "blaze" });
    await send("PUT", `/reactions/pulse_post/${discussed}`, bob, { reactionType: "pulse" });
    await send("POST", `/comments/pulse_post/${discussed}`, bob, { text: "nice" });
    const res = await send("GET", `/posts?authorIds=${carol}&limit=50&sort=trending`, bob);
    expect(res.status).toBe(200);
    const order = ((await res.json()).posts as any[]).map((p) => p.id);
    expect(order.indexOf(discussed)).toBeGreaterThanOrEqual(0);
    expect(order.indexOf(discussed)).toBeLessThan(order.indexOf(liked));
    expect(order).not.toContain(quiet);
  });

  it("Mood Weather reports the last 24 hours per mood", async () => {
    await send("POST", "/posts", alice, { caption: "weather", mood: "hype" });
    const res = await send("GET", "/posts/moods", bob);
    expect(res.status).toBe(200);
    const w = await res.json();
    expect(Object.keys(w.last24h).sort()).toEqual(["chill", "deep", "funny", "hype", "inspire", "wild"]);
    expect(w.last24h.hype).toBeGreaterThanOrEqual(1);
    expect(w.total24h).toBeGreaterThanOrEqual(w.last24h.hype);
    expect(typeof w.latestAt.hype).toBe("string");
  });

  it("articles keep their title, type, cover and long body", async () => {
    const erin = `part17-erin-${stamp}`; // own account (write rate limit)
    const body = "# Chapter one\n\nEvery **evening** the lantern was lit.\n\n- one\n- two\n" + "x".repeat(5000);
    const res = await send("POST", "/posts", erin, { kind: "article", title: "The Lantern Keeper", caption: body, cover: { theme: "sunset" } });
    expect(res.status).toBe(201);
    const post = (await res.json()).post;
    expect(post).toMatchObject({ kind: "article", title: "The Lantern Keeper", cover: { theme: "sunset" } });
    expect(post.caption.length).toBeGreaterThan(5000);
    const seen = (await (await send("GET", `/posts/${post.id}`, bob)).json()).post;
    expect(seen).toMatchObject({ kind: "article", title: "The Lantern Keeper" });

    expect((await send("POST", "/posts", erin, { kind: "article", caption: "no title" })).status).toBe(400);
    expect((await send("POST", "/posts", erin, { caption: "y".repeat(4001) })).status).toBe(400); // normal posts stay short
    expect((await send("POST", "/posts", erin, { kind: "article", title: "t", caption: "z", cover: { theme: "pink" } })).status).toBe(400);
    const normal = (await (await send("POST", "/posts", erin, { caption: "hi" })).json()).post;
    expect(normal).toMatchObject({ kind: "post", title: null, cover: null });

    const edited = await send("PATCH", `/posts/${post.id}`, erin, { caption: "new body", title: "Renamed", cover: { theme: "ocean" } });
    expect(edited.status).toBe(200);
    expect((await edited.json()).post).toMatchObject({ caption: "new body", title: "Renamed", cover: { theme: "ocean" } });
    expect((await send("PATCH", `/posts/${normal.id}`, erin, { caption: "w".repeat(4001) })).status).toBe(400);
  });
});

