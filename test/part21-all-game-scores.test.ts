// -----------------------------------------------------------------------------
// PART 21 — Real scores & leaderboards for every solo game.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { GAME_TYPES, SCORE_SANITY_CEILING } from "../src/validators/gamesSchemas.js";

describe("Part 21 — every solo game has real scores", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const a = `part21-a-${stamp}`, b = `part21-b-${stamp}`;
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query("DELETE FROM game_scores WHERE user_id LIKE 'part21-%'");
    await pool.query("DELETE FROM game_sessions WHERE user_id LIKE 'part21-%'");
    await pool.query("DELETE FROM coin_transactions WHERE user_id LIKE 'part21-%'");
    await pool.query("DELETE FROM coin_balances WHERE user_id LIKE 'part21-%'");
    await pool.query("DELETE FROM users WHERE user_id LIKE 'part21-%'");
  });
  const send = (method: string, path: string, u: string, body?: unknown) =>
    fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const play = async (u: string, game: string, score: number) => {
    const s = await (await send("POST", `/games/${game}/start`, u, {})).json();
    return send("POST", `/games/${game}/submit-score`, u, { sessionToken: s.session.sessionToken, score });
  };

  it("all 15 games accept a score through a real session", async () => {
    expect(GAME_TYPES).toHaveLength(15);
    for (const g of GAME_TYPES) {
      const r = await play(a, g, 7);
      expect(r.status, g).toBeLessThan(300);
    }
  });

  it("desi game leaderboard ranks real players; ceilings and replays are enforced", async () => {
    await send("PATCH", "/users/me", b, { username: `p21b${stamp}`, displayName: "Kancha Queen" });
    await play(a, "kancha", 120);
    await play(b, "kancha", 950);
    const board = (await (await send("GET", "/games/kancha/leaderboard", a)).json()).leaderboard;
    // Fix round 3 (GAM-B07): rows carry isMe and public profile fields, never account ids.
    const mine = board.filter((x: any) => x.isMe || x.displayName === "Kancha Queen");
    expect(mine.map((x: any) => x.score)).toEqual([950, 120]);
    expect(mine[0].displayName).toBe("Kancha Queen");
    expect(mine[0].username).toBe(`p21b${stamp}`);
    expect(mine[1].isMe).toBe(true);
    expect(JSON.stringify(board)).not.toContain(a);
    expect(JSON.stringify(board)).not.toContain(b);

    expect((await play(a, "lagori", SCORE_SANITY_CEILING.lagori + 1)).status).toBe(400);
    const s = await (await send("POST", "/games/ludo/start", a, {})).json();
    expect((await send("POST", "/games/ludo/submit-score", a, { sessionToken: s.session.sessionToken, score: 5 })).status).toBeLessThan(300);
    expect((await send("POST", "/games/ludo/submit-score", a, { sessionToken: s.session.sessionToken, score: 500 })).status).toBeGreaterThanOrEqual(400);
    expect((await send("POST", "/games/not_a_game/start", a, {})).status).toBe(400);
  });

  it("GET /games/my-bests returns every played game's best in one request", async () => {
    const fresh = `part21-c-${stamp}`;
    expect((await (await send("GET", "/games/my-bests", fresh)).json())).toEqual({ success: true, bests: {} });
    await play(fresh, "snake", 40);
    await play(fresh, "snake", 90);
    await play(fresh, "kancha", 300);
    const r = await send("GET", "/games/my-bests", fresh);
    expect(r.status).toBe(200);
    expect((await r.json()).bests).toEqual({ snake: 90, kancha: 300 });
    expect((await fetch(`${server.baseUrl}/games/my-bests`)).status).toBe(401);
    // the per-game route still works
    expect((await (await send("GET", "/games/kancha/my-best", fresh)).json()).best).toBe(300);
  });
});
