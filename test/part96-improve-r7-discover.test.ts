// -----------------------------------------------------------------------------
// PART 96 — Improvement round 7 (Vibes + Discover): trending hashtags counted
// on the server (last 24 hours, public accounts only, cached 5 minutes) and
// the Top Creators chips (near me, my language, new this week).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { countHashtags, resetTrendingHashtagsCache } from "../src/services/discoverService.js";

describe("Part 96 — round 7 Discover extras", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = (n: string) => `part96-${n}-${stamp}`;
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
    const rows: Array<[string, string, boolean, string]> = [
      ["me", "Warangal, Telangana", false, "now()"],
      ["near", "warangal", false, "now() - interval '30 days'"],
      ["far", "Pune", false, "now() - interval '30 days'"],
      ["shy", "Warangal", true, "now() - interval '30 days'"],
      ["fresh", "", false, "now()"],
    ];
    for (const [n, loc, priv, created] of rows) {
      await pool.query(
        `INSERT INTO users (user_id, display_name, username, location, is_private, created_at) VALUES ($1, $2, $3, $4, $5, ${created}) ON CONFLICT (user_id) DO NOTHING`,
        [u(n), `${n} ${stamp}`, `p96${n}${stamp}`, loc, priv],
      );
    }
    await pool.query(`INSERT INTO vibes (author_user_id, caption, creator_language, vibe_type, bg_color) VALUES ($1, $2, 'te', 'text', '#000')`, [u("far"), `telugu vibe #p96a${stamp}`]);
    await pool.query(`INSERT INTO vibes (author_user_id, caption, creator_language, vibe_type, bg_color) VALUES ($1, $2, 'hi', 'text', '#000')`, [u("near"), `hindi vibe #p96a${stamp} #P96A${stamp}`]);
    await pool.query(`INSERT INTO pulse_posts (author_user_id, caption) VALUES ($1, $2)`, [u("near"), `pulse #p96a${stamp} #p96b${stamp}`]);
    await pool.query(`INSERT INTO pulse_posts (author_user_id, caption) VALUES ($1, $2)`, [u("shy"), `private #p96secret${stamp}`]);
    await pool.query(`INSERT INTO pulse_posts (author_user_id, caption, created_at) VALUES ($1, $2, now() - interval '2 days')`, [u("far"), `old #p96old${stamp}`]);
    resetTrendingHashtagsCache();
  });
  afterAll(async () => {
    await pool.query("DELETE FROM vibes WHERE author_user_id LIKE 'part96-%'");
    await pool.query("DELETE FROM pulse_posts WHERE author_user_id LIKE 'part96-%'");
    await pool.query("DELETE FROM users WHERE user_id LIKE 'part96-%'");
  });

  it("counts each tag once per post, most used first", () => {
    expect(countHashtags(["#Goa #goa #trip", "#trip", null, "no tags", "#a"])).toEqual([
      { tag: "#trip", posts: 2 },
      { tag: "#Goa", posts: 1 },
    ]);
  });

  it("returns server-counted trending hashtags from the last 24 hours", async () => {
    const r = await http("GET", "/discover/hashtags?limit=50", u("me"));
    expect(r.status).toBe(200);
    expect(r.j.generatedAt).toBeTruthy();
    const byTag = new Map((r.j.hashtags as Array<{ tag: string; posts: number }>).map((h) => [h.tag.toLowerCase(), h.posts]));
    expect(byTag.get(`#p96a${stamp}`)).toBe(3);
    expect(byTag.get(`#p96b${stamp}`)).toBe(1);
    // Private accounts and posts older than a day are never counted.
    expect(byTag.has(`#p96secret${stamp}`)).toBe(false);
    expect(byTag.has(`#p96old${stamp}`)).toBe(false);
    expect((await http("GET", "/discover/hashtags?limit=abc", u("me"))).status).toBe(400);
  });

  it("filters Top Creators by city, language and join date", async () => {
    const names = async (qs: string) => {
      const r = await http("GET", `/discover/suggested-creators?${qs}`, u("me"));
      expect(r.status).toBe(200);
      return (r.j.creators as Array<{ userId: string }>).map((c) => c.userId).filter((id) => id.startsWith("part96-"));
    };
    expect(await names("filter=near")).toEqual([u("near")]);
    expect(await names("filter=language&lang=te")).toEqual([u("far")]);
    const fresh = await names("filter=new");
    expect(fresh).toContain(u("fresh"));
    expect(fresh).not.toContain(u("near"));
    expect((await http("GET", "/discover/suggested-creators?filter=language", u("me"))).status).toBe(400);
    expect((await http("GET", "/discover/suggested-creators?filter=everyone", u("me"))).status).toBe(400);
    // No city on your profile: no "near me" list rather than everyone.
    expect((await http("GET", "/discover/suggested-creators?filter=near", u("fresh"))).j.creators).toEqual([]);
  });
});
