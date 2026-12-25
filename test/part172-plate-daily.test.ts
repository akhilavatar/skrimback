// -----------------------------------------------------------------------------
// PART 172 — Shaadi Plate Stack round 3: the daily plate. The server replays
// the taps a player recorded with the same rules as the app, keeps the best
// won run of the day (new at 6 AM IST), writes the board score itself (the
// app can't submit plate_daily scores) and pays coins for the first win of
// the day.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { config } from "../src/config.js";
import { WEDDINGS_MADE } from "../src/data/plate/made.js";
import { dailyPlate, encode, plateDay } from "../src/data/plate/daily.js";
import { carefulInputs, result } from "../src/data/plate/sim.js";

describe("Part 172 — Shaadi Plate Stack daily plate", () => {
  let server: TestServerHandle;
  const me = `part172-a-${Date.now().toString(36)}`;
  const http = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: me })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query(`DELETE FROM replay_daily WHERE user_id LIKE 'part172-%'`);
    await pool.query(`DELETE FROM game_scores WHERE user_id LIKE 'part172-%'`);
    await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part172-%'`).catch(() => {});
  });

  it("makes the same plate for a day, and the careful player can finish 30 days of them", () => {
    expect(plateDay(Date.parse("2027-01-02T00:29:00Z"))).toBe("2027-01-01");
    for (let i = 0; i < 30; i++) {
      const day = new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10);
      const p = dailyPlate(day, WEDDINGS_MADE);
      expect(JSON.stringify(dailyPlate(day, WEDDINGS_MADE))).toBe(JSON.stringify(p));
      expect(result(p, carefulInputs(p).state).won).toBe(true);
    }
  });

  it("checks a won run, pays coins once, keeps only a better run and writes the board row", async () => {
    const day = plateDay(Date.now());
    const p = dailyPlate(day, WEDDINGS_MADE);
    const run = carefulInputs(p);
    const want = result(p, run.state).score;
    const first = await http("POST", "/games/plate/daily", { day, inputs: encode(run.inputs) });
    expect(first.status).toBe(200);
    expect(first.j.result.won).toBe(true);
    expect(first.j.result.score).toBe(want);
    expect(first.j.result.coinsAwarded).toBe(config.gamesReward.plateDailyPlateCoins);
    const again = await http("POST", "/games/plate/daily", { day, inputs: encode(run.inputs) });
    expect(again.j.result.coinsAwarded).toBe(0);
    expect(again.j.result.improved).toBe(false);
    expect(again.j.result.mine.tries).toBe(2);
    const rows = await pool.query(`SELECT score FROM game_scores WHERE user_id = $1 AND game_type = 'plate_daily'`, [me]);
    expect(rows.rows.length).toBe(1);
    const today = await http("GET", "/games/plate/daily/today");
    expect(today.j.today.mine.score).toBe(want);
    expect(today.j.today.rank).toBe(1);
  });

  it("no taps is a try, not a win; a broken recording, an old day or an unknown game is refused", async () => {
    const day = plateDay(Date.now());
    const empty = await http("POST", "/games/plate/daily", { day, inputs: "" });
    expect(empty.j.result.won).toBe(false);
    expect((await http("POST", "/games/plate/daily", { day, inputs: "5.d,3.d" })).status).toBe(400);
    expect((await http("POST", "/games/plate/daily", { day: "2020-01-01", inputs: "" })).status).toBe(409);
    expect((await http("GET", "/games/chess/daily/today")).status).toBe(404);
  });
});
