// -----------------------------------------------------------------------------
// PART 210 — Kheti Duniya round 1: the farming world is one save (kheti_world,
// level 1, up to 40,000 characters), a passed lesson check (kheti_learn) pays
// a few coins with its own daily limit, and the lessons route says which
// lessons an agriculture expert has checked.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { config } from "../src/config.js";

describe("Part 210 — Kheti Duniya round 1", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const me = `part210-me-${stamp}`;
  const http = async (method: string, path: string, body: unknown, who = me) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const learn = async (score: number, who = me) => {
    const s = await http("POST", "/games/kheti_learn/start", {}, who);
    expect(s.status).toBe(201);
    return http("POST", "/games/kheti_learn/submit-score", { sessionToken: s.j.session.sessionToken, score }, who);
  };

  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query(`DELETE FROM game_level_saves WHERE user_id LIKE 'part210-%'`).catch(() => {});
    await pool.query(`DELETE FROM game_scores WHERE user_id LIKE 'part210-%'`).catch(() => {});
    await pool.query(`DELETE FROM game_sessions WHERE user_id LIKE 'part210-%'`).catch(() => {});
    await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part210-%'`).catch(() => {});
  });

  it("keeps the world as one save, bigger than a level save", async () => {
    const big = { s: { plot: "x".repeat(20_000) }, at: Date.now() };
    const put = await http("PUT", "/games/kheti_world/levels/save", { level: 1, state: big });
    expect(put.status).toBe(200);
    const got = await http("GET", "/games/kheti_world/levels/save", undefined);
    expect(got.j.save.state.s.plot.length).toBe(20_000);
    const tooBig = await http("PUT", "/games/kheti_world/levels/save", { level: 1, state: { s: "x".repeat(41_000) } });
    expect(tooBig.status).toBe(413);
    const level2 = await http("PUT", "/games/kheti_world/levels/save", { level: 2, state: big });
    expect(level2.status).toBe(400);
  });

  it("pays a few coins for a passed lesson check", async () => {
    const r = await learn(4);
    expect(r.status).toBe(200);
    expect(r.j.coinsAwarded).toBe(4 * config.gamesReward.coinsPerPoint);
  });

  it("has its own daily limit", async () => {
    const d = `part210-d-${stamp}`;
    await pool.query(`INSERT INTO coin_transactions (user_id, amount, reason) VALUES ($1, $2, 'game_score_reward_kheti_learn')`, [d, config.gamesReward.khetiDailyCoinLimit]);
    const r = await learn(4, d);
    expect(r.j.coinsAwarded).toBe(0);
    expect(r.j.limitReached).toBe(true);
  });

  it("says which lessons may show", async () => {
    const r = await http("GET", "/games/kheti/lessons", undefined);
    expect(r.status).toBe(200);
    expect(Array.isArray(r.j.checked)).toBe(true);
    expect(typeof r.j.showDrafts).toBe("boolean");
  });
});
