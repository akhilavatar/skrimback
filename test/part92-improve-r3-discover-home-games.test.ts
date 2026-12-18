// -----------------------------------------------------------------------------
// PART 92 — Improvements round 3:
//   * DIS-I01 GET /discover/home: one request with creators, trending and
//     newest Vibes and newest Pulses, signed-in only, no parameters, same
//     privacy rules (a private account you don't follow stays out).
//   * GAM-I03 the score reply says the reward rule and whether the per-game
//     coin limit cut the reward.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 92 — improvements round 3: Discover home and game reward line", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [me, pub, priv] = ["me", "pub", "priv"].map((n) => `part92-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string | null, body?: unknown) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (u) headers.Authorization = `Bearer ${signAccessToken({ subject: u })}`;
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, headers: r.headers, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    await pool.query(
      `INSERT INTO users (user_id, username, display_name, is_private) VALUES ($1,$2,'Me',false),($3,$4,'Public',false),($5,$6,'Private',true) ON CONFLICT DO NOTHING`,
      [me, `m92${stamp}`, pub, `p92${stamp}`, priv, `q92${stamp}`],
    );
    for (const [u, cap] of [[pub, `public vibe ${stamp}`], [priv, `private vibe ${stamp}`]] as const) {
      const r = await http("POST", "/vibes", u, { vibeType: "text", caption: cap });
      expect([200, 201]).toContain(r.status);
    }
  });
  afterAll(async () => {
    await pool.query("DELETE FROM vibes WHERE author_user_id LIKE 'part92-%'").catch(() => undefined);
    await pool.query("DELETE FROM game_level_progress WHERE user_id LIKE 'part92-%'").catch(() => undefined);
    await pool.query("DELETE FROM users WHERE user_id LIKE 'part92-%'").catch(() => undefined);
  });

  it("Discover home is signed-in only and takes no parameters", async () => {
    expect((await http("GET", "/discover/home", null)).status).toBe(401);
    expect((await http("GET", "/discover/home?limit=500", me)).status).toBe(400);
  });

  it("Discover home returns every section in one reply, with privacy kept", async () => {
    const r = await http("GET", "/discover/home", me);
    expect(r.status).toBe(200);
    expect(r.j.success).toBe(true);
    for (const k of ["creators", "trending", "latest", "posts"]) expect(Array.isArray(r.j[k])).toBe(true);
    expect(r.headers.get("cache-control")).toContain("max-age=60");
    const captions = (r.j.latest as any[]).map((v) => v.caption);
    expect(captions).toContain(`public vibe ${stamp}`);
    expect(captions).not.toContain(`private vibe ${stamp}`);
    expect((r.j.creators as any[]).some((c) => c.userId === me)).toBe(false);
  });

  it("a game result says the reward rule and when the limit cut it", async () => {
    const play = async (body: Record<string, unknown>) => {
      const s = await http("POST", "/games/tictactoe/start", me, {});
      return http("POST", "/games/tictactoe/submit-score", me, { sessionToken: s.j.session.sessionToken, ...body });
    };
    const small = await play({ score: 3 });
    expect(small.status).toBe(201);
    expect(small.j.coinsAwarded).toBe(15);
    expect(small.j.limitReached).toBe(false);
    expect(small.j.rewardRule).toMatch(/coins per point/);
    const big = await play({ score: 1000 });
    expect(big.j.coinsAwarded).toBe(2000);
    expect(big.j.limitReached).toBe(true);
    const lost = await play({ score: 10, level: 1, won: false });
    expect(lost.j.coinsAwarded).toBe(0);
    expect(lost.j.rewardRule).toMatch(/Win the level/);
  });
});
