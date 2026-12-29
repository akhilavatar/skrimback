// -----------------------------------------------------------------------------
// PART 212 — Vikram aur Betaal round 10: the nightly "Betaal is waiting"
// reminder is off unless the player turns it on, goes out once a night after
// their hour, and not at all once they've answered tonight's riddle.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { istHour, runBetaalReminders } from "../src/jobs/betaalReminderJob.js";
import { istDay } from "../src/services/betaalService.js";

describe("Part 212 — Vikram aur Betaal reminder", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = (n: string) => `part212-${n}-${stamp}`;
  const http = async (method: string, path: string, who: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const sentTo = async (who: string) => Number((await pool.query(`SELECT COUNT(*) AS n FROM notifications WHERE recipient_user_id = $1 AND type = 'betaal_waiting'`, [who])).rows[0].n);
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query(`DELETE FROM betaal_reminders WHERE user_id LIKE 'part212-%'`);
    await pool.query(`DELETE FROM betaal_daily_answers WHERE user_id LIKE 'part212-%'`);
    await pool.query(`DELETE FROM notifications WHERE recipient_user_id LIKE 'part212-%'`);
  });

  it("reads the India hour", () => {
    expect(istHour(Date.parse("2027-03-01T15:30:00Z"))).toBe(21);
  });

  it("is off by default and can be turned on", async () => {
    expect((await http("GET", "/games/betaal/reminder", u("a"))).j.result).toEqual({ enabled: false, hour: 21 });
    expect((await http("PUT", "/games/betaal/reminder", u("a"), { enabled: true, hour: 0 })).status).toBe(200);
    expect((await http("PUT", "/games/betaal/reminder", u("a"), { enabled: true, hour: 24 })).status).toBe(400);
  });

  it("sends once a night, and never to someone who already answered or never turned it on", async () => {
    await http("PUT", "/games/betaal/reminder", u("b"), { enabled: true, hour: 0 });
    await pool.query(`INSERT INTO betaal_daily_answers (user_id, day, riddle_no, choice, correct) VALUES ($1, $2, 0, 0, true)`, [u("b"), istDay(Date.now())]);
    await runBetaalReminders();
    await runBetaalReminders();
    expect(await sentTo(u("a"))).toBe(1);
    expect(await sentTo(u("b"))).toBe(0);
    expect(await sentTo(u("c"))).toBe(0);
  });
});
