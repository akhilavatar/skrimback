// -----------------------------------------------------------------------------
// PART 76 — Medium round 11 (Login, Terms, Settings): settings are kept per
// account on the server, online status is one setting, typing respects the
// setting, a new device is announced, hidden words filter the query, the
// client address can't be faked, and a weak new password doesn't burn a
// backup code.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IncomingMessage } from "node:http";
import { generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { config } from "../src/config.js";
import { clientIpFrom } from "../src/http/clientIp.js";
import { passwordPolicyProblem } from "../src/backupCodeRegistry.js";
import { CURRENT_TERMS_VERSION, typingAllowedFor } from "../src/services/accountSettingsService.js";

const b64 = (b: Buffer) => b.toString("base64");
function x25519Public(): string {
  const { publicKey } = generateKeyPairSync("x25519");
  return b64(Buffer.from(publicKey.export({ format: "jwk" }).x as string, "base64url"));
}

describe("Part 76 — login, Terms and settings round 11", () => {
  let server: TestServerHandle;
  const tag = `p76${Date.now().toString(36)}`;
  const a = `${tag}-a`;
  const b = `${tag}-b`;
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => {
    server = await getTestServer();
    for (const [who, name] of [[a, `${tag}a`], [b, `${tag}b`]]) {
      expect((await http(who, "PATCH", "/users/me", { username: name, displayName: name })).status).toBe(200);
    }
  });
  afterAll(async () => {
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'p76%'").catch(() => {});
    await pool.query("DELETE FROM device_audit_logs WHERE user_id LIKE 'p76%'").catch(() => {});
    await pool.query("DELETE FROM prekey_bundles WHERE user_id LIKE 'p76%'").catch(() => {});
    await pool.query("DELETE FROM public_keys WHERE user_id LIKE 'p76%'").catch(() => {});
    await pool.query("DELETE FROM devices WHERE user_id LIKE 'p76%'").catch(() => {});
    await pool.query("DELETE FROM follow_requests WHERE requester_id LIKE 'p76%'").catch(() => {});
    await pool.query("DELETE FROM hidden_words WHERE user_id LIKE 'p76%'").catch(() => {});
    await pool.query("DELETE FROM pulse_posts WHERE author_user_id LIKE 'p76%'").catch(() => {});
    await pool.query("DELETE FROM terms_acceptances WHERE user_id LIKE 'p76%'").catch(() => {});
    await pool.query("DELETE FROM users WHERE user_id LIKE 'p76%'").catch(() => {});
  });

  it("settings are saved per account and merged key by key", async () => {
    const first = await http(a, "GET", "/users/me/settings");
    expect(first.status).toBe(200);
    expect(first.j.settings.showTyping).toBe(true);
    expect(first.j.settings.termsAcceptedVersion).toBeNull();
    const p1 = await http(a, "PATCH", "/users/me/settings", { showTyping: false, prefs: { dataMode: "saver", accessibility: { fontSize: "large" } } });
    expect(p1.status).toBe(200);
    const p2 = await http(a, "PATCH", "/users/me/settings", { prefs: { regionalBoost: true } });
    expect(p2.j.settings.showTyping).toBe(false);
    expect(p2.j.settings.prefs).toMatchObject({ dataMode: "saver", regionalBoost: true, accessibility: { fontSize: "large" } });
    expect((await http(a, "PATCH", "/users/me/settings", { prefs: { dataMode: 5 } })).status).toBe(400);
    // another account doesn't see a's settings
    expect((await http(b, "GET", "/users/me/settings")).j.settings.prefs).toEqual({});
  });

  it("the Terms are accepted per account, only for the current version", async () => {
    expect((await http(a, "POST", "/users/me/terms", { version: "1999-01-01" })).j.code).toBe("TERMS_VERSION_CHANGED");
    expect((await http(a, "POST", "/users/me/terms", { version: CURRENT_TERMS_VERSION })).status).toBe(200);
    const s = await http(a, "GET", "/users/me/settings");
    expect(s.j.settings.termsAcceptedVersion).toBe(CURRENT_TERMS_VERSION);
    expect((await http(b, "GET", "/users/me/settings")).j.settings.termsAcceptedVersion).toBeNull();
  });

  it("online status is one setting everywhere", async () => {
    expect((await http(b, "PUT", "/presence/settings", { showActivityStatus: false })).status).toBe(200);
    const row = await pool.query("SELECT show_online_status, show_activity_status FROM users WHERE user_id = $1", [b]);
    expect(row.rows[0]).toEqual({ show_online_status: false, show_activity_status: false });
    expect((await http(b, "GET", "/users/me/settings")).j.settings.showOnlineStatus).toBe(false);
    expect((await http(b, "GET", "/presence/settings")).j.showActivityStatus).toBe(false);
    expect((await http(b, "PATCH", "/users/me/settings", { showOnlineStatus: true })).status).toBe(200);
    expect((await http(b, "GET", "/presence/settings")).j.showActivityStatus).toBe(true);
  });

  it("the typing setting is read from the account", async () => {
    const m = await typingAllowedFor([a, b]);
    expect(m.get(a)).toBe(false);
    expect(m.get(b)).toBe(true);
  });

  it("follow status says when a request is waiting", async () => {
    await pool.query("INSERT INTO follow_requests (requester_id, target_id, status) VALUES ($1, $2, 'pending')", [b, a]);
    const one = await http(b, "GET", `/users/${a}/follow-status`);
    expect(one.j).toMatchObject({ isFollowing: false, isRequested: true });
    const many = await http(b, "POST", "/users/follow-status/batch", { userIds: [a] });
    expect(many.j.statuses[a].isRequested).toBe(true);
  });

  it("hidden words are filtered in the query, so a page isn't cut short", async () => {
    await pool.query("INSERT INTO hidden_words (user_id, word) VALUES ($1, 'spoiler')", [b]);
    for (let i = 0; i < 3; i++) await http(a, "POST", "/posts", { caption: `SPOILER ${i} ${tag}` });
    await http(a, "POST", "/posts", { caption: `fine ${tag}` });
    const page = await http(b, "GET", `/posts?authorIds=${a}&limit=1`);
    expect(page.status).toBe(200);
    expect(page.j.posts).toHaveLength(1);
    expect(page.j.posts[0].caption).toBe(`fine ${tag}`);
  });

  it("a new device is announced to the account's other devices, and a device id can't be taken over", async () => {
    const register = (who: string, deviceId: string) => {
      const { publicKey, privateKey } = generateKeyPairSync("ed25519");
      const signingPub = b64(Buffer.from(publicKey.export({ format: "jwk" }).x as string, "base64url"));
      const spk = x25519Public();
      return http(who, "POST", "/devices/register", {
        userId: who, deviceId, deviceName: "Test phone", deviceType: "mobile", platform: "android",
        signingIdentityPublicKey: signingPub, identityPublicKey: x25519Public(),
        signedPrekey: { publicKey: spk, signature: b64(cryptoSign(null, Buffer.from(spk, "base64"), privateKey)) },
      });
    };
    expect((await register(a, `${tag}-d1`)).status).toBe(200);
    const count = async () => Number((await pool.query("SELECT count(*) FROM notifications WHERE recipient_user_id = $1 AND type = 'new_device_sign_in'", [a])).rows[0].count);
    expect(await count()).toBe(0); // first device: nobody else to tell
    expect((await register(a, `${tag}-d2`)).status).toBe(200);
    expect(await count()).toBe(1);
    expect((await register(a, `${tag}-d2`)).status).toBe(200); // the same device again is not new
    expect(await count()).toBe(1);
    const taken = await register(b, `${tag}-d1`);
    expect(taken.status).toBe(409);
    expect(taken.j.code).toBe("DEVICE_ID_TAKEN");
    expect((await pool.query("SELECT user_id FROM devices WHERE device_id = $1", [`${tag}-d1`])).rows[0].user_id).toBe(a);
  });

  it("the client address comes from the trusted proxy, not from what the caller writes", () => {
    const req = (xff: string | undefined, remote = "10.0.0.9") =>
      ({ headers: xff ? { "x-forwarded-for": xff } : {}, socket: { remoteAddress: remote } }) as unknown as IncomingMessage;
    const before = config.trustedProxyHops;
    try {
      (config as { trustedProxyHops: number }).trustedProxyHops = 1;
      expect(clientIpFrom(req("6.6.6.6, 1.2.3.4"))).toBe("1.2.3.4");
      expect(clientIpFrom(req(undefined))).toBe("10.0.0.9");
      (config as { trustedProxyHops: number }).trustedProxyHops = 0;
      expect(clientIpFrom(req("6.6.6.6"))).toBe("10.0.0.9");
    } finally {
      (config as { trustedProxyHops: number }).trustedProxyHops = before;
    }
  });

  it("the new-password rules are checked before a backup code is used", () => {
    expect(passwordPolicyProblem("short")).not.toBeNull();
    expect(passwordPolicyProblem("alllowercase1!")).not.toBeNull();
    expect(passwordPolicyProblem("Good-pass1")).toBeNull();
  });
});
