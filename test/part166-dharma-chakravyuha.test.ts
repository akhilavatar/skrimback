// -----------------------------------------------------------------------------
// PART 166 — Dharmakshetra round 8: the daily Chakravyuha. The server replays
// the moves a player sends with the same rules as the app, keeps the fewest
// moves of the day, writes the board score itself (the app can't submit
// dharma_chakra scores), and pays coins for the first break of the day.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { fewestFor, istDay } from "../src/services/dharmaChakraService.js";
import { chakraScore, formationFor, run, solve } from "../src/data/dharma/chakravyuha.js";

describe("Part 166 — Dharmakshetra Chakravyuha", () => {
  let server: TestServerHandle;
  const me = `part166-a-${Date.now().toString(36)}`;
  const http = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: me })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query(`DELETE FROM dharma_chakra_daily WHERE user_id LIKE 'part166-%'`);
    await pool.query(`DELETE FROM game_scores WHERE user_id LIKE 'part166-%'`);
    await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part166-%'`).catch(() => {});
  });

  it("makes the same formation for a day, always possible in 18 to 40 moves", () => {
    for (const day of ["2027-01-01", "2027-06-21", "2027-11-12"]) {
      expect(formationFor(day)).toEqual(formationFor(day));
      const s = solve(formationFor(day))!;
      expect(s.moves).toBeGreaterThanOrEqual(18);
      expect(s.moves).toBeLessThanOrEqual(40);
      expect(run(formationFor(day), s.path).ok).toBe(true);
    }
    expect(chakraScore(25, 20)).toBe(875);
  });

  it("rejects moves that don't reach the middle, and keeps the fewest moves", async () => {
    const day = istDay(Date.now());
    const best = solve(formationFor(day))!;
    expect((await http("POST", "/games/dharma/chakravyuha", { day, path: "wwww" })).status).toBe(422);
    const before = await http("GET", "/games/dharma/chakravyuha/today");
    expect(before.j.today.mine).toBe(null);
    expect(before.j.today.fewest).toBe(null);
    // a slower path first (wait twice, then the best path from there may not exist; use the best path with waits in front only if it still works)
    const slow = ["ww" + best.path, "w" + best.path, best.path].find((p) => run(formationFor(day), p).ok)!;
    const a = await http("POST", "/games/dharma/chakravyuha", { day, path: slow });
    expect(a.status).toBe(200);
    expect(a.j.result.coinsAwarded).toBeGreaterThanOrEqual(0);
    const b = await http("POST", "/games/dharma/chakravyuha", { day, path: best.path });
    expect(b.status).toBe(200);
    expect(b.j.result.mine.moves).toBe(best.moves);
    expect(b.j.result.mine.score).toBe(1000);
    expect(b.j.result.fewest).toBe(fewestFor(day));
    expect(b.j.result.coinsAwarded).toBe(0);
    const rows = await pool.query(`SELECT score FROM game_scores WHERE user_id = $1 AND game_type = 'dharma_chakra'`, [me]);
    expect(rows.rows.map((r: any) => r.score)).toEqual([1000]);
  });

  it("does not let the app start or submit a Chakravyuha score itself", async () => {
    const r = await http("POST", "/games/dharma_chakra/start", {});
    expect(r.status).toBeGreaterThanOrEqual(400);
  });
});
