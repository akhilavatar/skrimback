// -----------------------------------------------------------------------------
// PART 199 — Skrim Rail round 16: phone-app push tokens (FCM).
//
// Register and remove tokens (a token moves to whoever registered it last;
// only the owner can remove it); the status route; the signed sign-in request
// to Google (RS256, right audience and scope); the FCM message body (string
// data, Skrim Rail train passed on); sending is a quiet no-op when FCM isn't set.
// -----------------------------------------------------------------------------
import { generateKeyPairSync } from "node:crypto";
import jwt from "jsonwebtoken";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { config } from "../src/config.js";
import { deliverNativePush, fcmMessage, googleAssertion } from "../src/services/nativePushService.js";

describe("Part 199 — FCM pieces (pure)", () => {
  it("signs the Google sign-in request", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const a = googleAssertion({ projectId: "p", clientEmail: "svc@p.iam.gserviceaccount.com", privateKey: pem }, 1_800_000_000);
    const d = jwt.verify(a, publicKey.export({ type: "spki", format: "pem" }).toString(), { algorithms: ["RS256"], ignoreExpiration: true }) as any;
    expect(d).toMatchObject({ iss: "svc@p.iam.gserviceaccount.com", aud: "https://oauth2.googleapis.com/token", scope: "https://www.googleapis.com/auth/firebase.messaging", iat: 1_800_000_000, exp: 1_800_003_600 });
  });
  it("builds the message with string data", () => {
    const m = fcmMessage("tok", "Skrim Rail", "Train 12723 is 2 stops from Kazipet.", { type: "rail_near", railTrain: "12723", stopsAway: 2, contentId: null }) as any;
    expect(m.message).toMatchObject({ token: "tok", notification: { title: "Skrim Rail", body: "Train 12723 is 2 stops from Kazipet." }, data: { type: "rail_near", railTrain: "12723", stopsAway: "2" } });
    expect("contentId" in m.message.data).toBe(false);
  });
});

describe("Part 199 — phone push tokens", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const a = `part199-a-${stamp}`;
  const b = `part199-b-${stamp}`;
  const token = `fcm-test-token-${stamp}-abcdefghijklmnop:APA91b`;
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => {
    server = await getTestServer();
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM native_push_tokens WHERE user_id LIKE 'part199-%'`).catch(() => undefined);
  });

  it("registers, moves to the newest owner, and only the owner removes it", async () => {
    expect((await http(a, "POST", "/push/native-tokens", { token, platform: "android" })).status).toBe(201);
    expect((await http(a, "GET", "/push/native-status")).j).toMatchObject({ configured: !!config.nativePush, phones: 1 });
    expect((await http(b, "POST", "/push/native-tokens", { token, platform: "ios" })).status).toBe(201);
    expect((await http(a, "GET", "/push/native-status")).j.phones).toBe(0);
    expect((await http(a, "DELETE", "/push/native-tokens", { token })).j.removed).toBe(false);
    expect((await http(b, "DELETE", "/push/native-tokens", { token })).j.removed).toBe(true);
    expect((await http(a, "POST", "/push/native-tokens", { token: "short", platform: "android" })).status).toBe(400);
    expect((await http(a, "POST", "/push/native-tokens", { token, platform: "windows" })).status).toBe(400);
  });

  it("sending is a quiet no-op when FCM isn't set up", async () => {
    const saved = config.nativePush;
    (config as { nativePush: typeof saved }).nativePush = undefined;
    await expect(deliverNativePush({ id: "x", recipientUserId: a, actorUserId: null, type: "rail_late", contentType: null, contentId: null, metadata: {}, readAt: null, createdAt: new Date().toISOString() })).resolves.toBeUndefined();
    (config as { nativePush: typeof saved }).nativePush = saved;
  });
});
