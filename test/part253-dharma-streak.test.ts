// -----------------------------------------------------------------------------
// PART 253 — Sanatana Dharma world, round 5: the gentle daily streak.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { applyActivity, EMPTY_STREAK, mondayOf, viewStreak } from "../src/services/dharmaStreak.js";

describe("Part 253 — streak rules (pure)", () => {
  it("counts each day once, uses rest days for gaps, and starts again after too many", () => {
    let s = applyActivity(EMPTY_STREAK, "2027-01-04", 2); // Monday
    expect(s.current).toBe(1);
    s = applyActivity(s, "2027-01-04", 2);
    expect(s.current).toBe(1);
    s = applyActivity(s, "2027-01-05", 2);
    expect(s.current).toBe(2);
    s = applyActivity(s, "2027-01-07", 2); // missed Wednesday: one rest day
    expect(s).toMatchObject({ current: 3, restLeft: 1 });
    expect(viewStreak(s, "2027-01-09", 2).current).toBe(3); // one missed day, one rest day left
    expect(viewStreak(s, "2027-01-10", 2).current).toBe(0); // two missed, only one left
    s = applyActivity(s, "2027-01-10", 2);
    expect(s).toMatchObject({ current: 1, best: 3 });
  });

  it("rest days refill each Monday", () => {
    expect(mondayOf("2027-01-10")).toBe("2027-01-04");
    const s = { current: 5, best: 5, lastDay: "2027-01-09", restLeft: 0, restWeek: "2027-01-04" };
    expect(viewStreak(s, "2027-01-11", 2).current).toBe(5);
    expect(applyActivity(s, "2027-01-11", 2)).toMatchObject({ current: 6, restLeft: 1, restWeek: "2027-01-11" });
  });

  it("with no rest days, a missed day starts again", () => {
    const s = applyActivity(applyActivity(EMPTY_STREAK, "2027-01-04", 0), "2027-01-06", 0);
    expect(s.current).toBe(1);
  });
});

describe("Part 253 — routes", () => {
  let server: TestServerHandle;
  const who = `part253-meera-${Date.now().toString(36)}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return (await res.json().catch(() => ({}))) as any;
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query(`DELETE FROM dharma_progress WHERE user_id LIKE 'part253-%'`).catch(() => {});
    await pool.query(`DELETE FROM dharma_streaks WHERE user_id LIKE 'part253-%'`).catch(() => {});
  });

  it("finishing something starts today's streak; starting over clears it", async () => {
    expect((await call("GET", "/dharma/progress")).progress.streak).toMatchObject({ current: 0, doneToday: false });
    const after = await call("POST", "/dharma/progress", { items: ["gita:2.47"] });
    expect(after.progress.streak).toMatchObject({ current: 1, best: 1, doneToday: true });
    expect((await call("POST", "/dharma/progress", { items: ["gita:2.48"] })).progress.streak.current).toBe(1);
    expect((await call("DELETE", "/dharma/progress")).progress.streak.current).toBe(0);
  });
});
