// -----------------------------------------------------------------------------
// PART 169 — India Unbound round 1: the Crime Branch game's score types
// save scores, case progress is kept per district (unbound_d1 … unbound_d10), a
// district opens after case 20 of the one before, a half-played case saves per
// district, case coins start again in each district, scores over the ceiling are refused, and the game's coins have their
// own daily limit.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { levelCoinReward } from "../src/services/gamesService.js";
import { unboundDistrictOf } from "../src/services/gameLevelsService.js";
import { config } from "../src/config.js";

describe("Part 169 — India Unbound round 1", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = `part169-a-${stamp}`;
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
    await pool.query(`DELETE FROM game_level_progress WHERE user_id LIKE 'part169-%'`);
    await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part169-%'`).catch(() => {});
  });

  it("maps overall cases to districts of 1,000", () => {
    expect(unboundDistrictOf(1)).toEqual({ progressId: "unbound_d1", district: 1, localLevel: 1 });
    expect(unboundDistrictOf(1_000)).toEqual({ progressId: "unbound_d1", district: 1, localLevel: 1_000 });
    expect(unboundDistrictOf(1_001)).toEqual({ progressId: "unbound_d2", district: 2, localLevel: 1 });
    expect(unboundDistrictOf(10_000)).toEqual({ progressId: "unbound_d10", district: 10, localLevel: 1_000 });
  });

  it("case scores save; daily and weekly scores are written only by the server (round 19)", async () => {
    const r = await play("unbound_play", { score: 250 });
    expect(r.status).toBe(201);
    for (const t of ["unbound_daily", "unbound_weekly"]) expect((await http("POST", `/games/${t}/start`, {})).status).toBeGreaterThanOrEqual(400);
  });

  it("a score over 3,000 is refused", async () => {
    const r = await play("unbound_play", { score: 3_001 });
    expect(r.status).toBe(400);
  });

  it("district 1 progress saves, and level 1 pays its reward", async () => {
    const r = await play("unbound_play", { score: 300, level: 1, won: true });
    expect(r.j.coinsAwarded).toBe(levelCoinReward(1));
    const c = await http("POST", "/games/unbound_d1/levels/1/complete", { stars: 3, score: 300 });
    expect(c.status).toBe(200);
    expect(c.j.progress.highestLevel).toBe(1);
    expect(c.j.progress.maxLevel).toBe(1_000);
  });

  it("district 2 stays closed until case 20 of district 1", async () => {
    const c = await http("POST", "/games/unbound_d2/levels/1/complete", { stars: 1, score: 10 });
    expect(c.status).toBe(409);
    await pool.query(`UPDATE game_level_progress SET highest_level = 20 WHERE user_id = $1 AND game_type = 'unbound_d1'`, [u]);
    const ok = await http("POST", "/games/unbound_d2/levels/1/complete", { stars: 1, score: 10 });
    expect(ok.status).toBe(200);
  });

  it("case 1,001 (district 2, case 1) pays the case 1 reward again", async () => {
    const v = `part169-k-${stamp}`;
    await pool.query(`INSERT INTO game_level_progress (user_id, game_type, highest_level) VALUES ($1, 'unbound_d2', 0)`, [v]);
    const r = await play("unbound_play", { score: 50, level: 1_001, won: true }, v);
    expect(r.j.coinsAwarded).toBe(levelCoinReward(1));
  });

  it("has its own daily limit, separate from the other games", async () => {
    const d = `part169-d-${stamp}`;
    await pool.query(`INSERT INTO coin_transactions (user_id, amount, reason) VALUES ($1, $2, 'game_score_reward_awaaz_voice')`, [d, config.gamesReward.awaazDailyCoinLimit]);
    const first = await play("unbound_play", { score: 80, level: 1, won: true }, d);
    expect(first.j.coinsAwarded).toBe(levelCoinReward(1));
    await pool.query(`INSERT INTO coin_transactions (user_id, amount, reason) VALUES ($1, $2, 'game_score_reward_unbound_play')`, [d, config.gamesReward.unboundDailyCoinLimit]);
    const r = await play("unbound_play", { score: 80, level: 1, won: true }, d);
    expect(r.j.coinsAwarded).toBe(0);
    expect(r.j.limitReached).toBe(true);
  });

  it("a half-played case saves for its district and can be read back", async () => {
    const w = `part169-s-${stamp}`;
    const put = await http("PUT", "/games/unbound_d1/levels/save", { level: 1, state: { stage: 2, clues: ["receipt"] } }, w);
    expect(put.status).toBe(200);
    const got = await http("GET", "/games/unbound_d1/levels/save", undefined, w);
    expect(got.j.save.level).toBe(1);
    expect(got.j.save.state.stage).toBe(2);
    await pool.query(`DELETE FROM game_level_saves WHERE user_id = $1`, [w]);
  });
});
