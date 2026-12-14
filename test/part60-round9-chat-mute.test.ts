// -----------------------------------------------------------------------------
// PART 60 — fix round 9 (CON-B93): muting a chat for 8 hours / 1 week /
// always is saved per person on the server, ends on its own, and stops
// new-message notifications while it lasts.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { createMatchConversation } from "../src/services/conversationsService.js";
import { isChatMuted } from "../src/services/connectExtrasService.js";

describe("Part 60 — round 9: timed chat mute", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [ann, bob] = ["ann", "bob"].map((n) => `part60-${n}-${stamp}`);
  let convo = "";
  const call = async (method: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}/conversations/${encodeURIComponent(convo)}/me`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: ann })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    for (const u of [ann, bob]) {
      await fetch(`${server.baseUrl}/users/me`, { method: "PATCH", headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: JSON.stringify({ username: `${u.split("-")[1]}60_${stamp}` }) });
    }
    convo = await createMatchConversation(ann, bob);
  });
  afterAll(async () => {
    await pool.query("DELETE FROM conversations WHERE conversation_id = $1", [convo]);
  });

  it("mutes for 8 hours and says until when", async () => {
    const r = await call("PATCH", { muted: true, muteForHours: 8 });
    expect(r.status).toBe(200);
    expect(r.j.muted).toBe(true);
    const ms = new Date(r.j.mutedUntil).getTime() - Date.now();
    expect(ms).toBeGreaterThan(7.9 * 3600_000);
    expect(ms).toBeLessThan(8.1 * 3600_000);
    expect(await isChatMuted(convo, ann)).toBe(true);
    const g = await call("GET");
    expect(g.j).toMatchObject({ success: true, muted: true });
  });

  it("a timed mute ends on its own", async () => {
    await pool.query(`UPDATE conversation_members SET muted_until = now() - interval '1 minute' WHERE conversation_id = $1 AND user_id = $2`, [convo, ann]);
    expect(await isChatMuted(convo, ann)).toBe(false);
    expect((await call("GET")).j.muted).toBe(false);
    const list = await fetch(`${server.baseUrl}/conversations`, { headers: { Authorization: `Bearer ${signAccessToken({ subject: ann })}` } }).then((r) => r.json() as any);
    expect(list.conversations.find((c: any) => c.conversationId === convo)?.muted).toBe(false);
  });

  it("'always' has no end, and unmute clears it", async () => {
    const r = await call("PATCH", { muted: true });
    expect(r.j).toMatchObject({ muted: true, mutedUntil: null });
    expect(await isChatMuted(convo, ann)).toBe(true);
    expect((await call("PATCH", { muted: false })).j).toMatchObject({ muted: false, mutedUntil: null });
    expect(await isChatMuted(convo, ann)).toBe(false);
  });

  it("rejects a duration without muting, and other people's chats", async () => {
    expect((await call("PATCH", { muteForHours: 8 })).status).toBe(400);
    const r = await fetch(`${server.baseUrl}/conversations/${encodeURIComponent(convo)}/me`, { headers: { Authorization: `Bearer ${signAccessToken({ subject: `part60-x-${stamp}` })}` } });
    expect(r.status).toBe(404);
  });
});
