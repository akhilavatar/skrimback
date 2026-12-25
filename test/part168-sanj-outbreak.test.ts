// -----------------------------------------------------------------------------
// PART 168 — Sanjeevani round 6: the daily outbreak. The server replays the
// presses a player recorded with the same rules as the app, keeps the best
// won run of the outbreak day (new at 6 AM IST), writes the board score
// itself (the app can't submit sanj_daily scores) and pays coins for the
// first win of the day.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { newState, step } from "../src/data/sanj/engine.js";
import { Bot, check } from "../src/data/sanj/solver.js";
import { MADE_REGIONS } from "../src/data/sanj/levels.js";
import { encode, fromCode, outbreakDay, outbreakFor, quantize, replay } from "../src/data/sanj/outbreak.js";

/** Plays the day's outbreak with the checker bot, recording its presses. */
function botRun(day: string): { inputs: string; won: boolean } {
  const l = outbreakFor(day, MADE_REGIONS), s = newState(l), bot = new Bot(l), codes: number[] = [];
  while (s.status === "playing") { const c = quantize(bot.input(s)); codes.push(c); step(s, l, fromCode(c)); s.events.length = 0; }
  return { inputs: encode(codes), won: s.status === "won" };
}

describe("Part 168 — Sanjeevani daily outbreak", () => {
  let server: TestServerHandle;
  const me = `part168-a-${Date.now().toString(36)}`;
  const http = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: me })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query(`DELETE FROM sanj_outbreak_daily WHERE user_id LIKE 'part168-%'`);
    await pool.query(`DELETE FROM game_scores WHERE user_id LIKE 'part168-%'`);
    await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part168-%'`).catch(() => {});
  });

  it("makes the same winnable mission for a day; the day changes at 6 AM IST", () => {
    for (const day of ["2027-01-01", "2027-03-08"]) {
      expect(JSON.stringify(outbreakFor(day, 1))).toBe(JSON.stringify(outbreakFor(day, 1)));
      expect(check(outbreakFor(day, 1)).ok).toBe(true);
    }
    expect(outbreakDay(Date.UTC(2027, 0, 5, 0, 29))).toBe("2027-01-04");
    expect(outbreakDay(Date.UTC(2027, 0, 5, 0, 31))).toBe("2027-01-05");
  });

  it("replays a recorded run, keeps the best and writes the board row itself", async () => {
    const day = outbreakDay(Date.now());
    const run = botRun(day);
    expect(run.won).toBe(true);
    expect((await http("POST", "/games/sanj/outbreak", { day, inputs: "1.0" })).j.result.won).toBe(false);
    const a = await http("POST", "/games/sanj/outbreak", { day, inputs: run.inputs });
    expect(a.status).toBe(200);
    expect(a.j.result.won).toBe(true);
    expect(a.j.result.improved).toBe(true);
    expect(a.j.result.mine.score).toBe(replay(outbreakFor(day, MADE_REGIONS), run.inputs.split(",").flatMap((p) => { const [n, c] = p.split("."); return Array(parseInt(n, 36)).fill(parseInt(c, 36)); })).score);
    expect(a.j.result.rank).toBe(1);
    const b = await http("POST", "/games/sanj/outbreak", { day, inputs: run.inputs });
    expect(b.j.result.improved).toBe(false);
    expect(b.j.result.coinsAwarded).toBe(0);
    expect(b.j.result.mine.tries).toBe(3);
    const rows = await pool.query(`SELECT score FROM game_scores WHERE user_id = $1 AND game_type = 'sanj_daily'`, [me]);
    expect(rows.rows.length).toBe(1);
  });

  it("refuses an old day, a broken recording, and a score sent by the app itself", async () => {
    expect((await http("POST", "/games/sanj/outbreak", { day: "2020-01-01", inputs: "1.0" })).status).toBe(409);
    expect((await http("POST", "/games/sanj/outbreak", { day: outbreakDay(Date.now()), inputs: "zz.zzzz" })).status).toBe(400);
    expect((await http("POST", "/games/sanj_daily/start", {})).status).toBeGreaterThanOrEqual(400);
  });
});
