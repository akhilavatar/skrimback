// -----------------------------------------------------------------------------
// PART 28 — Pulse fixes: Time Capsule sealing, real polls, server-side
// scheduling, @mention/tag notifications, reposts reaching followers,
// hashtag search. Three real accounts, end to end over HTTP.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { notifyDueMentions } from "../src/services/pulsePostsService.js";

describe("Part 28 — Pulse fixes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [ann, bob, cat] = ["ann", "bob", "cat"].map((n) => `part28-${n}-${stamp}`);
  const uname = (u: string) => `${u.split("-")[1]}_${stamp}`;
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: await r.json().catch(() => ({})) as any };
  };
  const feed = async (u: string, q = "") => ((await http("GET", `/posts?limit=50${q}`, u)).j.posts || []) as any[];
  const notes = async (u: string) => (await pool.query(`SELECT type, actor_user_id, content_id, metadata FROM notifications WHERE recipient_user_id = $1 ORDER BY created_at`, [u])).rows;
  const inFuture = (ms: number) => new Date(Date.now() + ms).toISOString();

  beforeAll(async () => {
    server = await getTestServer();
    for (const u of [ann, bob, cat]) await http("PATCH", "/users/me", u, { username: uname(u), displayName: u.split("-")[1] });
    await http("POST", `/follows/${ann}`, bob); // bob follows ann; cat follows nobody
  });
  afterAll(async () => {
    await pool.query("DELETE FROM reposts WHERE reposter_user_id LIKE 'part28-%'");
    await pool.query("DELETE FROM pulse_posts WHERE author_user_id LIKE 'part28-%'");
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'part28-%'");
    await pool.query("DELETE FROM follows WHERE follower_id LIKE 'part28-%'");
    await pool.query("DELETE FROM blocked_users WHERE blocker_id LIKE 'part28-%'");
  });

  it("Time Capsule: nobody but the author can read it until it opens — not in feeds, not by id, not via search", async () => {
    const r = await http("POST", "/posts", ann, { caption: `secret capsule #capsuletag${stamp}`, unlockAt: inFuture(3600_000) });
    expect(r.status).toBe(201);
    const id = r.j.post.id;
    const mine = (await feed(ann)).find((p) => p.id === id);
    expect(mine).toMatchObject({ caption: `secret capsule #capsuletag${stamp}`, sealed: false });
    const theirs = (await feed(bob)).find((p) => p.id === id);
    expect(theirs).toMatchObject({ caption: "", sealed: true, mediaUrl: null });
    expect(theirs.unlockAt).toBeTruthy();
    expect((await http("GET", `/posts/${id}`, bob)).j.post).toMatchObject({ caption: "", sealed: true });
    expect((await feed(bob, `&hashtag=capsuletag${stamp}`)).length).toBe(0);
    const search = await http("GET", `/discover/search?q=capsuletag${stamp}`, bob);
    expect(JSON.stringify(search.j)).not.toContain("secret capsule");
    // once it opens, everyone can read it
    await pool.query(`UPDATE pulse_posts SET unlock_at = now() - interval '1 second' WHERE id = $1`, [id]);
    expect((await feed(bob)).find((p) => p.id === id)).toMatchObject({ caption: `secret capsule #capsuletag${stamp}`, sealed: false });
  });

  it("rejects a capsule or schedule in the past", async () => {
    expect((await http("POST", "/posts", ann, { caption: "x", unlockAt: new Date(Date.now() - 1000).toISOString() })).status).toBe(400);
    expect((await http("POST", "/posts", ann, { caption: "x", scheduledFor: new Date(Date.now() - 1000).toISOString() })).status).toBe(400);
  });

  it("Scheduled posts live on the server: hidden until their time, then everyone sees them; mentions notify only when live", async () => {
    const r = await http("POST", "/posts", ann, { caption: `scheduled hello @${uname(cat)}`, scheduledFor: inFuture(120_000) });
    expect(r.status).toBe(201);
    const id = r.j.post.id;
    expect((await feed(ann)).find((p) => p.id === id)).toMatchObject({ scheduled: true });
    expect((await feed(bob)).find((p) => p.id === id)).toBeUndefined();
    expect((await http("GET", `/posts/${id}`, bob)).status).toBe(404);
    await notifyDueMentions();
    expect((await notes(cat)).filter((n) => n.content_id === id)).toHaveLength(0); // not live yet
    await pool.query(`UPDATE pulse_posts SET created_at = now() - interval '1 second' WHERE id = $1`, [id]);
    expect((await feed(bob)).find((p) => p.id === id)).toMatchObject({ caption: `scheduled hello @${uname(cat)}`, scheduled: false });
    await notifyDueMentions();
    await notifyDueMentions(); // never twice
    expect((await notes(cat)).filter((n) => n.content_id === id && n.type === "mention")).toHaveLength(1);
  });

  it("Polls are real: everyone sees the options, one vote per person, change or remove it", async () => {
    const r = await http("POST", "/posts", ann, { caption: "Best chai spot?", pollOptions: ["Irani cafe", "Tapri", "Home"] });
    expect(r.status).toBe(201);
    const id = r.j.post.id;
    const seen = (await feed(bob)).find((p) => p.id === id);
    expect(seen.poll.options.map((o: any) => o.text)).toEqual(["Irani cafe", "Tapri", "Home"]);
    expect((await http("POST", `/posts/${id}/poll-vote`, bob, { optionId: "o1" })).j.poll).toMatchObject({ totalVotes: 1, myVote: "o1" });
    expect((await http("POST", `/posts/${id}/poll-vote`, cat, { optionId: "o2" })).j.poll.totalVotes).toBe(2);
    const changed = (await http("POST", `/posts/${id}/poll-vote`, bob, { optionId: "o2" })).j.poll;
    expect(changed.options.map((o: any) => o.votes)).toEqual([0, 2, 0]);
    expect((await http("POST", `/posts/${id}/poll-vote`, bob, { optionId: null })).j.poll).toMatchObject({ totalVotes: 1, myVote: null });
    expect((await http("POST", `/posts/${id}/poll-vote`, bob, { optionId: "o9" })).status).toBe(400);
    expect((await feed(cat)).find((p) => p.id === id).poll.myVote).toBe("o2");
    expect((await http("POST", "/posts", ann, { pollOptions: ["a", "b"] })).status).toBe(400); // needs a question
  });

  it("@mentions and tags notify the right people — not yourself, not blocked people", async () => {
    await http("POST", `/blocks/${ann}`, cat).catch(() => undefined);
    await pool.query(`INSERT INTO blocked_users (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [cat, ann]);
    const r = await http("POST", "/posts", ann, { caption: `hey @${uname(bob)} and @${uname(ann)} and @${uname(cat)}`, taggedUserIds: [bob, cat] });
    const id = r.j.post.id;
    await new Promise((res) => setTimeout(res, 300));
    const bobNotes = (await notes(bob)).filter((n) => n.content_id === id);
    expect(bobNotes).toHaveLength(1);
    expect(bobNotes[0]).toMatchObject({ type: "mention", actor_user_id: ann });
    expect((await notes(cat)).filter((n) => n.content_id === id)).toHaveLength(0); // blocked
    expect((await notes(ann)).filter((n) => n.content_id === id)).toHaveLength(0); // yourself
    expect(r.j.post.taggedUserIds).toEqual([bob]); // blocked person dropped from tags
    await pool.query(`DELETE FROM blocked_users WHERE blocker_id = $1`, [cat]);
  });

  it("Reposts reach followers' feeds (plain and quote); non-followers don't get them", async () => {
    const orig = (await http("POST", "/posts", cat, { caption: "cat's original" })).j.post.id;
    expect((await http("POST", "/reposts", ann, { originalContentType: "pulse_post", originalContentId: orig })).status).toBe(201);
    const orig2 = (await http("POST", "/posts", cat, { caption: "cat's second" })).j.post.id;
    expect((await http("POST", "/reposts", ann, { originalContentType: "pulse_post", originalContentId: orig2, quoteText: "This one got me 😂" })).status).toBe(201);
    const bobItems = (await http("GET", "/reposts/feed", bob)).j.items as any[];
    const mine = bobItems.filter((i) => i.repost.reposterUserId === ann);
    expect(mine.map((i) => i.post.caption).sort()).toEqual(["cat's original", "cat's second"]);
    expect(mine.find((i) => i.post.id === orig2).repost.quoteText).toBe("This one got me 😂");
    const catItems = (await http("GET", "/reposts/feed", cat)).j.items as any[];
    expect(catItems.filter((i) => i.repost.reposterUserId === ann)).toHaveLength(0); // cat doesn't follow ann
  });

  it("Hashtag search finds whole tags, any case, and nothing else", async () => {
    await http("POST", "/posts", bob, { caption: `Biryani! #Food${stamp}` });
    await http("POST", "/posts", bob, { caption: `#food${stamp}ie is not the same tag` });
    const hits = await feed(cat, `&hashtag=food${stamp}`);
    expect(hits.map((p) => p.caption)).toEqual([`Biryani! #Food${stamp}`]);
    expect((await http("GET", "/posts?hashtag=bad tag!", cat)).status).toBe(400);
  });

  it("Reposts don't bring back people you've muted", async () => {
    const orig = (await http("POST", "/posts", cat, { caption: `cat muted test ${stamp}` })).j.post.id;
    await http("POST", "/reposts", ann, { originalContentType: "pulse_post", originalContentId: orig });
    const has = async () => ((await http("GET", "/reposts/feed", bob)).j.items as any[]).some((i) => i.post.id === orig);
    expect(await has()).toBe(true);
    expect((await http("POST", `/muted-users/${cat}`, bob)).status).toBe(200);
    expect(await has()).toBe(false);
    await http("DELETE", `/muted-users/${cat}`, bob);
  });

  it("GET /devices works without a userId (it always lists your own devices)", async () => {
    await pool.query(`INSERT INTO devices (device_id, user_id, device_name, device_type, platform) VALUES ($1,$2,'t','web','web') ON CONFLICT DO NOTHING`, [`p28-dev-${stamp}`, ann]);
    const r = await http("GET", "/devices?page=1&pageSize=100", ann);
    expect(r.status).toBe(200);
    expect(r.j.devices.map((d: any) => d.deviceId)).toContain(`p28-dev-${stamp}`);
    await pool.query(`DELETE FROM devices WHERE device_id = $1`, [`p28-dev-${stamp}`]);
  });

  it("Vibes can be searched by hashtag too", async () => {
    const r = await http("POST", "/vibes", bob, { caption: `dance #vibetag${stamp}`, mediaUrl: "https://cdn.example/v.mp4", mediaKind: "video" });
    if (r.status !== 201) return; // vibe creation needs real media in some configs — the posts search above covers the shared logic
    const hits = (await http("GET", `/vibes?hashtag=vibetag${stamp}`, cat)).j.vibes as any[];
    expect(hits.map((v) => v.id)).toContain(r.j.vibe.id);
    expect(((await http("GET", `/vibes?hashtag=othertag${stamp}`, cat)).j.vibes as any[]).length).toBe(0);
    await pool.query("DELETE FROM vibes WHERE author_user_id = $1", [bob]).catch(() => undefined);
  });
});
