// -----------------------------------------------------------------------------
// PART 151 — Awaaz Uchhal round 3: the daily run's leaderboard keeps only
// scores since the latest 6 AM India time (?window=daily).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 151 — Awaaz Uchhal daily board", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const a = `part151-a-${stamp}`, b = `part151-b-${stamp}`;
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const play = async (who: string, score: number) => {
    const s = await http(who, "POST", "/games/awaaz_daily/start", {});
    return http(who, "POST", "/games/awaaz_daily/submit-score", { sessionToken: s.j.session.sessionToken, score });
  };

  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM game_scores WHERE user_id LIKE 'part151-%'`); });

  it("daily window drops yesterday's scores; the all-time board keeps them", async () => {
    await play(a, 4_000);
    await play(b, 300);
    // move a's score to two days ago
    await pool.query(`UPDATE game_scores SET created_at = now() - interval '2 days' WHERE user_id = $1`, [a]);
    const daily = await http(b, "GET", "/games/awaaz_daily/leaderboard?window=daily&limit=100");
    expect(daily.status).toBe(200);
    const mine = daily.j.leaderboard.find((e: any) => e.isMe);
    expect(mine?.score).toBe(300);
    expect(daily.j.leaderboard.some((e: any) => e.score === 4_000)).toBe(false);
    const all = await http(b, "GET", "/games/awaaz_daily/leaderboard?limit=100");
    expect(all.j.leaderboard.some((e: any) => e.score === 4_000)).toBe(true);
  });

  it("rejects an unknown window", async () => {
    const r = await http(a, "GET", "/games/awaaz_daily/leaderboard?window=year");
    expect(r.status).toBe(400);
  });
});
