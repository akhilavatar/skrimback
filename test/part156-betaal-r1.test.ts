// -----------------------------------------------------------------------------
// PART 156 — Vikram aur Betaal round 1: the daily riddle is the same for
// everyone on an India date, the app gets four shuffled choices without the
// answer, one try a day, the streak and the weekly second chance are worked
// out on the server, coins have the game's daily limit, the daily and weekly
// riddle score types can't be started from the app, and puzzle trees open
// after puzzle 100 of the tree before.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { addDays, choiceOrder, istDay, riddleNoFor, streaks, weekStart } from "../src/services/betaalService.js";
import { betaalTreeOf } from "../src/services/gameLevelsService.js";
import { RIDDLES } from "../src/data/betaal/riddles.js";

describe("Part 156 — Vikram aur Betaal round 1", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = (n: string) => `part156-${n}-${stamp}`;
  const http = async (method: string, path: string, who: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const today = istDay(Date.now());
  const right = choiceOrder(today).indexOf(0);
  const wrong = (right + 1) % 4;

  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query(`DELETE FROM betaal_daily_answers WHERE user_id LIKE 'part156-%'`);
    await pool.query(`DELETE FROM game_scores WHERE user_id LIKE 'part156-%'`);
    await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part156-%'`).catch(() => {});
  });

  it("dates, riddle numbers and choice order are fixed for a date", () => {
    expect(istDay(Date.parse("2027-03-01T19:00:00Z"))).toBe("2027-03-02"); // 00:30 in India
    expect(weekStart("2027-03-04")).toBe("2027-03-01");
    expect(riddleNoFor("2027-01-01")).toBe(0);
    expect(riddleNoFor(addDays("2027-01-01", RIDDLES.length))).toBe(0);
    const o = choiceOrder("2027-02-14");
    expect([...o].sort()).toEqual([0, 1, 2, 3]);
    expect(choiceOrder("2027-02-14")).toEqual(o);
    const spots = new Set(Array.from({ length: 40 }, (_, i) => choiceOrder(addDays("2027-01-01", i)).indexOf(0)));
    expect(spots.size).toBe(4);
  });

  it("works out streaks, counting yesterday until today is answered", () => {
    const d = (n: number, ok = true, saved = false) => ({ day: addDays("2027-05-10", -n), correct: ok, saved });
    expect(streaks([d(1), d(2), d(3)], "2027-05-10")).toEqual({ streak: 3, best: 3 });
    expect(streaks([d(0), d(1), d(2, false, true), d(3)], "2027-05-10")).toEqual({ streak: 4, best: 4 });
    expect(streaks([d(0), d(2), d(3), d(4)], "2027-05-10")).toEqual({ streak: 1, best: 3 });
  });

  it("sends the riddle without the answer, takes one try, and pays coins for a right answer", async () => {
    const me = u("a");
    const t = await http("GET", "/games/betaal/today", me);
    expect(t.status).toBe(200);
    expect(t.j.today.day).toBe(today);
    expect(t.j.today.riddle.choices).toHaveLength(4);
    expect(t.j.today.answered).toBe(null);
    expect(JSON.stringify(t.j)).not.toContain('"answer"');
    const a = await http("POST", "/games/betaal/answer", me, { day: today, choice: right });
    expect(a.status).toBe(200);
    expect(a.j.result.answered.correct).toBe(true);
    expect(a.j.result.answered.answer).toBe(right);
    expect(a.j.result.streak).toBe(1);
    expect(a.j.result.coinsAwarded).toBeGreaterThan(0);
    expect((await http("POST", "/games/betaal/answer", me, { day: today, choice: right })).status).toBe(409);
    expect((await http("POST", "/games/betaal/answer", me, { day: addDays(today, -1), choice: right })).status).toBe(409);
  });

  it("a wrong answer uses the week's second chance once, then breaks the streak", async () => {
    const me = u("b");
    for (let i = 1; i <= 3; i++) await pool.query(`INSERT INTO betaal_daily_answers (user_id, day, riddle_no, choice, correct) VALUES ($1, $2, 0, 0, true)`, [me, addDays(today, -i)]);
    const a = await http("POST", "/games/betaal/answer", me, { day: today, choice: wrong });
    expect(a.j.result.answered.correct).toBe(false);
    expect(a.j.result.answered.saved).toBe(true);
    expect(a.j.result.streak).toBe(4);
    expect(a.j.result.secondChance).toBe(false);
    expect(a.j.result.coinsAwarded).toBe(0);
    // the same player with the second chance already used this week loses the streak
    const other = u("c");
    await pool.query(`INSERT INTO betaal_daily_answers (user_id, day, riddle_no, choice, correct) VALUES ($1, $2, 0, 0, true)`, [other, addDays(today, -1)]);
    await pool.query(`INSERT INTO betaal_daily_answers (user_id, day, riddle_no, choice, correct, saved) VALUES ($1, $2, 0, 1, false, true)`, [other, weekStart(today) === today ? addDays(today, -20) : weekStart(today)]);
    const b = await http("POST", "/games/betaal/answer", other, { day: today, choice: wrong });
    expect(b.j.result.answered.saved).toBe(weekStart(today) === today);
  });

  it("the daily and weekly riddles can't be started from the app; puzzle trees open in order", async () => {
    expect((await http("POST", "/games/betaal_daily/start", u("d"))).status).toBe(400);
    expect((await http("POST", "/games/betaal_weekly/start", u("d"))).status).toBe(400);
    expect((await http("POST", "/games/betaal_puzzle/start", u("d"))).status).toBe(201);
    expect(betaalTreeOf(1_001)).toEqual({ progressId: "betaal_t2", tree: 2, localLevel: 1 });
    expect((await http("POST", "/games/betaal_t2/levels/1/complete", u("d"), { stars: 3, score: 100 })).status).toBe(409);
  });
});
