// -----------------------------------------------------------------------------
// PART 219 — Skrim Rail live-map round 8: Station Khoj, with two accounts.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { addDays, istDate, istMidnightMs } from "../src/data/rail/time.js";
import { seedRailDemoNetwork } from "../src/services/rail/demoNetwork.js";
import { guessStation, todaysGame } from "../src/services/rail/stationGameService.js";
import { clearDemoNetwork } from "./helpers/railDemoNetwork.js";

describe("Part 219 — Station Khoj", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [a, b, c] = ["a", "b", "c"].map((x) => `part219-${x}-${stamp}`);
  const http = async (user: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: user })}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const today = istDate(Date.now());
  const wrong = ["SKDEL", "SKMUM", "SKKOL", "SKMAS", "SKBLR", "SKHYB"];
  beforeAll(async () => {
    server = await getTestServer();
    await seedRailDemoNetwork(pool);
    // today's answer, fixed so the test knows it
    await pool.query(`INSERT INTO rail_station_puzzles (day, station_code) VALUES ($1, 'SKNLR') ON CONFLICT (day) DO UPDATE SET station_code = 'SKNLR'`, [today]);
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM rail_station_plays WHERE user_id LIKE 'part219-%'`);
    await pool.query(`DELETE FROM rail_station_puzzles WHERE day >= $1`, [today]);
    await clearDemoNetwork();
  });

  it("starts with one clue and never gives the answer away", async () => {
    const r = await http(a, "GET", "/rail/station-game");
    expect(r.status).toBe(200);
    expect(r.j.game.clues).toHaveLength(1);
    expect(r.j.game.clues[0]).toMatchObject({ kind: "trains", side: "south" });
    expect(r.j.game).toMatchObject({ guesses: [], over: false, answer: null });
    expect(JSON.stringify(r.j)).not.toMatch(/Nellore|SKNLR/);
  });

  it("a wrong guess gives distance, direction and the next clue; the right one ends the game", async () => {
    const w = await http(a, "POST", "/rail/station-game/guess", { day: today, code: "SKMAS" });
    expect(w.j.game.guesses[0]).toMatchObject({ name: "Chennai", right: false, heading: "N" });
    expect(w.j.game.guesses[0].km).toBeGreaterThan(130);
    expect(w.j.game.guesses[0].km).toBeLessThan(180);
    expect(w.j.game.clues).toHaveLength(2);
    expect(w.j.game.answer).toBeNull();
    expect((await http(a, "POST", "/rail/station-game/guess", { day: today, code: "SKMAS" })).j.reason).toBe("again");
    const ok = await http(a, "POST", "/rail/station-game/guess", { day: today, code: "SKNLR" });
    expect(ok.j.game).toMatchObject({ over: true, solved: true, answer: { name: "Nellore" }, stats: { played: 1, solved: 1, streak: 1, best: 1 } });
    expect(ok.j.game.clues).toHaveLength(5);
    expect((await http(a, "POST", "/rail/station-game/guess", { day: today, code: "SKDEL" })).status).toBe(409);
  });

  it("another account has its own game, and five wrong guesses end it", async () => {
    expect((await http(b, "GET", "/rail/station-game")).j.game.guesses).toEqual([]);
    let last: any;
    for (const code of wrong.slice(0, 5)) last = await http(b, "POST", "/rail/station-game/guess", { day: today, code });
    expect(last.j.game).toMatchObject({ over: true, solved: false, answer: { name: "Nellore" }, stats: { played: 1, solved: 0, streak: 0 } });
    expect((await http(b, "POST", "/rail/station-game/guess", { day: today, code: wrong[5] })).status).toBe(409);
  });

  it("many taps at once never give more than five guesses", async () => {
    await Promise.all(wrong.map((code) => guessStation(c, today, code)));
    expect((await todaysGame(c))!.guesses).toHaveLength(5);
  });

  it("refuses unknown stations and yesterday's puzzle", async () => {
    expect((await http(c, "POST", "/rail/station-game/guess", { day: today, code: "ZZZZ" })).status).toBe(400);
    expect((await http(c, "POST", "/rail/station-game/guess", { day: addDays(today, -1), code: "SKDEL" })).status).toBe(409);
  });

  it("gives a different station on different days, the same one all day, and counts a streak", async () => {
    const days = [1, 2, 3, 4, 5, 6].map((d) => istMidnightMs(addDays(today, d)) + 3_600_000);
    const codes: string[] = [];
    for (const at of days) {
      const day = istDate(at);
      await todaysGame(a, at);
      const p = await pool.query(`SELECT station_code FROM rail_station_puzzles WHERE day = $1`, [day]);
      codes.push(p.rows[0].station_code);
      const g = await guessStation(a, day, p.rows[0].station_code, at);
      expect(g.ok && g.game.stats.streak).toBe(codes.length + 1);
    }
    expect(new Set(codes).size).toBe(codes.length);
    const late = await todaysGame(a, days[5] + 3 * 86_400_000);
    expect(late!.stats).toMatchObject({ streak: 0, best: 7 });
  });

  it("'delete my data' removes the games", async () => {
    expect((await http(b, "GET", "/rail/me")).j.data.games).toBe(1);
    expect((await http(b, "DELETE", "/rail/me", { confirm: "DELETE" })).j.deleted.games).toBe(1);
  });
});
