// -----------------------------------------------------------------------------
// PART 86 — Low round 9 (games, coins): a level game pays the fixed reward
// for the level, nothing for a lost level or one not reached yet (GAM-D01);
// the old "spend any amount" coin route is gone (COI-B08).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { levelCoinReward } from "../src/services/gamesService.js";

describe("Part 86 — Low round 9", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = `part86-a-${stamp}`;
  const http = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const play = async (body: Record<string, unknown>) => {
    const s = await http("POST", "/games/tictactoe/start", {});
    return http("POST", "/games/tictactoe/submit-score", { sessionToken: s.j.session.sessionToken, ...body });
  };

  beforeAll(async () => {
    server = await getTestServer();
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM game_level_progress WHERE user_id LIKE 'part86-%'`);
  });

  it("level reward grows with the level and is capped", () => {
    expect(levelCoinReward(1)).toBe(20);
    expect(levelCoinReward(2)).toBe(22);
    expect(levelCoinReward(10_000)).toBe(2_000);
  });

  it("a won level pays its fixed reward, whatever the score", async () => {
    const r = await play({ score: 900, level: 1, won: true });
    expect(r.status).toBe(201);
    expect(r.j.coinsAwarded).toBe(levelCoinReward(1));
  });

  it("a lost level pays nothing", async () => {
    const r = await play({ score: 40, level: 1, won: false });
    expect(r.status).toBe(201);
    expect(r.j.coinsAwarded).toBe(0);
  });

  it("a level not reached yet pays nothing", async () => {
    const r = await play({ score: 40, level: 50, won: true });
    expect(r.status).toBe(201);
    expect(r.j.coinsAwarded).toBe(0);
  });

  it("earn rates show the level reward rule", async () => {
    const r = await http("GET", "/skrimchat-coins/earn-rates");
    expect(r.j.rates.levelReward).toEqual({ base: 20, step: 2, max: 2000 });
  });

  it("the spend route is gone", async () => {
    const r = await http("POST", "/skrimchat-coins/spend", { amount: 1, reason: "test" });
    expect(r.status).toBe(404);
  });
});

describe("Part 86 — overall leaderboard", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = `part86-o-${stamp}`;
  const http = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });

  it("adds up each player's best per game in one request", async () => {
    for (const [game, score] of [["ludo", 7], ["ludo", 3], ["quiz", 11]] as const) {
      const s = await http("POST", `/games/${game}/start`, {});
      await http("POST", `/games/${game}/submit-score`, { sessionToken: s.j.session.sessionToken, score });
    }
    const r = await http("GET", "/games/overall/leaderboard?window=today");
    expect(r.status).toBe(200);
    const me = r.j.leaderboard.find((e: any) => e.isMe);
    expect(me?.score).toBe(18);
    expect((await http("GET", "/games/overall/leaderboard?window=year")).status).toBe(400);
  });
});
