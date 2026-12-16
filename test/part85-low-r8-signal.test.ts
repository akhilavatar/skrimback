// -----------------------------------------------------------------------------
// PART 85 — Low round 8 (notifications, calendar): a comment notification
// carries the comment's id so the app can open that comment (SIG-B13), and
// the reminder job only reads events that are due today (CAL-B09).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { runDailyReminderCheck } from "../src/jobs/calendarReminderJob.js";

describe("Part 85 — Low round 8", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [a, b, c] = ["a", "b", "c"].map((n) => `part85-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM calendar_events WHERE owner_user_id LIKE 'part85-%'`);
    await pool.query(`DELETE FROM notifications WHERE recipient_user_id LIKE 'part85-%'`);
  });

  it("comment and reply notifications carry the comment id", async () => {
    const post = (await http("POST", "/posts", a, { caption: "part85 post" })).j.post;
    const top = await http("POST", `/comments/pulse_post/${post.id}`, b, { text: "first" });
    expect(top.status).toBe(201);
    const topId = top.j.comment.id;
    const reply = await http("POST", `/comments/pulse_post/${post.id}`, c, { text: "reply", replyToId: topId });
    expect(reply.status).toBe(201);
    await new Promise((r) => setTimeout(r, 300));
    const toA = (await pool.query(`SELECT metadata FROM notifications WHERE recipient_user_id = $1 AND type = 'comment' ORDER BY created_at`, [a])).rows;
    expect(toA[0].metadata.commentId).toBe(topId);
    const toB = (await pool.query(`SELECT metadata FROM notifications WHERE recipient_user_id = $1 AND type = 'comment_reply'`, [b])).rows;
    expect(toB[0].metadata.commentId).toBe(reply.j.comment.id);
  });

  it("the reminder job reads only events due today", async () => {
    // 10:00 IST on 15 Dec 2026
    const now = new Date("2026-12-15T04:30:00Z");
    await http("POST", "/calendar-events", a, { eventType: "birthday", personName: "Due in 3", eventMonth: 12, eventDay: 18, remindDaysBefore: 3, pushEnabled: false });
    await http("POST", "/calendar-events", a, { eventType: "birthday", personName: "Next year turn", eventMonth: 1, eventDay: 2, remindDaysBefore: 18, pushEnabled: false });
    await http("POST", "/calendar-events", a, { eventType: "birthday", personName: "Not today", eventMonth: 12, eventDay: 25, remindDaysBefore: 3, pushEnabled: false });
    const r = await runDailyReminderCheck(now);
    const mine = (await pool.query(`SELECT metadata FROM notifications WHERE recipient_user_id = $1 AND type = 'calendar_reminder'`, [a])).rows.map((x) => x.metadata.personName).sort();
    expect(mine).toEqual(["Due in 3", "Next year turn"]);
    // "Not today" never came back from the database at all.
    const all = (await pool.query(`SELECT count(*)::int AS n FROM calendar_events WHERE reminder_muted = false`)).rows[0].n;
    expect(r.checked).toBeLessThan(all);
  });
});
