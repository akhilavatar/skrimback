// -----------------------------------------------------------------------------
// PART 228 — Safety numbers round 1 (Jan 2027).
//   - An active device can't swap its identity keys (409 IDENTITY_KEY_CHANGED);
//     the same keys again are fine, and a signed-out device coming back may
//     bring new keys (it counts as a new device).
//   - GET /devices/:userId returns each active device's PUBLIC identity keys,
//     so the app can work out a chat's safety number in one request.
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
function keys() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const signingPub = b64(Buffer.from(publicKey.export({ format: "jwk" }).x as string, "base64url"));
  return { signingPub, privateKey, identityPub: x25519Public() };
}
type Keys = ReturnType<typeof keys>;

describe("Part 228 — safety numbers round 1: device keys stay put", () => {
  let server: TestServerHandle;
  const tag = `p228${Date.now().toString(36)}`;
  const a = `${tag}-a`;
  const b = `${tag}-b`;
  const call = async (token: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const register = (who: string, deviceId: string, k: Keys) => {
    const spk = x25519Public();
    return call(signAccessToken({ subject: who }), "POST", "/devices/register", {
      userId: who, deviceId, deviceName: "Test phone", deviceType: "mobile", platform: "android",
      signingIdentityPublicKey: k.signingPub, identityPublicKey: k.identityPub,
      signedPrekey: { publicKey: spk, signature: b64(cryptoSign(null, Buffer.from(spk, "base64"), k.privateKey)) },
      oneTimePrekeys: [x25519Public()],
    });
  };

  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'p228%'").catch(() => {});
    await pool.query("DELETE FROM device_audit_logs WHERE user_id LIKE 'p228%'").catch(() => {});
    await pool.query("DELETE FROM prekey_bundles WHERE user_id LIKE 'p228%'").catch(() => {});
    await pool.query("DELETE FROM public_keys WHERE user_id LIKE 'p228%'").catch(() => {});
    await pool.query("DELETE FROM devices WHERE user_id LIKE 'p228%'").catch(() => {});
  });

  it("an active device keeps its keys; the same keys again are fine", async () => {
    const dev = `${tag}-d1`;
    const first = keys();
    expect((await register(a, dev, first)).status).toBe(200);
    expect((await register(a, dev, first)).status).toBe(200);

    const swap = await register(a, dev, keys());
    expect(swap.status).toBe(409);
    expect(swap.j.code).toBe("IDENTITY_KEY_CHANGED");
    const row = await pool.query("SELECT signing_identity_public_key, identity_public_key FROM prekey_bundles WHERE device_id = $1", [dev]);
    expect(row.rows[0]).toEqual({ signing_identity_public_key: first.signingPub, identity_public_key: first.identityPub });

    // Only the X25519 key changing is refused too.
    expect((await register(a, dev, { ...first, identityPub: x25519Public() })).status).toBe(409);
  });

  it("a signed-out device coming back may bring new keys", async () => {
    const dev = `${tag}-d2`;
    expect((await register(a, dev, keys())).status).toBe(200);
    await pool.query("UPDATE devices SET status = 'revoked', last_seen_at = now() - interval '10 seconds' WHERE device_id = $1", [dev]);
    const fresh = keys();
    expect((await register(a, dev, fresh)).status).toBe(200);
    const row = await pool.query("SELECT signing_identity_public_key FROM prekey_bundles WHERE device_id = $1", [dev]);
    expect(row.rows[0].signing_identity_public_key).toBe(fresh.signingPub);
  });

  it("GET /devices/:userId lists each active device's public keys, for anyone signed in", async () => {
    const dev = `${tag}-d3`;
    const k = keys();
    expect((await register(b, dev, k)).status).toBe(200);
    const r = await call(signAccessToken({ subject: a }), "GET", `/devices/${b}`);
    expect(r.status).toBe(200);
    expect(r.j.devices).toEqual([{ deviceId: dev, status: "active", signingIdentityPublicKey: k.signingPub, identityPublicKey: k.identityPub }]);

    await pool.query("UPDATE devices SET status = 'revoked' WHERE device_id = $1", [dev]);
    expect((await call(signAccessToken({ subject: a }), "GET", `/devices/${b}`)).j.devices).toEqual([]);
  });
});
