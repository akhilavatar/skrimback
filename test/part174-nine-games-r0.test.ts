// -----------------------------------------------------------------------------
// PART 174 — the arcade games, round 0: Bullet Train Sprint, Ghat Road Rider,
// and Chandrayaan Rover Run (Auto Wala, Gaadi Park Karo, Indus Seal Decoder, Chai
// Tapri Tycoon, Gaganyaan Docking and Bharat 2047 City Builder were removed).
// Each game's score types save, the daily types are refused (the server
// writes them after replaying a run), progress is kept per part of 1,000
// levels, a part opens after level 100 of the one before, and each game's
// coins have their own daily limit.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { levelCoinReward, nineKeyOf } from "../src/services/gamesService.js";
import { NINE_GAMES, ninePartOf } from "../src/services/gameLevelsService.js";
import { config } from "../src/config.js";

describe("Part 174 — the arcade games, round 0", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = `part174-a-${stamp}`;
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
    await pool.query(`DELETE FROM game_level_progress WHERE user_id LIKE 'part174-%'`);
    await pool.query(`DELETE FROM game_scores WHERE user_id LIKE 'part174-%'`);
    await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part174-%'`).catch(() => {});
  });

  it("knows the arcade games and maps overall levels to parts of 1,000", () => {
    expect(NINE_GAMES.map((g) => g.key)).toEqual(["bullet", "ride", "rover"]);
    expect(ninePartOf("bullet", 1)).toEqual({ progressId: "bullet_l1", part: 1, localLevel: 1 });
    expect(ninePartOf("rover", 10_000)).toEqual({ progressId: "rover_r10", part: 10, localLevel: 1_000 });
    expect(ninePartOf("city", 1)).toBeNull();
    expect(ninePartOf("ride", 1_001)).toEqual({ progressId: "ride_r2", part: 2, localLevel: 1 });
    expect(ninePartOf("plate", 1)).toBeNull();
    expect(nineKeyOf("rover_weekly")).toBe("rover");
    expect(nineKeyOf("auto_weekly")).toBeNull();
    expect(nineKeyOf("park_weekly")).toBeNull();
    expect(nineKeyOf("indus_play")).toBeNull();
    expect(nineKeyOf("plate_play")).toBeNull();
  });

  it("every play and weekly type saves; daily types can't be started from the app", async () => {
    for (const g of NINE_GAMES) {
      expect((await play(`${g.key}_play`, { score: 200 })).status).toBe(201);
      expect((await play(`${g.key}_weekly`, { score: 200 })).status).toBe(201);
      expect((await http("POST", `/games/${g.key}_daily/start`, {})).status).toBeGreaterThanOrEqual(400);
    }
    expect((await play("bullet_play", { score: 3_001 })).status).toBe(400);
  });

  it("level 1 saves progress and pays its reward", async () => {
    const p = await play("bullet_play", { score: 300, level: 1, won: true });
    expect(p.j.coinsAwarded).toBe(levelCoinReward(1));
    const r = await http("POST", "/games/bullet_l1/levels/1/complete", { stars: 3, score: 300 });
    expect(r.j.progress.highestLevel).toBe(1);
    expect(r.j.progress.maxLevel).toBe(1_000);
  });

  it("part 2 stays closed until level 100 of part 1", async () => {
    expect((await http("POST", "/games/rover_r2/levels/1/complete", { stars: 1, score: 10 })).status).toBe(409);
    await http("POST", "/games/rover_r1/levels/1/complete", { stars: 1, score: 10 });
    await pool.query(`UPDATE game_level_progress SET highest_level = 100 WHERE user_id = $1 AND game_type = 'rover_r1'`, [u]);
    expect((await http("POST", "/games/rover_r2/levels/1/complete", { stars: 1, score: 10 })).status).toBe(200);
  });

  it("each game has its own daily coin limit", async () => {
    const d = `part174-d-${stamp}`;
    await pool.query(`INSERT INTO coin_transactions (user_id, amount, reason) VALUES ($1, $2, 'game_score_reward_ride_play')`, [d, config.gamesReward.rideDailyCoinLimit]);
    const ride = await play("ride_play", { score: 80, level: 1, won: true }, d);
    expect(ride.j.coinsAwarded).toBe(0);
    expect(ride.j.limitReached).toBe(true);
    const rover = await play("rover_play", { score: 80, level: 1, won: true }, d);
    expect(rover.j.coinsAwarded).toBe(levelCoinReward(1));
  });
});
