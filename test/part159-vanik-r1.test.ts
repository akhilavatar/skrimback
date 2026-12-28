// -----------------------------------------------------------------------------
// PART 159 — Vanik round 1: the trading game's score types save
// scores, level progress is kept per region (vanik_r1 … vanik_r10), a region
// opens after scenario 100 of the one before, scenario coins start again in each
// region, scores over the ceiling are refused, and the game's coins have their
// own daily limit.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { levelCoinReward } from "../src/services/gamesService.js";
import { vanikRegionOf } from "../src/services/gameLevelsService.js";
import { config } from "../src/config.js";

describe("Part 159 — Vanik round 1", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = `part159-a-${stamp}`;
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
    await pool.query(`DELETE FROM game_level_progress WHERE user_id LIKE 'part159-%'`);
    await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part159-%'`).catch(() => {});
  });

  it("maps overall scenarios to regions of 1,000", () => {
    expect(vanikRegionOf(1)).toEqual({ progressId: "vanik_r1", region: 1, localLevel: 1 });
    expect(vanikRegionOf(1_000)).toEqual({ progressId: "vanik_r1", region: 1, localLevel: 1_000 });
    expect(vanikRegionOf(1_001)).toEqual({ progressId: "vanik_r2", region: 2, localLevel: 1 });
    expect(vanikRegionOf(10_000)).toEqual({ progressId: "vanik_r10", region: 10, localLevel: 1_000 });
  });

  it("scenario, daily and weekly scores all save", async () => {
    for (const t of ["vanik_play", "vanik_daily", "vanik_weekly"]) {
      const r = await play(t, { score: 250 });
      expect(r.status).toBe(201);
    }
  });

  it("a score over 10,000 is refused", async () => {
    const r = await play("vanik_play", { score: 10_001 });
    expect(r.status).toBe(400);
  });

  it("region 1 progress saves, and level 1 pays its reward", async () => {
    const r = await play("vanik_play", { score: 300, level: 1, won: true });
    expect(r.j.coinsAwarded).toBe(levelCoinReward(1));
    const c = await http("POST", "/games/vanik_r1/levels/1/complete", { stars: 3, score: 300 });
    expect(c.status).toBe(200);
    expect(c.j.progress.highestLevel).toBe(1);
    expect(c.j.progress.maxLevel).toBe(1_000);
  });

  it("region 2 stays closed until scenario 100 of region 1", async () => {
    const c = await http("POST", "/games/vanik_r2/levels/1/complete", { stars: 1, score: 10 });
    expect(c.status).toBe(409);
    await pool.query(`UPDATE game_level_progress SET highest_level = 100 WHERE user_id = $1 AND game_type = 'vanik_r1'`, [u]);
    const ok = await http("POST", "/games/vanik_r2/levels/1/complete", { stars: 1, score: 10 });
    expect(ok.status).toBe(200);
  });

  it("scenario 1,001 (region 2, scenario 1) pays the level 1 reward again", async () => {
    const v = `part159-k-${stamp}`;
    await pool.query(`INSERT INTO game_level_progress (user_id, game_type, highest_level) VALUES ($1, 'vanik_r2', 0)`, [v]);
    const r = await play("vanik_play", { score: 50, level: 1_001, won: true }, v);
    expect(r.j.coinsAwarded).toBe(levelCoinReward(1));
  });

  it("has its own daily limit, separate from the other games", async () => {
    const d = `part159-d-${stamp}`;
    await pool.query(`INSERT INTO coin_transactions (user_id, amount, reason) VALUES ($1, $2, 'game_score_reward_awaaz_voice')`, [d, config.gamesReward.awaazDailyCoinLimit]);
    const first = await play("vanik_play", { score: 80, level: 1, won: true }, d);
    expect(first.j.coinsAwarded).toBe(levelCoinReward(1));
    await pool.query(`INSERT INTO coin_transactions (user_id, amount, reason) VALUES ($1, $2, 'game_score_reward_vanik_play')`, [d, config.gamesReward.vanikDailyCoinLimit]);
    const r = await play("vanik_play", { score: 80, level: 1, won: true }, d);
    expect(r.j.coinsAwarded).toBe(0);
    expect(r.j.limitReached).toBe(true);
  });
});
