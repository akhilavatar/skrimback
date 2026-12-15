// -----------------------------------------------------------------------------
// PART 59 — fix round 8: a person (IDN-B11) and a chat message (CON-B18)
// can be reported through POST /content-reports.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { createMatchConversation } from "../src/services/conversationsService.js";

describe("Part 59 — round 8: reporting people and messages", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [ann, bob, cat] = ["ann", "bob", "cat"].map((n) => `part59-${n}-${stamp}`);
  let annBob = "";
  const report = async (u: string, body: unknown) => {
    const r = await fetch(`${server.baseUrl}/content-reports`, { method: "POST", headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    for (const u of [ann, bob, cat]) {
      await fetch(`${server.baseUrl}/users/me`, { method: "PATCH", headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: JSON.stringify({ username: `${u.split("-")[1]}59_${stamp}` }) });
    }
    annBob = await createMatchConversation(ann, bob);
  });
  afterAll(async () => {
    await pool.query("DELETE FROM content_reports WHERE reporter_user_id LIKE 'part59-%'");
    await pool.query("DELETE FROM conversations WHERE conversation_id = $1", [annBob]);
  });

  it("reports a person from their profile", async () => {
    const r = await report(ann, { contentType: "user", contentId: bob, reason: "harassment", details: "abusive DMs" });
    expect(r.status).toBe(201);
    expect(r.j.report.reportedUserId).toBe(bob);
    const row = await pool.query(`SELECT content_type, reported_user_id FROM content_reports WHERE id = $1`, [r.j.report.id]);
    expect(row.rows[0]).toEqual({ content_type: "user", reported_user_id: bob });
  });

  it("won't report yourself or someone who doesn't exist", async () => {
    expect((await report(ann, { contentType: "user", contentId: ann, reason: "spam" })).status).toBe(400);
    expect((await report(ann, { contentType: "user", contentId: `nobody-${stamp}`, reason: "spam" })).status).toBe(404);
  });

  it("reports a chat message, with the text the reporter chose to include", async () => {
    const r = await report(ann, { contentType: "chat_message", contentId: "msg-123", reportedUserId: bob, conversationId: annBob, reason: "spam", details: "Message: buy now" });
    expect(r.status).toBe(201);
    expect(r.j.report).toMatchObject({ contentType: "chat_message", contentId: "msg-123", reportedUserId: bob, conversationId: annBob });
  });

  it("refuses a message report for a chat the people aren't both in", async () => {
    expect((await report(cat, { contentType: "chat_message", contentId: "m1", reportedUserId: bob, conversationId: annBob, reason: "spam" })).status).toBe(404);
    expect((await report(ann, { contentType: "chat_message", contentId: "m1", reportedUserId: cat, conversationId: annBob, reason: "spam" })).status).toBe(404);
  });

  it("still takes post reports, and still checks their ids", async () => {
    // (another reporter: each person can only send a few reports a minute)
    // Medium round 3 (SYS-B07): a post that doesn't exist is now 404.
    expect((await report(cat, { contentType: "pulse_post", contentId: "00000000-0000-4000-8000-000000000000", reason: "spam" })).status).toBe(404);
    expect((await report(cat, { contentType: "pulse_post", contentId: "not-a-uuid", reason: "spam" })).status).toBe(400);
    expect((await report(cat, { contentType: "chat_message", contentId: "m1", reason: "spam" })).status).toBe(400);
  });
});
