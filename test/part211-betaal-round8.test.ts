// -----------------------------------------------------------------------------
// PART 211 — Vikram aur Betaal round 8: all 730 daily riddles in four Indian
// languages, about 100 number riddles swapped for word riddles, "62% got this
// right" after you answer, and the friends' streak board.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { choiceOrder, istDay, statsOf } from "../src/services/betaalService.js";
import { RIDDLES } from "../src/data/betaal/riddles.js";
import { RIDDLES_I18N } from "../src/data/betaal/riddlesI18n.js";

describe("Part 211 — Vikram aur Betaal round 8", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = (n: string) => `part211-${n}-${stamp}`;
  const http = async (method: string, path: string, who: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query(`DELETE FROM betaal_daily_answers WHERE user_id LIKE 'part211-%'`);
    await pool.query(`DELETE FROM game_scores WHERE user_id LIKE 'part211-%'`);
    await pool.query(`DELETE FROM follows WHERE follower_id LIKE 'part211-%'`).catch(() => {});
    await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part211-%'`).catch(() => {});
  });

  it("has every daily riddle in Hindi, Telugu, Tamil and Kannada", () => {
    for (const lang of ["hi", "te", "ta", "kn"] as const) {
      expect(Object.keys(RIDDLES_I18N[lang])).toHaveLength(RIDDLES.length);
      for (const r of Object.values(RIDDLES_I18N[lang])) { expect(r.a).toHaveLength(4); expect(new Set(r.a).size).toBe(4); }
    }
  });

  it("has fewer plain number riddles than before (about 100 were swapped for word riddles)", () => {
    const numeric = RIDDLES.filter((r) => /\d/.test(r.a[0]) && /^[\d₹.,:/ ]+(\s*[a-zA-Z]+)?$/.test(r.a[0])).length;
    expect(numeric).toBeLessThan(130);
  });

  it("shows the share who got tonight's riddle right only once 20 have answered", () => {
    expect(statsOf(5, 4)).toEqual({ total: 5, rightPct: null });
    expect(statsOf(50, 31)).toEqual({ total: 50, rightPct: 62 });
  });

  it("sends tonight's stats after you answer, and lists your streak on the friends board", async () => {
    const right = choiceOrder(istDay(Date.now())).indexOf(0);
    const before = await http("GET", "/games/betaal/today?lang=hi", u("a"));
    expect(before.j.today.stats).toBe(null);
    expect(before.j.today.riddle.lang).toBe("hi");
    const a = await http("POST", "/games/betaal/answer", u("a"), { day: before.j.today.day, choice: right, lang: "hi" });
    expect(a.status).toBe(200);
    expect(a.j.result.stats.total).toBeGreaterThanOrEqual(1);
    const f = await http("GET", "/games/betaal/friends", u("a"));
    expect(f.status).toBe(200);
    expect(f.j.result.find((r: any) => r.isMe)?.streak).toBe(1);
    const other = await http("GET", "/games/betaal/friends", u("b"));
    expect(other.j.result.some((r: any) => r.streak === 1 && r.isMe)).toBe(false);
  });
});
