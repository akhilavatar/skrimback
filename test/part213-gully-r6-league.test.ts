// -----------------------------------------------------------------------------
// PART 213 — Gully Cricket round 6: the weekend Gully League score type saves
// scores, and a game's leaderboard can be narrowed to you and the people you
// follow ("friends") or to public profiles in your city ("city"). You are
// always on your own board; private profiles never show on a city board.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 213 — Gully Cricket round 6: league and friends/city boards", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = (n: string) => `part213-${n}-${stamp}`;
  const http = async (method: string, path: string, body?: unknown, who = u("me")) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const play = async (type: string, score: number, who: string) => {
    const s = await http("POST", `/games/${type}/start`, {}, who);
    expect(s.status).toBe(201);
    return http("POST", `/games/${type}/submit-score`, { sessionToken: s.j.session.sessionToken, score }, who);
  };
  const names = (rows: Array<{ username: string | null }>) => rows.map((r) => r.username);

  beforeAll(async () => {
    server = await getTestServer();
    // me (Warangal) follows pal (Pune); near is in Warangal and public; shy is in Warangal but private; far is a stranger in Pune
    const rows: Array<[string, string, boolean]> = [["me", "Warangal, Telangana", false], ["pal", "Pune", false], ["near", "warangal", false], ["shy", "Warangal", true], ["far", "Pune", false]];
    for (const [n, loc, priv] of rows) {
      await pool.query(`INSERT INTO users (user_id, display_name, username, location, is_private) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (user_id) DO NOTHING`, [u(n), n, `p213${n}${stamp}`, loc, priv]);
    }
    await pool.query(`INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [u("me"), u("pal")]);
    let score = 900;
    for (const n of ["far", "near", "shy", "pal", "me"]) {
      const r = await play("gully_league", score, u(n));
      expect(r.status).toBe(200);
      score -= 10;
    }
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM follows WHERE follower_id LIKE 'part213-%'`);
    await pool.query(`DELETE FROM game_scores WHERE user_id LIKE 'part213-%'`).catch(() => {});
    await pool.query(`DELETE FROM game_sessions WHERE user_id LIKE 'part213-%'`).catch(() => {});
    await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part213-%'`).catch(() => {});
    await pool.query(`DELETE FROM users WHERE user_id LIKE 'part213-%'`);
  });

  it("refuses a league score above the ceiling", async () => {
    const r = await play("gully_league", 1_001, u("me"));
    expect(r.status).toBe(400);
  });

  it("friends board: you and the people you follow, nobody else", async () => {
    const r = await http("GET", `/games/gully_league/leaderboard?window=week&scope=friends`);
    expect(r.status).toBe(200);
    expect(names(r.j.leaderboard)).toEqual([`p213pal${stamp}`, `p213me${stamp}`]);
    expect(r.j.leaderboard[1].isMe).toBe(true);
  });

  it("city board: public profiles in your city, and you; never a private profile", async () => {
    const r = await http("GET", `/games/gully_league/leaderboard?window=week&scope=city`);
    expect(r.status).toBe(200);
    const mine = names(r.j.leaderboard).filter((n) => String(n).startsWith("p213"));
    expect(mine).toEqual([`p213near${stamp}`, `p213me${stamp}`]);
  });

  it("a player in another city sees that city's public players", async () => {
    const r = await http("GET", `/games/gully_league/leaderboard?window=week&scope=city`, undefined, u("far"));
    expect(r.status).toBe(200);
    const mine = names(r.j.leaderboard).filter((n) => String(n).startsWith("p213"));
    expect(mine).toEqual([`p213far${stamp}`, `p213pal${stamp}`]);
  });

  it("refuses an unknown scope, and keeps the everyone board as it was", async () => {
    expect((await http("GET", `/games/gully_league/leaderboard?scope=planet`)).status).toBe(400);
    const r = await http("GET", `/games/gully_league/leaderboard?window=week`);
    const mine = names(r.j.leaderboard).filter((n) => String(n).startsWith("p213"));
    expect(mine.length).toBe(5);
  });
});
