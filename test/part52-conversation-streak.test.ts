// -----------------------------------------------------------------------------
// PART 52 — 1:1 chat streak read (GET /conversations/:id/streak): additive
// lastActivityDate/doneToday fields, and a broken streak reads 0 instead of
// its stale stored count. Dates are India dates, same basis as recording.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { recordConversationActivity } from "../src/services/conversationStreakService.js";

const indiaDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const daysAgo = (n: number) => indiaDate(new Date(Date.now() - n * 86_400_000));

describe("Part 52 — conversation streak read", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [a, b, c] = ["a", "b", "c"].map((n) => `part52-${n}-${stamp}`);
  const dm = [a, b].sort();
  const dmId = `dm-${dm[0]}:${dm[1]}`;
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const setStreak = (current: number, best: number, last: string) =>
    pool.query(
      `INSERT INTO conversation_streaks (conversation_id, current_streak_days, last_activity_date, best_streak_days, updated_at)
       VALUES ($1, $2, $3::date, $4, now())
       ON CONFLICT (conversation_id) DO UPDATE SET current_streak_days = $2, last_activity_date = $3::date, best_streak_days = $4`,
      [dmId, current, last, best],
    );

  beforeAll(async () => {
    server = await getTestServer();
    for (const [u, name] of [[a, "alpha"], [b, "bravo"]] as const) {
      await http("PATCH", "/users/me", u, { username: `p52${name}${stamp}`.slice(0, 30), displayName: name });
    }
    await http("POST", `/follows/${b}`, a);
    await http("POST", `/follows/${a}`, b);
    expect((await http("POST", "/conversations", a, { participantUserId: b })).status).toBeLessThan(300);
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM conversation_streaks WHERE conversation_id = $1`, [dmId]);
    await pool.query(`DELETE FROM conversation_activity_log WHERE conversation_id = $1`, [dmId]);
    await pool.query(`DELETE FROM conversations WHERE conversation_id = $1`, [dmId]);
    await pool.query(`DELETE FROM follows WHERE follower_id LIKE 'part52-%'`);
  });

  it("no mutual activity yet: all zero, no date, not done", async () => {
    const r = await http("GET", `/conversations/${dmId}/streak`, a);
    expect(r.status).toBe(200);
    expect(r.j).toMatchObject({ success: true, currentStreakDays: 0, bestStreakDays: 0, isAtRisk: false, lastActivityDate: null, doneToday: false });
  });

  it("both active today: 1-day streak, doneToday, lastActivityDate = today", async () => {
    await recordConversationActivity(dmId, a);
    expect((await http("GET", `/conversations/${dmId}/streak`, a)).j.doneToday).toBe(false); // only one side so far
    await recordConversationActivity(dmId, b);
    const r = await http("GET", `/conversations/${dmId}/streak`, b);
    expect(r.j).toMatchObject({ currentStreakDays: 1, bestStreakDays: 1, isAtRisk: false, lastActivityDate: daysAgo(0), doneToday: true });
  });

  it("last mutual day was yesterday: count kept, at risk, not done today", async () => {
    await setStreak(4, 6, daysAgo(1));
    const r = await http("GET", `/conversations/${dmId}/streak`, a);
    expect(r.j).toMatchObject({ currentStreakDays: 4, bestStreakDays: 6, isAtRisk: true, lastActivityDate: daysAgo(1), doneToday: false });
  });

  it("last mutual day older than yesterday: broken streak reads 0, best kept", async () => {
    await setStreak(4, 6, daysAgo(3));
    const r = await http("GET", `/conversations/${dmId}/streak`, a);
    expect(r.j).toMatchObject({ currentStreakDays: 0, bestStreakDays: 6, isAtRisk: false, lastActivityDate: daysAgo(3), doneToday: false });
  });

  it("non-members still get 403", async () => {
    expect((await http("GET", `/conversations/${dmId}/streak`, c)).status).toBe(403);
  });
});
