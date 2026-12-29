// -----------------------------------------------------------------------------
// PART 163 — Gully Cricket round 1: the cricket game's score types
// save scores, over progress is kept per gully (gully_g1 … gully_g10), a gully
// opens after over 100 of the one before, over coins start again in each
// gully, scores over the ceiling are refused, and the game's coins have their
// own daily limit.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { levelCoinReward } from "../src/services/gamesService.js";
import { gullyOf } from "../src/services/gameLevelsService.js";
import { config } from "../src/config.js";

describe("Part 163 — UPI Scam Buster round 1", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = `part163-a-${stamp}`;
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
    await pool.query(`DELETE FROM game_level_progress WHERE user_id LIKE 'part163-%'`);
    await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part163-%'`).catch(() => {});
  });

  it("maps overall levels to gullies of 1,000", () => {
    expect(gullyOf(1)).toEqual({ progressId: "gully_g1", gully: 1, localLevel: 1 });
    expect(gullyOf(1_000)).toEqual({ progressId: "gully_g1", gully: 1, localLevel: 1_000 });
    expect(gullyOf(1_001)).toEqual({ progressId: "gully_g2", gully: 2, localLevel: 1 });
    expect(gullyOf(10_000)).toEqual({ progressId: "gully_g10", gully: 10, localLevel: 1_000 });
  });

  it("level, daily and weekly scores all save", async () => {
    for (const t of ["gully_play", "gully_daily", "gully_weekly"]) {
      const r = await play(t, { score: 250 });
      expect(r.status).toBe(201);
    }
  });

  it("a score over 1,000 is refused", async () => {
    const r = await play("gully_play", { score: 1_001 });
    expect(r.status).toBe(400);
  });

  it("gully 1 progress saves, and level 1 pays its reward", async () => {
    const r = await play("gully_play", { score: 300, level: 1, won: true });
    expect(r.j.coinsAwarded).toBe(levelCoinReward(1));
    const c = await http("POST", "/games/gully_g1/levels/1/complete", { stars: 3, score: 300 });
    expect(c.status).toBe(200);
    expect(c.j.progress.highestLevel).toBe(1);
    expect(c.j.progress.maxLevel).toBe(1_000);
  });

  it("gully 2 stays closed until over 100 of gully 1", async () => {
    const c = await http("POST", "/games/gully_g2/levels/1/complete", { stars: 1, score: 10 });
    expect(c.status).toBe(409);
    await pool.query(`UPDATE game_level_progress SET highest_level = 100 WHERE user_id = $1 AND game_type = 'gully_g1'`, [u]);
    const ok = await http("POST", "/games/gully_g2/levels/1/complete", { stars: 1, score: 10 });
    expect(ok.status).toBe(200);
  });

  it("over 1,001 (gully 2, over 1) pays the level 1 reward again", async () => {
    const v = `part163-k-${stamp}`;
    await pool.query(`INSERT INTO game_level_progress (user_id, game_type, highest_level) VALUES ($1, 'gully_g2', 0)`, [v]);
    const r = await play("gully_play", { score: 50, level: 1_001, won: true }, v);
    expect(r.j.coinsAwarded).toBe(levelCoinReward(1));
  });

  it("has its own daily limit, separate from the other games", async () => {
    const d = `part163-d-${stamp}`;
    await pool.query(`INSERT INTO coin_transactions (user_id, amount, reason) VALUES ($1, $2, 'game_score_reward_awaaz_voice')`, [d, config.gamesReward.awaazDailyCoinLimit]);
    const first = await play("gully_play", { score: 80, level: 1, won: true }, d);
    expect(first.j.coinsAwarded).toBe(levelCoinReward(1));
    await pool.query(`INSERT INTO coin_transactions (user_id, amount, reason) VALUES ($1, $2, 'game_score_reward_gully_play')`, [d, config.gamesReward.gullyDailyCoinLimit]);
    const r = await play("gully_play", { score: 80, level: 1, won: true }, d);
    expect(r.j.coinsAwarded).toBe(0);
    expect(r.j.limitReached).toBe(true);
  });
});
