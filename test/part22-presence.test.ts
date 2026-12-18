// -----------------------------------------------------------------------------
// PART 22 — Real online status (HTTP check-ins) with privacy.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 22 — online status", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const a = `part22-a-${stamp}`, b = `part22-b-${stamp}`, c = `part22-c-${stamp}`;
  beforeAll(async () => {
    server = await getTestServer();
    for (const [u, n] of [[a, "pa"], [b, "pb"], [c, "pc"]]) {
      await fetch(`${server.baseUrl}/users/me`, { method: "PATCH", headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: JSON.stringify({ username: `${n}${stamp}`, displayName: n }) });
    }
  });
  afterAll(async () => {
    await pool.query("DELETE FROM blocked_users WHERE blocker_id LIKE 'part22-%'");
    await pool.query("DELETE FROM users WHERE user_id LIKE 'part22-%'");
  });
  const send = (method: string, path: string, u: string, body?: unknown) =>
    fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const statusOf = async (viewer: string, target: string) => (await (await send("GET", `/presence?userIds=${target}`, viewer)).json()).statuses[target];

  it("checking in makes you online; leaving makes you offline with a last-active time", async () => {
    expect((await statusOf(b, a)).status).toBe("offline");
    await send("POST", "/presence/heartbeat", a, { active: true });
    expect((await statusOf(b, a)).status).toBe("online");
    await send("POST", "/presence/heartbeat", a, { active: false });
    const s = await statusOf(b, a);
    expect(s.status).toBe("offline");
    expect(typeof s.lastActiveAt).toBe("string");
  });

  it("hiding your activity status hides you — and hides others from you", async () => {
    await send("POST", "/presence/heartbeat", a, { active: true });
    await send("POST", "/presence/heartbeat", b, { active: true });
    await send("PUT", "/presence/settings", a, { showActivityStatus: false });
    expect(await statusOf(b, a)).toEqual({ status: "offline", lastActiveAt: null });
    expect((await statusOf(a, b)).status).toBe("offline"); // both ways, like Instagram
    await send("PUT", "/presence/settings", a, { showActivityStatus: true });
    await send("POST", "/presence/heartbeat", a, { active: true });
    expect((await statusOf(b, a)).status).toBe("online");
  });

  it("people who block each other always read as hidden", async () => {
    await send("POST", "/presence/heartbeat", c, { active: true });
    expect((await statusOf(a, c)).status).toBe("online");
    await pool.query("INSERT INTO blocked_users (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [c, a]);
    expect((await statusOf(a, c)).status).toBe("offline");
    expect((await statusOf(c, a)).status).toBe("offline");
  });
});
