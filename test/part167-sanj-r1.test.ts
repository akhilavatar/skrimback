// -----------------------------------------------------------------------------
// PART 167 — Sanjeevani round 1: the zombie survival game's score types
// save scores, mission progress is kept per region (sanj_r1 … sanj_r10), a
// region opens after mission 100 of the one before, mission coins start again
// in each region, scores over the ceiling are refused, and the game's coins have their
// own daily limit.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { levelCoinReward } from "../src/services/gamesService.js";
import { sanjRegionOf } from "../src/services/gameLevelsService.js";
import { config } from "../src/config.js";

describe("Part 167 — Sanjeevani round 1", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = `part167-a-${stamp}`;
  const http = async (method: string, path: string, body?: unknown, who = u) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const play = async (type: string, body: Record<string, unknown>, who = u) => {
    const s = await http("POST", `/games/${type}/start`, {}, who);
    expect(s.status).toBe(201);
    return http("POST", `/games/${type}/submit-score`, { sessionToken: s.j.session.sessionToken, ...body }, who);
  };

  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query(`DELETE FROM game_level_progress WHERE user_id LIKE 'part167-%'`);
    await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part167-%'`).catch(() => {});
  });

  it("maps overall missions to regions of 1,000", () => {
    expect(sanjRegionOf(1)).toEqual({ progressId: "sanj_r1", region: 1, localLevel: 1 });
    expect(sanjRegionOf(1_000)).toEqual({ progressId: "sanj_r1", region: 1, localLevel: 1_000 });
    expect(sanjRegionOf(1_001)).toEqual({ progressId: "sanj_r2", region: 2, localLevel: 1 });
    expect(sanjRegionOf(10_000)).toEqual({ progressId: "sanj_r10", region: 10, localLevel: 1_000 });
  });

  it("mission, daily and weekly scores all save", async () => {
    for (const t of ["sanj_play", "sanj_daily", "sanj_weekly"]) {
      const r = await play(t, { score: 250 });
      expect(r.status).toBe(201);
    }
  });

  it("a score over 3,000 is refused", async () => {
    const r = await play("sanj_play", { score: 3_001 });
    expect(r.status).toBe(400);
  });

  it("region 1 progress saves, and level 1 pays its reward", async () => {
    const r = await play("sanj_play", { score: 300, level: 1, won: true });
    expect(r.j.coinsAwarded).toBe(levelCoinReward(1));
    const c = await http("POST", "/games/sanj_r1/levels/1/complete", { stars: 3, score: 300 });
    expect(c.status).toBe(200);
    expect(c.j.progress.highestLevel).toBe(1);
    expect(c.j.progress.maxLevel).toBe(1_000);
  });

  it("region 2 stays closed until mission 100 of region 1", async () => {
    const c = await http("POST", "/games/sanj_r2/levels/1/complete", { stars: 1, score: 10 });
    expect(c.status).toBe(409);
    await pool.query(`UPDATE game_level_progress SET highest_level = 100 WHERE user_id = $1 AND game_type = 'sanj_r1'`, [u]);
    const ok = await http("POST", "/games/sanj_r2/levels/1/complete", { stars: 1, score: 10 });
    expect(ok.status).toBe(200);
  });

  it("mission 1,001 (region 2, mission 1) pays the mission 1 reward again", async () => {
    const v = `part167-k-${stamp}`;
    await pool.query(`INSERT INTO game_level_progress (user_id, game_type, highest_level) VALUES ($1, 'sanj_r2', 0)`, [v]);
    const r = await play("sanj_play", { score: 50, level: 1_001, won: true }, v);
    expect(r.j.coinsAwarded).toBe(levelCoinReward(1));
  });

  it("has its own daily limit, separate from the other games", async () => {
    const d = `part167-d-${stamp}`;
    await pool.query(`INSERT INTO coin_transactions (user_id, amount, reason) VALUES ($1, $2, 'game_score_reward_awaaz_voice')`, [d, config.gamesReward.awaazDailyCoinLimit]);
    const first = await play("sanj_play", { score: 80, level: 1, won: true }, d);
    expect(first.j.coinsAwarded).toBe(levelCoinReward(1));
    await pool.query(`INSERT INTO coin_transactions (user_id, amount, reason) VALUES ($1, $2, 'game_score_reward_sanj_play')`, [d, config.gamesReward.sanjDailyCoinLimit]);
    const r = await play("sanj_play", { score: 80, level: 1, won: true }, d);
    expect(r.j.coinsAwarded).toBe(0);
    expect(r.j.limitReached).toBe(true);
  });
});
