// -----------------------------------------------------------------------------
// PART 152 — Vanara Veer round 1: the monkey game's score types save scores,
// level progress is kept per kingdom (vanara_k1 … vanara_k10), a kingdom opens
// after level 100 of the one before, level coins start again in each kingdom,
// and the game's coins have their own daily limit.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { levelCoinReward } from "../src/services/gamesService.js";
import { vanaraKingdomOf } from "../src/services/gameLevelsService.js";
import { config } from "../src/config.js";

describe("Part 152 — Vanara Veer round 1", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = `part152-a-${stamp}`;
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
    await pool.query(`DELETE FROM game_level_progress WHERE user_id LIKE 'part152-%'`);
    await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part152-%'`).catch(() => {});
  });

  it("maps overall levels to kingdoms of 1,000", () => {
    expect(vanaraKingdomOf(1)).toEqual({ progressId: "vanara_k1", kingdom: 1, localLevel: 1 });
    expect(vanaraKingdomOf(1_000)).toEqual({ progressId: "vanara_k1", kingdom: 1, localLevel: 1_000 });
    expect(vanaraKingdomOf(1_001)).toEqual({ progressId: "vanara_k2", kingdom: 2, localLevel: 1 });
    expect(vanaraKingdomOf(10_000)).toEqual({ progressId: "vanara_k10", kingdom: 10, localLevel: 1_000 });
  });

  it("level, daily and weekly speed-run scores all save", async () => {
    for (const t of ["vanara_play", "vanara_daily", "vanara_speed"]) {
      const r = await play(t, { score: 900 });
      expect(r.status).toBe(201);
    }
  });

  it("the weekly speed-run board keeps this week's scores", async () => {
    await play("vanara_speed", { score: 4321 });
    const r = await http("GET", "/games/vanara_speed/leaderboard?window=week");
    expect(r.status).toBe(200);
    const rows = r.j.leaderboard as { score: number; isMe: boolean }[];
    expect(rows.some((x) => x.isMe && x.score >= 4321)).toBe(true);
  });

  it("kingdom 1 progress saves, and level 1 pays its reward", async () => {
    const r = await play("vanara_play", { score: 500, level: 1, won: true });
    expect(r.j.coinsAwarded).toBe(levelCoinReward(1));
    const c = await http("POST", "/games/vanara_k1/levels/1/complete", { stars: 3, score: 500 });
    expect(c.status).toBe(200);
    expect(c.j.progress.highestLevel).toBe(1);
    expect(c.j.progress.maxLevel).toBe(1_000);
  });

  it("kingdom 2 stays closed until level 100 of kingdom 1", async () => {
    const c = await http("POST", "/games/vanara_k2/levels/1/complete", { stars: 1, score: 10 });
    expect(c.status).toBe(409);
    await pool.query(`UPDATE game_level_progress SET highest_level = 100 WHERE user_id = $1 AND game_type = 'vanara_k1'`, [u]);
    const ok = await http("POST", "/games/vanara_k2/levels/1/complete", { stars: 1, score: 10 });
    expect(ok.status).toBe(200);
  });

  it("level 1,001 (kingdom 2, level 1) pays the level 1 reward again", async () => {
    const v = `part152-k-${stamp}`;
    await pool.query(`INSERT INTO game_level_progress (user_id, game_type, highest_level) VALUES ($1, 'vanara_k2', 0)`, [v]);
    const r = await play("vanara_play", { score: 50, level: 1_001, won: true }, v);
    expect(r.j.coinsAwarded).toBe(levelCoinReward(1));
  });

  it("has its own daily limit, separate from Awaaz Uchhal", async () => {
    const d = `part152-d-${stamp}`;
    // a full day of Awaaz coins doesn't stop Vanara coins
    await pool.query(`INSERT INTO coin_transactions (user_id, amount, reason) VALUES ($1, $2, 'game_score_reward_awaaz_touch')`, [d, config.gamesReward.awaazDailyCoinLimit]);
    const first = await play("vanara_play", { score: 80, level: 1, won: true }, d);
    expect(first.j.coinsAwarded).toBe(levelCoinReward(1));
    await pool.query(`INSERT INTO coin_transactions (user_id, amount, reason) VALUES ($1, $2, 'game_score_reward_vanara_play')`, [d, config.gamesReward.vanaraDailyCoinLimit]);
    const r = await play("vanara_play", { score: 80, level: 1, won: true }, d);
    expect(r.j.coinsAwarded).toBe(0);
    expect(r.j.limitReached).toBe(true);
  });
});
