// -----------------------------------------------------------------------------
// PART 29 — Vibes fixes: real music, reshares reaching followers, real
// Trending / Orbit lists, @mentions in Vibes and Sparks.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 29 — Vibes fixes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [ann, bob, cat] = ["ann", "bob", "cat"].map((n) => `part29-${n}-${stamp}`);
  const uname = (u: string) => `${u.split("-")[1]}9_${stamp}`;
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const vibe = async (u: string, caption: string, extra: Record<string, unknown> = {}) =>
    (await http("POST", "/vibes", u, { vibeType: "text", caption, ...extra })).j.vibe;
  const notes = async (u: string) => (await pool.query(`SELECT type, content_type, content_id FROM notifications WHERE recipient_user_id = $1`, [u])).rows;

  beforeAll(async () => {
    server = await getTestServer();
    await http("PATCH", "/users/me", ann, { username: uname(ann), location: "Hyderabad, Telangana" });
    await http("PATCH", "/users/me", bob, { username: uname(bob), location: "hyderabad" });
    await http("PATCH", "/users/me", cat, { username: uname(cat), location: "Mumbai" });
    await http("POST", `/follows/${ann}`, bob); // bob follows ann
  });
  afterAll(async () => {
    await pool.query("DELETE FROM reposts WHERE reposter_user_id LIKE 'part29-%'");
    await pool.query("DELETE FROM vibes WHERE author_user_id LIKE 'part29-%'");
    await pool.query("DELETE FROM sparks WHERE author_user_id LIKE 'part29-%'");
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'part29-%'");
    await pool.query("DELETE FROM follows WHERE follower_id LIKE 'part29-%'");
  });

  it("stores and returns a Vibe's real music track", async () => {
    const music = { url: "https://cdn.example/song.mp3", title: "Acoustic Breeze", startMs: 3000, durationS: 15 };
    const v = await vibe(ann, `music ${stamp}`, { music });
    expect(v.music).toEqual(music);
    expect((await http("GET", `/vibes/${v.id}`, bob)).j.vibe.music).toEqual(music);
    expect((await http("POST", "/vibes", ann, { vibeType: "text", caption: "x", music: { url: "http://insecure", title: "t" } })).status).toBe(400);
  });

  it("a Vibe reshare reaches the reposter's followers (and nobody else)", async () => {
    const v = await vibe(cat, `cat vibe ${stamp}`);
    expect((await http("POST", "/reposts", ann, { originalContentType: "vibe", originalContentId: v.id })).status).toBe(201);
    const bobItems = (await http("GET", "/reposts/feed?type=vibe", bob)).j.items as any[];
    expect(bobItems.find((i) => i.vibe?.id === v.id)?.repost.reposterUserId).toBe(ann);
    expect(((await http("GET", "/reposts/feed?type=vibe", cat)).j.items as any[]).some((i) => i.repost.reposterUserId === ann)).toBe(false);
    expect(((await http("GET", "/reposts/feed", bob)).j.items as any[]).some((i) => i.vibe)).toBe(false);
  });

  it("Trending ranks only Vibes with real engagement", async () => {
    const hot = await vibe(cat, `hot ${stamp}`);
    const quiet = await vibe(cat, `quiet ${stamp}`);
    await http("PUT", `/reactions/vibe/${hot.id}`, ann, { reactionType: "blaze" });
    await http("POST", `/comments/vibe/${hot.id}`, bob, { text: "nice" });
    const ids = ((await http("GET", "/vibes?sort=trending&limit=50", ann)).j.vibes as any[]).map((x) => x.id);
    expect(ids).toContain(hot.id);
    expect(ids).not.toContain(quiet.id);
  });

  it("Orbit (near=city) shows only creators in your city", async () => {
    const a = await vibe(ann, `hyd1 ${stamp}`);
    const b = await vibe(bob, `hyd2 ${stamp}`);
    const c = await vibe(cat, `mum ${stamp}`);
    const ids = ((await http("GET", "/vibes?near=city&limit=50", bob)).j.vibes as any[]).map((x) => x.id);
    expect(ids).toEqual(expect.arrayContaining([a.id, b.id]));
    expect(ids).not.toContain(c.id);
    expect((await http("GET", "/vibes?near=city", `part29-dan-${stamp}`)).j.vibes).toEqual([]);
  });

  it("@mentions in Vibes and Sparks notify the person (not yourself)", async () => {
    const v = await vibe(ann, `hey @${uname(bob)} and @${uname(ann)}`);
    const s = (await http("POST", "/sparks", ann, { type: "text", textContent: `spark for @${uname(cat)}` })).j.spark;
    await new Promise((r) => setTimeout(r, 300));
    expect((await notes(bob)).filter((n) => n.content_id === v.id)).toEqual([{ type: "mention", content_type: "vibe", content_id: v.id }]);
    expect((await notes(ann)).filter((n) => n.content_id === v.id)).toHaveLength(0);
    expect(s?.id).toBeTruthy();
    expect((await notes(cat)).filter((n) => n.content_id === s.id && n.type === "mention")).toHaveLength(1);
  });
});
