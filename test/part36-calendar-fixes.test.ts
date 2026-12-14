// -----------------------------------------------------------------------------
// PART 36 — Social Calendar fixes: India time for "today", reminders sent
// once (before + on the day), in-app-only when push is off, nothing before
// the reminder hour, and the linked account's real name on every phone.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { runDailyReminderCheck } from "../src/jobs/calendarReminderJob.js";
import { calendarToday, computeDaysUntilNext } from "../src/services/calendarService.js";

describe("Part 36 — Social Calendar fixes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [a, b] = ["a", "b"].map((n) => `part36-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  // 10:00 IST on 15 Nov 2026 = 04:30 UTC
  const tenAmIst = new Date("2026-11-15T04:30:00Z");
  const reminders = async () =>
    (await pool.query(`SELECT metadata FROM notifications WHERE recipient_user_id = $1 AND type = 'calendar_reminder' ORDER BY created_at`, [a])).rows.map((r) => r.metadata);

  beforeAll(async () => {
    server = await getTestServer();
    await http("PATCH", "/users/me", b, { username: `p36bravo${stamp}`.slice(0, 30), displayName: "Bravo" });
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM calendar_events WHERE owner_user_id LIKE 'part36-%'`);
    await pool.query(`DELETE FROM notifications WHERE recipient_user_id LIKE 'part36-%'`);
  });

  it("'today' is the India date, not UTC (00:30 IST is already the next day)", () => {
    const halfPastMidnightIst = new Date("2026-11-14T19:00:00Z"); // 15 Nov 00:30 IST
    expect(calendarToday(halfPastMidnightIst).toISOString().slice(0, 10)).toBe("2026-11-15");
    expect(computeDaysUntilNext(11, 15, calendarToday(halfPastMidnightIst))).toBe(0);
  });

  it("the linked account's real name comes with the event", async () => {
    const c = await http("POST", "/calendar-events", a, { eventType: "birthday", personName: "B", linkedUserId: b, eventMonth: 11, eventDay: 15, remindDaysBefore: 3, pushEnabled: true });
    expect(c.status).toBe(201);
    expect(c.j.event.linkedProfile).toMatchObject({ userId: b, displayName: "Bravo" });
    const list = (await http("GET", "/calendar-events", a)).j.events;
    expect(list.find((e: any) => e.id === c.j.event.id).linkedProfile.displayName).toBe("Bravo");
  });

  it("reminders: on the day + N days before, each sent once, nothing before the reminder hour, muted gets none", async () => {
    await http("POST", "/calendar-events", a, { eventType: "anniversary", personName: "In three days", eventMonth: 11, eventDay: 18, remindDaysBefore: 3, pushEnabled: false });
    const muted = await http("POST", "/calendar-events", a, { eventType: "custom", personName: "Muted today", eventMonth: 11, eventDay: 15, remindDaysBefore: 1, pushEnabled: true });
    await http("PATCH", `/calendar-events/${muted.j.event.id}`, a, { reminderMuted: true });

    await runDailyReminderCheck(new Date("2026-11-15T01:00:00Z")); // 06:30 IST: too early
    expect(await reminders()).toEqual([]);

    await runDailyReminderCheck(tenAmIst);
    await runDailyReminderCheck(tenAmIst); // second run (restart / other server) sends nothing more
    const got = await reminders();
    expect(got).toHaveLength(2);
    expect(got.map((m: any) => `${m.personName}:${m.kind}`).sort()).toEqual(["B:day", "In three days:before"]);
  });
});
