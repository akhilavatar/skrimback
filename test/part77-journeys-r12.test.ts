// -----------------------------------------------------------------------------
// PART 77 — Medium round 12 (journeys across screens): a signed-out device
// can't come back with an old login or read its queued messages, asking to
// follow again after an unfollow makes a fresh request, and Hidden Words /
// Keyword Filters both apply to comments and feed posts.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

const b64 = (b: Buffer) => b.toString("base64");
function x25519Public(): string {
  const { publicKey } = generateKeyPairSync("x25519");
  return b64(Buffer.from(publicKey.export({ format: "jwk" }).x as string, "base64url"));
}
const wait = (ms = 300) => new Promise((r) => setTimeout(r, ms));

describe("Part 77 — journeys round 12", () => {
  let server: TestServerHandle;
  const tag = `p77${Date.now().toString(36)}`;
  const a = `${tag}-a`;
  const b = `${tag}-b`;
  const priv = `${tag}-p`;
  const call = async (token: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const http = (who: string, method: string, path: string, body?: unknown) => call(signAccessToken({ subject: who }), method, path, body);
  const register = (token: string, who: string, deviceId: string) => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const signingPub = b64(Buffer.from(publicKey.export({ format: "jwk" }).x as string, "base64url"));
    const spk = x25519Public();
    return call(token, "POST", "/devices/register", {
      userId: who, deviceId, deviceName: "Test phone", deviceType: "mobile", platform: "android",
      signingIdentityPublicKey: signingPub, identityPublicKey: x25519Public(),
      signedPrekey: { publicKey: spk, signature: b64(cryptoSign(null, Buffer.from(spk, "base64"), privateKey)) },
    });
  };

  beforeAll(async () => {
    server = await getTestServer();
    for (const [who, name] of [[a, `${tag}a`], [b, `${tag}b`], [priv, `${tag}p`]]) {
      expect((await http(who, "PATCH", "/users/me", { username: name, displayName: name })).status).toBe(200);
    }
    await pool.query("UPDATE users SET is_private = true WHERE user_id = $1", [priv]);
  });
  afterAll(async () => {
    await pool.query("DELETE FROM message_inbox WHERE recipient_user_id LIKE 'p77%'").catch(() => {});
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'p77%'").catch(() => {});
    await pool.query("DELETE FROM device_audit_logs WHERE user_id LIKE 'p77%'").catch(() => {});
    await pool.query("DELETE FROM prekey_bundles WHERE user_id LIKE 'p77%'").catch(() => {});
    await pool.query("DELETE FROM public_keys WHERE user_id LIKE 'p77%'").catch(() => {});
    await pool.query("DELETE FROM devices WHERE user_id LIKE 'p77%'").catch(() => {});
    await pool.query("DELETE FROM follows WHERE follower_id LIKE 'p77%' OR following_id LIKE 'p77%'").catch(() => {});
    await pool.query("DELETE FROM follow_requests WHERE requester_id LIKE 'p77%'").catch(() => {});
    await pool.query("DELETE FROM hidden_words WHERE user_id LIKE 'p77%'").catch(() => {});
    await pool.query("DELETE FROM keyword_filters WHERE user_id LIKE 'p77%'").catch(() => {});
    await pool.query("DELETE FROM content_comments WHERE author_user_id LIKE 'p77%'").catch(() => {});
    await pool.query("DELETE FROM pulse_posts WHERE author_user_id LIKE 'p77%'").catch(() => {});
    await pool.query("DELETE FROM users WHERE user_id LIKE 'p77%'").catch(() => {});
  });

  it("a signed-out device comes back only with a sign-in made after it was signed out (JRN-B50)", async () => {
    const dev = `${tag}-d1`;
    expect((await register(signAccessToken({ subject: a }), a, dev)).status).toBe(200);
    await pool.query("UPDATE devices SET status = 'revoked', last_seen_at = now() - interval '10 seconds' WHERE device_id = $1", [dev]);

    const oldLogin = signAccessToken({ subject: a, extraClaims: { iat: Math.floor(Date.now() / 1000) - 120 } });
    const refused = await register(oldLogin, a, dev);
    expect(refused.status).toBe(403);
    expect(refused.j.code).toBe("DEVICE_REVOKED");
    expect((await pool.query("SELECT status FROM devices WHERE device_id = $1", [dev])).rows[0].status).toBe("revoked");

    expect((await register(signAccessToken({ subject: a }), a, dev)).status).toBe(200);
    expect((await pool.query("SELECT status FROM devices WHERE device_id = $1", [dev])).rows[0].status).toBe("active");
  });

  it("a signed-out device can't read the messages waiting for it (JRN-B50)", async () => {
    const dev = `${tag}-d2`;
    expect((await register(signAccessToken({ subject: a }), a, dev)).status).toBe(200);
    await pool.query(
      `INSERT INTO message_inbox (recipient_user_id, recipient_device_id, room_id, sender_user_id, frame, expires_at)
       VALUES ($1, $2, 'room-p77', $3, '{}'::jsonb, now() + interval '1 day')`,
      [a, dev, b],
    );
    const before = await http(a, "GET", `/inbox/summary?deviceId=${dev}`);
    expect(before.status).toBe(200);
    expect(before.j.rooms["room-p77"]).toBe(1);

    await pool.query("UPDATE devices SET status = 'revoked', last_seen_at = now() WHERE device_id = $1", [dev]);
    expect((await http(a, "GET", `/inbox/summary?deviceId=${dev}`)).j.rooms).toEqual({});
    const list = await http(a, "GET", `/inbox?deviceId=${dev}&roomId=room-p77`);
    expect(list.j.entries ?? []).toEqual([]);
  });

  it("asking to follow again after an unfollow makes a fresh request with one notice (JRN-B36)", async () => {
    const notices = async () =>
      Number((await pool.query("SELECT count(*) FROM notifications WHERE recipient_user_id = $1 AND actor_user_id = $2 AND type = 'follow_request'", [priv, b])).rows[0].count);
    expect((await http(b, "POST", `/follows/${priv}`)).status).toBeLessThan(300);
    await wait();
    expect(await notices()).toBe(1);
    const reqId = (await pool.query("SELECT id FROM follow_requests WHERE requester_id = $1 AND target_id = $2", [b, priv])).rows[0].id;
    expect((await http(priv, "POST", `/follow-requests/${reqId}/approve`)).status).toBe(200);
    await http(b, "DELETE", `/follows/${priv}`);

    expect((await http(b, "POST", `/follows/${priv}`)).status).toBeLessThan(300);
    await wait();
    const row = await pool.query("SELECT status, responded_at FROM follow_requests WHERE requester_id = $1 AND target_id = $2", [b, priv]);
    expect(row.rows[0].status).toBe("pending");
    expect(row.rows[0].responded_at).toBeNull();
    expect(await notices()).toBe(2);

    // Asking again while it's still waiting doesn't send another notice.
    await http(b, "POST", `/follows/${priv}`);
    await wait();
    expect(await notices()).toBe(2);
  });

  it("Hidden Words and Keyword Filters both hide comments and feed posts (JRN-B51)", async () => {
    const postId = (await pool.query(
      "INSERT INTO pulse_posts (author_user_id, caption) VALUES ($1, $2) RETURNING id::text AS id",
      [a, `hello ${tag} with banana inside`],
    )).rows[0].id;
    const made = await http(a, "POST", `/comments/pulse_post/${postId}`, { text: "a comment about cherry" });
    expect(made.status, JSON.stringify(made.j)).toBeLessThan(300);

    const commentTexts = async () => ((await http(b, "GET", `/comments/pulse_post/${postId}`)).j.comments ?? []).map((c: any) => c.text);
    expect(await commentTexts()).toContain("a comment about cherry");
    expect((await http(b, "POST", "/hidden-words", { word: "cherry" })).status).toBeLessThan(300);
    expect(await commentTexts()).not.toContain("a comment about cherry");

    const sql = await pool.query(
      `SELECT count(*)::int AS n FROM pulse_posts WHERE author_user_id = $1 AND NOT EXISTS (
         SELECT 1 FROM (SELECT word FROM hidden_words WHERE user_id = $2 UNION ALL SELECT keyword FROM keyword_filters WHERE user_id = $2) hw
         WHERE position(hw.word IN lower(coalesce(caption, ''))) > 0)`,
      [a, b],
    );
    expect(sql.rows[0].n).toBe(1);
    expect((await http(b, "POST", "/keyword-filters", { keyword: "banana" })).status).toBeLessThan(300);
    const { appendHiddenWordsCondition } = await import("../src/services/keywordFilterService.js");
    const params: unknown[] = [a];
    const cond = appendHiddenWordsCondition(params, b, "caption");
    const after = await pool.query(`SELECT count(*)::int AS n FROM pulse_posts WHERE author_user_id = $1 AND ${cond}`, params);
    expect(after.rows[0].n).toBe(0);
  });
});
