// -----------------------------------------------------------------------------
// PART 171 — Local Train Rush round 1 (Shaadi Plate Stack, built with it, was
// removed): the score types save scores, progress is kept per line
// (train_l1 … train_l10), a line opens after level 100 of the one before,
// scores over the ceiling are refused, and the game's coins have their own
// daily limit.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { levelCoinReward } from "../src/services/gamesService.js";
import { trainLineOf } from "../src/services/gameLevelsService.js";
import { config } from "../src/config.js";

describe("Part 171 — Local Train Rush round 1", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = `part171-a-${stamp}`;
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
    await pool.query(`DELETE FROM game_level_progress WHERE user_id LIKE 'part171-%'`);
    await pool.query(`DELETE FROM game_scores WHERE user_id LIKE 'part171-%'`);
    await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part171-%'`).catch(() => {});
  });

  it("maps overall levels to lines of 1,000", () => {
    expect(trainLineOf(1)).toEqual({ progressId: "train_l1", line: 1, localLevel: 1 });
    expect(trainLineOf(10_000)).toEqual({ progressId: "train_l10", line: 10, localLevel: 1_000 });
    expect(trainLineOf(1_001)).toEqual({ progressId: "train_l2", line: 2, localLevel: 1 });
  });

  it("the score types save, and a score over 3,000 is refused; the daily rush is written only by the server", async () => {
    for (const t of ["train_play", "train_weekly"]) expect((await play(t, { score: 200 })).status).toBe(201);
    expect((await http("POST", "/games/train_daily/start", {})).status).toBeGreaterThanOrEqual(400);
    expect((await play("train_play", { score: 3_001 })).status).toBe(400);
    // Shaadi Plate Stack was removed: its score types and progress rows are refused.
    expect((await http("POST", "/games/plate_play/start", {})).status).toBe(400);
    expect((await http("POST", "/games/plate_w1/levels/1/complete", { stars: 1, score: 10 })).status).toBe(404);
  });

  it("station 1 saves progress and pays its reward", async () => {
    const t = await play("train_play", { score: 300, level: 1, won: true });
    expect(t.j.coinsAwarded).toBe(levelCoinReward(1));
    expect((await http("POST", "/games/train_l1/levels/1/complete", { stars: 2, score: 300 })).j.progress.maxLevel).toBe(1_000);
  });

  it("line 2 stays closed until level 100 of the one before", async () => {
    expect((await http("POST", "/games/train_l2/levels/1/complete", { stars: 1, score: 10 })).status).toBe(409);
    await pool.query(`UPDATE game_level_progress SET highest_level = 100 WHERE user_id = $1 AND game_type = 'train_l1'`, [u]);
    expect((await http("POST", "/games/train_l2/levels/1/complete", { stars: 1, score: 10 })).status).toBe(200);
  });

  it("the game has its own daily coin limit", async () => {
    const d = `part171-d-${stamp}`;
    await pool.query(`INSERT INTO coin_transactions (user_id, amount, reason) VALUES ($1, $2, 'game_score_reward_train_play')`, [d, config.gamesReward.trainDailyCoinLimit]);
    const train = await play("train_play", { score: 80, level: 1, won: true }, d);
    expect(train.j.coinsAwarded).toBe(0);
    expect(train.j.limitReached).toBe(true);
    const awaaz = await play("awaaz_touch", { score: 80, level: 1, won: true }, d);
    expect(awaaz.j.coinsAwarded).toBe(levelCoinReward(1));
  });
});
