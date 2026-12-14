// -----------------------------------------------------------------------------
// PART 34 — Veil fixes: a real list of your Veil chats (instead of made-up
// demo chats), names/photos on invites, leaving a Veil chat for real.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 34 — Veil fixes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [a, b, c] = ["a", "b", "c"].map((n) => `part34-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const roomAB = `veil-${[a, b].sort().join(":")}`;

  beforeAll(async () => {
    server = await getTestServer();
    for (const [u, name] of [[a, "Alpha"], [b, "Bravo"], [c, "Charlie"]] as const) {
      await http("PATCH", "/users/me", u, { username: `p34${name.toLowerCase()}${stamp}`.slice(0, 30), displayName: name });
    }
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM veil_invites WHERE sender_user_id LIKE 'part34-%' OR recipient_user_id LIKE 'part34-%'`);
    await pool.query(`DELETE FROM call_invites WHERE room_id LIKE 'veil-part34-%'`);
    await pool.query(`DELETE FROM room_members WHERE room_id LIKE 'veil-part34-%'`);
    await pool.query(`DELETE FROM blocked_users WHERE blocker_id LIKE 'part34-%'`);
  });

  it("pending and sent invites carry the other person's real name", async () => {
    const sent = await http("POST", "/veil-invites", a, { recipientUserId: b });
    expect(sent.status).toBe(201);
    const pending = (await http("GET", "/veil-invites/pending", b)).j.invites;
    expect(pending[0].counterpart).toMatchObject({ userId: a, displayName: "Alpha" });
    const out = (await http("GET", "/veil-invites/sent", a)).j.invites;
    expect(out[0].counterpart).toMatchObject({ userId: b, displayName: "Bravo" });
  });

  it("an accepted invite shows up as a real Veil chat for both people (and only them)", async () => {
    expect((await http("GET", "/veil-invites/connections", a)).j.connections).toEqual([]);
    const inviteId = (await http("GET", "/veil-invites/pending", b)).j.invites[0].id;
    expect((await http("POST", `/veil-invites/${inviteId}/accept`, b)).status).toBe(200);

    const forA = (await http("GET", "/veil-invites/connections", a)).j.connections;
    const forB = (await http("GET", "/veil-invites/connections", b)).j.connections;
    expect(forA).toHaveLength(1);
    expect(forA[0]).toMatchObject({ roomId: roomAB, counterpart: { userId: b, displayName: "Bravo" } });
    expect(forB[0]).toMatchObject({ roomId: roomAB, counterpart: { userId: a, displayName: "Alpha" } });
    expect((await http("GET", "/veil-invites/connections", c)).j.connections).toEqual([]);
  });

  it("a block hides the Veil chat", async () => {
    await pool.query(`INSERT INTO blocked_users (blocker_id, blocked_id) VALUES ($1, $2)`, [b, a]);
    expect((await http("GET", "/veil-invites/connections", a)).j.connections).toEqual([]);
    await pool.query(`DELETE FROM blocked_users WHERE blocker_id = $1 AND blocked_id = $2`, [b, a]);
    expect((await http("GET", "/veil-invites/connections", a)).j.connections).toHaveLength(1);
  });

  it("leaving ends the Veil chat for both people and closes the room; they can invite again", async () => {
    const roomAccess = async () =>
      Number((await pool.query(`SELECT COUNT(*)::int AS n FROM call_invites WHERE room_id = $1`, [roomAB])).rows[0].n);
    expect(await roomAccess()).toBeGreaterThan(0);

    expect((await http("DELETE", `/veil-invites/connections/${b}`, c)).status).toBe(404); // not c's chat
    expect((await http("DELETE", `/veil-invites/connections/${b}`, a)).status).toBe(200);
    expect((await http("GET", "/veil-invites/connections", a)).j.connections).toEqual([]);
    expect((await http("GET", "/veil-invites/connections", b)).j.connections).toEqual([]);
    expect(await roomAccess()).toBe(0);
    expect((await http("DELETE", `/veil-invites/connections/${b}`, a)).status).toBe(404);

    const again = await http("POST", "/veil-invites", b, { recipientUserId: a });
    expect(again.status).toBe(201);
    expect(again.j.outcome).toBe("pending");
  });
});
