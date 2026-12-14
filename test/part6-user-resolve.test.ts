// -----------------------------------------------------------------------------
// PART 6 — GET /users/resolve (src/userResolveRegistry.ts), live against the
// real server.
//
// Unlike backup-code redeem / QR-pairing (Part 1's INTENTIONALLY_PUBLIC_ROUTES),
// this route requires requireJwtAuth — its accessToken-only enforcement is
// proven generically by Part 1's full-sweep/representative tables (this
// route is now included in both). This file covers what's specific to the
// route itself: the actual username -> sub resolution (needs the
// cognitoAdminMock helper — see that file's module doc comment for why no
// such mocking existed in this repo before now), enumeration-safety of the
// not-found response, and its dedicated rate-limit buckets
// (config.userResolveRateLimits).
// -----------------------------------------------------------------------------

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken, signIdToken } from "./helpers/testAuth.js";
import { freshUserId } from "./helpers/roomHelpers.js";
import { installCognitoAdminMock, uninstallCognitoAdminMock } from "./helpers/cognitoAdminMock.js";

describe("Part 6 — GET /users/resolve", () => {
  let server: TestServerHandle;
  const knownUsername = "part6-known-username";
  const knownSub = "part6-known-sub-11111111-2222-3333-4444-555555555555";

  beforeAll(async () => {
    server = await getTestServer();
    installCognitoAdminMock([{ queriedAs: knownUsername, sub: knownSub, canonicalUsername: knownUsername }]);
  });

  afterAll(() => {
    uninstallCognitoAdminMock();
  });

  async function resolveAs(requesterId: string, username: string): Promise<Response> {
    const accessToken = signAccessToken({ subject: requesterId });
    return fetch(`${server.baseUrl}/users/resolve?username=${encodeURIComponent(username)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  }

  it("resolves a real, known username to its correct sub, and returns ONLY {success, sub} — no username/email/phone", async () => {
    const requesterId = freshUserId("part6-happy-requester");
    const res = await resolveAs(requesterId, knownUsername);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ success: true, sub: knownSub });
    expect(Object.keys(body).sort()).toEqual(["sub", "success"]);
  });

  it("a nonexistent username fails with 404 and a generic message", async () => {
    const requesterId = freshUserId("part6-notfound-requester");
    const res = await resolveAs(requesterId, "part6-nonexistent-username-abc");
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(typeof body.error).toBe("string");
  });

  it("two different nonexistent usernames produce an IDENTICAL response shape (status + body) — no enumeration-distinguishing detail leaks", async () => {
    const requesterId = freshUserId("part6-indistinguishable-requester");
    const [resA, resB] = await Promise.all([
      resolveAs(requesterId, "part6-nonexistent-username-one"),
      resolveAs(requesterId, "part6-nonexistent-username-two"),
    ]);
    expect(resA.status).toBe(resB.status);
    const [bodyA, bodyB] = await Promise.all([resA.json(), resB.json()]);
    expect(bodyA).toEqual(bodyB);
  });

  it("missing username query param -> 400 (distinct failure class from 'not found', doesn't depend on any username's existence)", async () => {
    const requesterId = freshUserId("part6-missing-param-requester");
    const accessToken = signAccessToken({ subject: requesterId });
    const res = await fetch(`${server.baseUrl}/users/resolve`, { headers: { Authorization: `Bearer ${accessToken}` } });
    expect(res.status).toBe(400);
  });

  it("idToken -> 401, accessToken -> not 401 (no id-token fallback, same enforcement as every other checkpoint)", async () => {
    const requesterId = freshUserId("part6-token-type-requester");
    const idToken = signIdToken({ subject: requesterId });
    const accessToken = signAccessToken({ subject: requesterId });

    const idTokenRes = await fetch(`${server.baseUrl}/users/resolve?username=${knownUsername}`, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    expect(idTokenRes.status).toBe(401);

    const accessTokenRes = await fetch(`${server.baseUrl}/users/resolve?username=${knownUsername}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(accessTokenRes.status).not.toBe(401);
  });

  it("floods past the per-requester rate-limit bucket (default 20/60s) and gets RATE_LIMITED (429)", async () => {
    const requesterId = freshUserId("part6-flood-requester");
    const statuses: number[] = [];
    for (let i = 0; i < 30; i++) {
      const res = await resolveAs(requesterId, `part6-flood-nonexistent-${i}`);
      statuses.push(res.status);
    }
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
    // Every response is either a normal outcome (404 here, since none of
    // these usernames resolve) or 429 — never a 500/crash under flooding.
    for (const status of statuses) {
      expect([404, 429]).toContain(status);
    }
  }, 20_000);
});
