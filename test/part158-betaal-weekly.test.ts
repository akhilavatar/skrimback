// -----------------------------------------------------------------------------
// PART 158 — Vikram aur Betaal round 7: the weekly riddle (one try a week,
// scored by how early in the week, on the weekly board) and the second year of
// daily riddles (730 in all, a different one every day for two years).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { addDays, istDay, riddleNoFor, weekStart, weeklyChoiceOrder, weeklyNoFor, weeklyScore } from "../src/services/betaalService.js";
import { RIDDLES } from "../src/data/betaal/riddles.js";
import { WEEKLY_RIDDLES } from "../src/data/betaal/weeklyRiddles.js";
import { config } from "../src/config.js";

describe("Part 158 — Vikram aur Betaal weekly riddle and second year", () => {
  let server: TestServerHandle;
  const me = `part158-a-${Date.now().toString(36)}`;
  const http = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: me })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query(`DELETE FROM betaal_weekly_answers WHERE user_id LIKE 'part158-%'`);
    await pool.query(`DELETE FROM game_scores WHERE user_id LIKE 'part158-%'`);
    await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part158-%'`).catch(() => {});
  });

  it("has two years of daily riddles, all different, and a year of weekly ones", () => {
    expect(RIDDLES.length).toBeGreaterThanOrEqual(730);
    expect(new Set(RIDDLES.map((r) => r.q.toLowerCase())).size).toBe(RIDDLES.length);
    const start = config.gamesReward.betaalStartDate;
    expect(new Set(Array.from({ length: 730 }, (_, i) => riddleNoFor(addDays(start, i)))).size).toBe(730);
    expect(WEEKLY_RIDDLES.length).toBeGreaterThanOrEqual(52);
    for (const r of WEEKLY_RIDDLES) expect(new Set(r.a.map((x) => x.toLowerCase())).size).toBe(4);
    const weeks = new Set(Array.from({ length: 52 }, (_, i) => weeklyNoFor(addDays(weekStart(start), i * 7))));
    expect(weeks.size).toBe(52);
  });

  it("scores the weekly riddle by the day it is solved, not the minute (round 8)", () => {
    expect(weeklyScore(0)).toBe(1000);
    expect(weeklyScore(3600 * 10)).toBe(1000);
    expect(weeklyScore(3600 * 30)).toBe(900);
    expect(weeklyScore(3600 * 167)).toBe(400);
    expect(weeklyScore(3600 * 1000)).toBe(400);
  });

  it("sends the weekly riddle without the answer and takes one try", async () => {
    const t = await http("GET", "/games/betaal/week");
    expect(t.status).toBe(200);
    expect(t.j.week.answered).toBe(null);
    expect(t.j.week.riddle.choices).toHaveLength(4);
    const week = weekStart(istDay(Date.now()));
    const right = weeklyChoiceOrder(week).indexOf(0);
    const a = await http("POST", "/games/betaal/week/answer", { week, choice: right });
    expect(a.status).toBe(200);
    expect(a.j.result.answered.correct).toBe(true);
    expect(a.j.result.answered.score).toBeGreaterThanOrEqual(400);
    expect((await http("POST", "/games/betaal/week/answer", { week, choice: right })).status).toBe(409);
  });
});
