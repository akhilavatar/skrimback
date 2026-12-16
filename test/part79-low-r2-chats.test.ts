// -----------------------------------------------------------------------------
// PART 79 — Low round 2 (chats): the chat list can read every live streak in
// one call, the "silent" flag on attachments is limited to poll votes, and
// chat uploads hide the account id and must say their size.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { allowSilentAttachment } from "../src/services/silentAttachmentGuard.js";
import { mediaOwnerSegment } from "../src/services/s3PresignedUrlService.js";

describe("Part 79 — Low round 2", () => {
  let server: TestServerHandle;
  const tag = `p79${Date.now().toString(36)}`;
  const ann = `${tag}-a`;
  const bob = `${tag}-b`;
  const dmId = `${tag}-dm`;
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
  });
  afterAll(async () => {
    await pool.query("DELETE FROM conversation_streaks WHERE conversation_id LIKE 'p79%'").catch(() => {});
    await pool.query("DELETE FROM conversation_members WHERE conversation_id LIKE 'p79%'").catch(() => {});
    await pool.query("DELETE FROM conversations WHERE conversation_id LIKE 'p79%'").catch(() => {});
  });

  it("CON-B07: GET /conversations/streaks lists live streaks for my chats only", async () => {
    await pool.query(`INSERT INTO conversations (conversation_id, is_group) VALUES ($1, false) ON CONFLICT DO NOTHING`, [dmId]);
    await pool.query(`INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1,$2),($1,$3) ON CONFLICT DO NOTHING`, [dmId, ann, bob]);
    await pool.query(
      `INSERT INTO conversation_streaks (conversation_id, current_streak_days, last_activity_date) VALUES ($1, 4, (now() AT TIME ZONE 'UTC')::date)
       ON CONFLICT (conversation_id) DO UPDATE SET current_streak_days = 4, last_activity_date = (now() AT TIME ZONE 'UTC')::date`,
      [dmId],
    );
    const mine = await http(ann, "GET", "/conversations/streaks");
    expect(mine.status).toBe(200);
    expect(mine.j.streaks[dmId]).toMatchObject({ currentStreakDays: 4, doneToday: true, isAtRisk: false });
    const stranger = await http(`${tag}-c`, "GET", "/conversations/streaks");
    expect(stranger.status).toBe(200);
    expect(stranger.j.streaks[dmId]).toBeUndefined();
  });

  it("CON-B64: silent only for poll votes/closes, never view-once, and capped per minute", () => {
    const u = `${tag}-silent`;
    expect(allowSilentAttachment(u, { silent: true, id: "photo_1" })).toBe(false);
    expect(allowSilentAttachment(u, { silent: true, id: "pv_1", viewOnce: true })).toBe(false);
    expect(allowSilentAttachment(u, { silent: false, id: "pv_1" })).toBe(false);
    const t = Date.now();
    let allowed = 0;
    for (let i = 0; i < 40; i++) if (allowSilentAttachment(u, { silent: true, id: `pv_${i}` }, t)) allowed++;
    expect(allowed).toBe(30);
    expect(allowSilentAttachment(u, { silent: true, id: "pc_x" }, t + 61_000)).toBe(true);
  });

  it("CON-B63: chat uploads may use a hashed folder and must give their size", async () => {
    const seg = mediaOwnerSegment(ann);
    expect(seg).toMatch(/^h[0-9a-f]{32}$/);
    expect(seg).not.toContain(ann);
    const noSize = await http(ann, "POST", "/media/presigned-url", { path: `chat-media/${seg}/x1/file.bin`, contentType: "application/octet-stream" });
    expect(noSize.status).toBe(400);
    const wrongHash = await http(bob, "POST", "/media/presigned-url", { path: `chat-media/${seg}/x1/file.bin`, contentType: "application/octet-stream", contentLength: 100 });
    expect(wrongHash.status).toBe(400);
    // With the right hash and a size, validation passes (503 here only because S3 isn't set up in tests).
    const ok = await http(ann, "POST", "/media/presigned-url", { path: `chat-media/${seg}/x1/file.bin`, contentType: "application/octet-stream", contentLength: 100 });
    expect([200, 503]).toContain(ok.status);
  });
});
