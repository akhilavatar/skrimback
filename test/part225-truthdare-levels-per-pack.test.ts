// -----------------------------------------------------------------------------
// PART 225 — Truth or Dare levels per pack (Jan 2027): each solo question pack
// keeps its own level progress (truthdare = Fun + Family, the original row;
// truthdare_fun / _friends / _family / _couples), a level's coins are paid in
// every pack, and the Couples levels are 18+ only (progress, saves and coins).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { levelCoinReward } from "../src/services/gamesService.js";
import { truthdarePackProgressId } from "../src/services/gameLevelsService.js";

describe("Part 225 — Truth or Dare levels per pack", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const adult = `part225-a-${stamp}`, teen = `part225-t-${stamp}`;
  const http = async (method: string, path: string, body?: unknown, who = adult) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const play = async (body: Record<string, unknown>, who = adult) => {
    const s = await http("POST", "/games/truthdare/start", {}, who);
    expect(s.status).toBe(201);
    return http("POST", "/games/truthdare/submit-score", { sessionToken: s.j.session.sessionToken, ...body }, who);
  };

  beforeAll(async () => {
    server = await getTestServer();
    await pool.query(`INSERT INTO users (user_id, date_of_birth) VALUES ($1, current_date - interval '25 years'), ($2, current_date - interval '16 years')
                      ON CONFLICT (user_id) DO UPDATE SET date_of_birth = EXCLUDED.date_of_birth`, [adult, teen]);
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM game_level_progress WHERE user_id LIKE 'part225-%'`);
    await pool.query(`DELETE FROM game_level_saves WHERE user_id LIKE 'part225-%'`).catch(() => {});
    await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part225-%'`).catch(() => {});
  });

  it("maps each pack to its own progress id (Fun + Family keeps the original)", () => {
    expect(truthdarePackProgressId(undefined)).toBe("truthdare");
    expect(truthdarePackProgressId("mixed")).toBe("truthdare");
    expect(truthdarePackProgressId("fun")).toBe("truthdare_fun");
    expect(truthdarePackProgressId("couples")).toBe("truthdare_couples");
  });

  it("each pack keeps its own progress", async () => {
    expect((await http("POST", "/games/truthdare/levels/1/complete", { stars: 3, score: 300 })).j.progress.highestLevel).toBe(1);
    expect((await http("POST", "/games/truthdare/levels/2/complete", { stars: 2, score: 300 })).j.progress.highestLevel).toBe(2);
    const fun = await http("GET", "/games/truthdare_fun/levels");
    expect(fun.status).toBe(200);
    expect(fun.j.progress.highestLevel).toBe(0);
    // can't skip ahead in a pack just because another pack is further on
    expect((await http("POST", "/games/truthdare_fun/levels/3/complete", { stars: 1, score: 10 })).status).toBe(409);
    expect((await http("POST", "/games/truthdare_fun/levels/1/complete", { stars: 1, score: 10 })).j.progress.highestLevel).toBe(1);
    expect((await http("GET", "/games/truthdare/levels")).j.progress.highestLevel).toBe(2);
  });

  it("a level's coins are paid in every pack, and follow that pack's progress", async () => {
    const mixed = await play({ score: 200, level: 1, won: true });
    expect(mixed.j.coinsAwarded).toBe(levelCoinReward(1));
    const friends = await play({ score: 200, level: 1, won: true, pack: "friends" });
    expect(friends.j.coinsAwarded).toBe(levelCoinReward(1));
    // level 3 is open in Fun + Family (cleared 2) but not in Friends (cleared 0)
    expect((await play({ score: 200, level: 3, won: true })).j.coinsAwarded).toBe(levelCoinReward(3));
    expect((await play({ score: 200, level: 3, won: true, pack: "friends" })).j.coinsAwarded).toBe(0);
  });

  it("refuses an unknown pack", async () => {
    const s = await http("POST", "/games/truthdare/start", {});
    const r = await http("POST", "/games/truthdare/submit-score", { sessionToken: s.j.session.sessionToken, score: 10, level: 1, won: true, pack: "spicy" });
    expect(r.status).toBe(400);
  });

  it("the Couples levels are 18+ only", async () => {
    expect((await http("POST", "/games/truthdare_couples/levels/1/complete", { stars: 3, score: 100 }, teen)).status).toBe(403);
    expect((await http("PUT", "/games/truthdare_couples/levels/save", { level: 1, state: { s: {}, at: 1 } }, teen)).status).toBe(403);
    expect((await play({ score: 200, level: 1, won: true, pack: "couples" }, teen)).j.coinsAwarded).toBe(0);
    expect((await http("POST", "/games/truthdare_couples/levels/1/complete", { stars: 3, score: 100 })).status).toBe(200);
    expect((await play({ score: 200, level: 1, won: true, pack: "couples" })).j.coinsAwarded).toBe(levelCoinReward(1));
  });
});
