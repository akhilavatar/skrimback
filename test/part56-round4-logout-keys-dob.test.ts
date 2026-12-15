// -----------------------------------------------------------------------------
// PART 56 — Fix round 4.
//   TRM-B01: logging out and revoking a device really end that login on the
//            server (HTTP and WebSocket), and other logins keep working.
//   SYS-B03: key routes are limited per signed-in user (not X-Forwarded-For),
//            validate their bodies, check the signed prekey signature, and
//            cap how fast one caller can use up someone's one-time prekeys.
//   ORB-B01 / JRN-B48: a saved date of birth can't be changed, and
//            GET /users/me says whether one is saved and if it's under 18.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { connectClient, connectClientExpectingRejection } from "./helpers/wsClient.js";
import { pool } from "../src/db/pool.js";
import { redis } from "../src/redis/client.js";

const b64 = (b: Buffer) => b.toString("base64");
function x25519Public(): string {
  const { publicKey } = generateKeyPairSync("x25519");
  return b64(Buffer.from(publicKey.export({ format: "jwk" }).x as string, "base64url"));
}
function ed25519Pair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { pub: b64(Buffer.from(publicKey.export({ format: "jwk" }).x as string, "base64url")), privateKey };
}

describe("Part 56 — round 4: real logout, key routes, date of birth lock", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = (n: string) => `part56-${n}-${stamp}`;
  const call = async (method: string, path: string, token: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const login = (userId: string, sessionKey?: string) =>
    signAccessToken({ subject: userId, extraClaims: sessionKey ? { origin_jti: sessionKey } : {} });
  const addDevice = (userId: string, deviceId: string) =>
    pool.query(
      `INSERT INTO devices (device_id, user_id, device_name, device_type, platform, status) VALUES ($1, $2, 'Test', 'browser', 'web', 'active')`,
      [deviceId, userId],
    );

  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query(`DELETE FROM revoked_sessions WHERE user_id LIKE 'part56-%'`);
    await pool.query(`DELETE FROM prekey_bundles WHERE user_id LIKE 'part56-%'`);
    await pool.query(`DELETE FROM public_keys WHERE user_id LIKE 'part56-%'`);
    await pool.query(`DELETE FROM device_audit_logs WHERE user_id LIKE 'part56-%'`);
    await pool.query(`DELETE FROM devices WHERE user_id LIKE 'part56-%'`);
  });

  it("logging out ends that login (and every token refreshed from it) but not the others (TRM-B01)", async () => {
    const me = u("logout");
    const session = `sess-${stamp}-a`;
    const token = login(me, session);
    const refreshed = login(me, session); // a later access token from the same sign-in
    const otherLogin = login(me, `sess-${stamp}-b`);
    expect((await call("GET", "/users/me", token)).status).toBe(200);

    const out = await call("POST", "/auth/sign-out", token, {});
    expect(out.status).toBe(200);

    expect((await call("GET", "/users/me", token)).status).toBe(401);
    expect((await call("GET", "/users/me", refreshed)).status).toBe(401);
    expect((await call("GET", "/users/me", otherLogin)).status).toBe(200);
  });

  it("a token with no origin_jti is ended by its own jti", async () => {
    const me = u("plainjti");
    const token = login(me);
    expect((await call("POST", "/auth/sign-out", token, {})).status).toBe(200);
    expect((await call("GET", "/users/me", token)).status).toBe(401);
  });

  it("logging out closes that login's open WebSocket and blocks reconnecting with it", async () => {
    const me = u("wsout");
    const token = login(me, `sess-${stamp}-ws`);
    const keep = login(me, `sess-${stamp}-ws2`);
    const client = await connectClient(server.wsUrl, token, me);
    const other = await connectClient(server.wsUrl, keep, me);
    const closed = client.waitForClose(5000);
    expect((await call("POST", "/auth/sign-out", token, {})).status).toBe(200);
    expect((await closed).code).toBe(4001);
    expect(other.socket.readyState).toBe(other.socket.OPEN);
    const again = await connectClientExpectingRejection(server.wsUrl, token);
    expect(again.statusCode).toBe(401);
    other.close();
  });

  it("logging out with a deviceId shows that device as signed out; opening the app brings it back", async () => {
    const me = u("devout");
    const device = `dev-${stamp}-out`;
    await addDevice(me, device);
    const token = login(me, `sess-${stamp}-dev`);
    expect((await call("POST", "/devices/me/seen", token, { deviceId: device })).status).toBe(200);
    expect((await call("POST", "/auth/sign-out", token, { deviceId: device })).status).toBe(200);
    const row = await pool.query(`SELECT status, session_key FROM devices WHERE device_id = $1`, [device]);
    expect(row.rows[0]).toEqual({ status: "deactivated", session_key: null });

    const next = login(me, `sess-${stamp}-dev2`);
    await call("POST", "/devices/me/seen", next, { deviceId: device });
    const after = await pool.query(`SELECT status, session_key FROM devices WHERE device_id = $1`, [device]);
    expect(after.rows[0]).toEqual({ status: "active", session_key: `sess-${stamp}-dev2` });
  });

  it("someone else's deviceId is left alone", async () => {
    const [me, them] = [u("devme"), u("devthem")];
    const theirs = `dev-${stamp}-theirs`;
    await addDevice(them, theirs);
    expect((await call("POST", "/auth/sign-out", login(me, `sess-${stamp}-x`), { deviceId: theirs })).status).toBe(200);
    expect((await pool.query(`SELECT status FROM devices WHERE device_id = $1`, [theirs])).rows[0].status).toBe("active");
  });

  it("revoking a device ends the login it was using and closes its socket (TRM-B01)", async () => {
    const me = u("revoke");
    const lost = `dev-${stamp}-lost`;
    await addDevice(me, lost);
    const lostToken = login(me, `sess-${stamp}-lost`);
    const myToken = login(me, `sess-${stamp}-mine`);
    await call("POST", "/devices/me/seen", lostToken, { deviceId: lost });
    const lostSocket = await connectClient(server.wsUrl, lostToken, me);
    const closed = lostSocket.waitForClose(5000);

    const r = await call("POST", "/devices/revoke", myToken, { userId: me, deviceId: lost });
    expect(r.status).toBe(200);
    expect((await closed).code).toBe(4001);
    expect((await call("GET", "/users/me", lostToken)).status).toBe(401);
    expect((await call("GET", "/devices", lostToken)).status).toBe(401);
    expect((await call("GET", "/users/me", myToken)).status).toBe(200);
    expect((await pool.query(`SELECT status FROM devices WHERE device_id = $1`, [lost])).rows[0].status).toBe("revoked");
  });

  it("sign-out needs a valid token and rejects unknown fields", async () => {
    const r = await fetch(`${server.baseUrl}/auth/sign-out`, { method: "POST" });
    expect(r.status).toBe(401);
    expect((await call("POST", "/auth/sign-out", login(u("bad")), { everywhere: true })).status).toBe(400);
  });

  it("key routes are limited per signed-in user, not per X-Forwarded-For (SYS-B03)", async () => {
    const me = u("xff");
    const r = await call("POST", "/register-key", login(me), { publicKey: x25519Public() }, { "X-Forwarded-For": "203.0.113.9" });
    expect([200, 400]).toContain(r.status);
    const keys = await redis.keys(`ratelimit:http-keyregistry:*`);
    expect(keys.some((k) => k.endsWith(`user:${me}`))).toBe(true);
    expect(keys.some((k) => k.includes("203.0.113.9"))).toBe(false);
  });

  it("key write routes validate their bodies and check the signed prekey signature (SYS-B03)", async () => {
    const me = u("keys");
    const token = login(me);
    expect((await call("POST", "/register-key", token, { publicKey: "not base64!!" })).status).toBe(400);
    expect((await call("POST", "/keys/replenish", token, { oneTimePrekeys: ["x"] })).status).toBe(400);
    expect((await call("POST", "/keys/replenish", token, { oneTimePrekeys: Array.from({ length: 201 }, x25519Public) })).status).toBe(400);

    const signer = ed25519Pair();
    const spk = x25519Public();
    const goodSig = b64(cryptoSign(null, Buffer.from(spk, "base64"), signer.privateKey));
    const bundle = (sig: string, otpks: string[] = [x25519Public()]) => ({
      bundle: { identityPublicKey: x25519Public(), signingIdentityPublicKey: signer.pub, signedPrekey: spk, signedPreKeySignature: sig, oneTimePrekeys: otpks },
    });
    const forged = b64(cryptoSign(null, Buffer.from(x25519Public(), "base64"), signer.privateKey));
    expect((await call("POST", "/keys/bundle", token, bundle(forged))).status).toBe(400);
    expect((await call("POST", "/keys/bundle", token, bundle(goodSig, Array.from({ length: 201 }, x25519Public)))).status).toBe(400);
    expect((await call("POST", "/keys/bundle", token, bundle(goodSig, Array.from({ length: 200 }, x25519Public)))).status).toBe(200);

    // A device can hold at most 500: 200 + 200 is fine, the next 200 is not.
    expect((await call("POST", "/keys/replenish", token, { oneTimePrekeys: Array.from({ length: 200 }, x25519Public) })).j.totalOneTimePrekeys).toBe(400);
    expect((await call("POST", "/keys/replenish", token, { oneTimePrekeys: Array.from({ length: 200 }, x25519Public) })).status).toBe(400);
  });

  it("one caller can only use up a few of someone's one-time prekeys a minute (SYS-B03)", async () => {
    const [target, caller, other] = [u("target"), u("drainer"), u("friend")];
    const signer = ed25519Pair();
    const spk = x25519Public();
    const sig = b64(cryptoSign(null, Buffer.from(spk, "base64"), signer.privateKey));
    expect(
      (await call("POST", "/keys/bundle", login(target), {
        bundle: { identityPublicKey: x25519Public(), signingIdentityPublicKey: signer.pub, signedPrekey: spk, signedPreKeySignature: sig, oneTimePrekeys: Array.from({ length: 100 }, x25519Public) },
      })).status,
    ).toBe(200);
    const callerToken = login(caller);
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) statuses.push((await call("GET", `/keys/bundle/${target}`, callerToken)).status);
    expect(statuses.slice(0, 30).every((s) => s === 200)).toBe(true);
    expect(statuses[30]).toBe(429);
    expect((await call("GET", `/keys/bundle/${target}`, login(other))).status).toBe(200);
  });

  it("a saved date of birth can't be changed; GET /users/me says if it's saved and under 18 (ORB-B01, JRN-B48)", async () => {
    const adult = u("adult");
    const t = login(adult);
    let me = await call("GET", "/users/me", t);
    expect(me.j.profile).toMatchObject({ hasDateOfBirth: false, isMinor: false });
    expect((await call("PATCH", "/users/me", t, { dateOfBirth: "1990-05-01" })).status).toBe(200);
    expect((await call("PATCH", "/users/me", t, { dateOfBirth: "1990-05-01", bio: "same date is fine" })).status).toBe(200);
    const change = await call("PATCH", "/users/me", t, { dateOfBirth: "1985-01-01" });
    expect(change.status).toBe(409);
    expect(change.j.code).toBe("DOB_LOCKED");
    me = await call("GET", "/users/me", t);
    expect(me.j.profile).toMatchObject({ hasDateOfBirth: true, isMinor: false });
    expect(JSON.stringify(me.j)).not.toContain("1990-05-01");

    const minor = u("minor");
    const m = login(minor);
    const year = new Date().getUTCFullYear() - 15;
    expect((await call("PATCH", "/users/me", m, { dateOfBirth: `${year}-01-01` })).status).toBe(200);
    expect((await call("PATCH", "/users/me", m, { dateOfBirth: "1990-01-01" })).status).toBe(409);
    expect((await call("GET", "/users/me", m)).j.profile).toMatchObject({ hasDateOfBirth: true, isMinor: true });
    const dob = await pool.query(`SELECT EXTRACT(YEAR FROM date_of_birth)::int AS y FROM users WHERE user_id = $1`, [minor]);
    expect(dob.rows[0].y).toBe(year);
  });
});
