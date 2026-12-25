// -----------------------------------------------------------------------------
// PART 178 — Gaadi Park Karo round 3: the daily spot. The server replays the
// moves (gear, gas, brake, the wheel) a player recorded with the same rules as the app (a copy
// in src/data/park/, the shared car code src/data/road/car.ts and the arcade
// kit's src/data/arcade/), keeps the best
// won run of the day (new at 6 AM IST), writes the board score itself (the
// app can't submit park_daily scores) and pays coins for the first win of
// the day.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { config } from "../src/config.js";
import { PLACES_MADE } from "../src/data/park/made.js";
import { dailySpot } from "../src/data/park/daily.js";
import { carefulInputs, result } from "../src/data/park/sim.js";
import { arcadeDay } from "../src/data/arcade/days.js";
import { encodeInputs } from "../src/data/arcade/inputs.js";

describe("Part 178 — Gaadi Park Karo daily spot", () => {
  let server: TestServerHandle;
  const me = `part178-a-${Date.now().toString(36)}`;
  const http = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: me })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query(`DELETE FROM replay_daily WHERE user_id LIKE 'part178-%'`);
    await pool.query(`DELETE FROM game_scores WHERE user_id LIKE 'part178-%'`);
    await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part178-%'`).catch(() => {});
  });

  it("makes the same spot for a day, and the careful driver wins 5 days of them", () => {
    for (let i = 0; i < 5; i++) {
      const day = new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10);
      const l = dailySpot(day, PLACES_MADE);
      expect(JSON.stringify(dailySpot(day, PLACES_MADE))).toBe(JSON.stringify(l));
      expect(result(l, carefulInputs(l).state).won).toBe(true);
    }
  });

  it("checks a won run, pays coins once, keeps only a better run and writes the board row", async () => {
    const day = arcadeDay(Date.now());
    const l = dailySpot(day, PLACES_MADE);
    const run = carefulInputs(l);
    const want = result(l, run.state).score;
    const first = await http("POST", "/games/park/daily", { day, inputs: encodeInputs(run.inputs) });
    expect(first.status).toBe(200);
    expect(first.j.result.won).toBe(true);
    expect(first.j.result.score).toBe(want);
    expect(first.j.result.coinsAwarded).toBe(config.gamesReward.parkDailySpotCoins);
    const again = await http("POST", "/games/park/daily", { day, inputs: encodeInputs(run.inputs) });
    expect(again.j.result.coinsAwarded).toBe(0);
    expect(again.j.result.improved).toBe(false);
    const rows = await pool.query(`SELECT score FROM game_scores WHERE user_id = $1 AND game_type = 'park_daily'`, [me]);
    expect(rows.rows.length).toBe(1);
    expect((await http("GET", "/games/park/daily/today")).j.today.mine.score).toBe(want);
  });

  it("never moving is a try, not a win; a broken recording is refused", async () => {
    const day = arcadeDay(Date.now());
    expect((await http("POST", "/games/park/daily", { day, inputs: "" })).j.result.won).toBe(false);
    expect((await http("POST", "/games/park/daily", { day, inputs: "5.g,3.b" })).status).toBe(400);
    expect((await http("POST", "/games/park/daily", { day, inputs: "5.x" })).status).toBe(400);
  });
});
