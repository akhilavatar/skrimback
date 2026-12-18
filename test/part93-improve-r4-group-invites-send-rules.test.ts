// -----------------------------------------------------------------------------
// PART 93 — Improvements round 4: invite links that need an admin's approval
// (CON-I32), and admin-only sending and slow mode for groups (CON-I34).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { groupSendRules } from "../src/services/groupsService.js";
import { slowModeDecision, checkSlowMode, SLOW_MODE_BURST_MS } from "../src/redis/groupSlowMode.js";
import { connectClient } from "./helpers/wsClient.js";
import { joinRoom } from "./helpers/roomHelpers.js";

describe("Part 93 — round 4 group invites and send rules", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [a, b, c, d] = ["a", "b", "c", "d"].map((n) => `part93-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  let groupId = "";

  beforeAll(async () => {
    server = await getTestServer();
    for (const [u, name] of [[a, "Alpha"], [b, "Bravo"], [c, "Charlie"], [d, "Delta"]] as const) {
      await http("PATCH", "/users/me", u, { username: `p93${name.toLowerCase()}${stamp}`.slice(0, 30), displayName: name });
    }
    const g = await http("POST", "/groups", a, { name: "P93 Group", memberIds: [b] });
    expect(g.status).toBe(201);
    groupId = g.j.group.conversationId;
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM conversations WHERE conversation_id = $1`, [groupId]);
  });

  it("an approval link keeps people waiting until an admin says yes or no", async () => {
    const made = await http("POST", `/groups/${groupId}/invite-link`, a);
    const token = made.j.token as string;
    const set = await http("PATCH", `/groups/${groupId}/invite-link`, a, { requireApproval: true });
    expect(set.status).toBe(200);
    expect(set.j.link.requireApproval).toBe(true);
    expect((await http("PATCH", `/groups/${groupId}/invite-link`, b, { requireApproval: false })).status).toBe(403);

    expect((await http("GET", `/group-invites/${token}`, c)).j.group).toMatchObject({ requiresApproval: true, requested: false });
    const asked = await http("POST", `/group-invites/${token}/join`, c);
    expect(asked.status).toBe(202);
    expect(asked.j.requested).toBe(true);
    expect((await http("GET", `/group-invites/${token}`, c)).j.group.requested).toBe(true);
    await http("POST", `/group-invites/${token}/join`, d);

    // Not a member yet; the link's use isn't counted yet.
    expect((await http("GET", `/groups/${groupId}`, c)).status).toBe(403);
    const link = (await http("GET", `/groups/${groupId}/invite-link`, a)).j.link;
    expect(link).toMatchObject({ uses: 0, pendingRequests: 2 });

    expect((await http("GET", `/groups/${groupId}/join-requests`, b)).status).toBe(403);
    const list = (await http("GET", `/groups/${groupId}/join-requests`, a)).j.requests;
    expect(list.map((x: any) => x.userId).sort()).toEqual([c, d].sort());
    expect(list.find((x: any) => x.userId === c).displayName).toBe("Charlie");

    expect((await http("POST", `/groups/${groupId}/join-requests/${c}`, b, { approve: true })).status).toBe(403);
    expect((await http("POST", `/groups/${groupId}/join-requests/${c}`, a, { approve: true })).j.outcome).toBe("approved");
    expect((await http("GET", `/groups/${groupId}`, c)).status).toBe(200);
    expect((await http("POST", `/groups/${groupId}/join-requests/${d}`, a, { approve: false })).j.outcome).toBe("declined");
    expect((await http("GET", `/groups/${groupId}`, d)).status).toBe(403);
    expect((await http("POST", `/groups/${groupId}/join-requests/${d}`, a, { approve: true })).status).toBe(404);
    expect((await http("GET", `/groups/${groupId}/invite-link`, a)).j.link).toMatchObject({ uses: 1, pendingRequests: 0 });
    expect((await http("POST", `/groups/${groupId}/join-requests/${c}`, a, { nope: 1 })).status).toBe(400);
  });

  it("admins turn on admin-only sending and slow mode; members can't", async () => {
    expect((await http("PATCH", `/groups/${groupId}`, b, { onlyAdminsSend: true })).status).toBe(403);
    expect((await http("PATCH", `/groups/${groupId}`, a, { slowModeSeconds: 7 })).status).toBe(400);
    const r = await http("PATCH", `/groups/${groupId}`, a, { onlyAdminsSend: true, slowModeSeconds: 30 });
    expect(r.status).toBe(200);
    expect(r.j.group).toMatchObject({ onlyAdminsSend: true, slowModeSeconds: 30 });
    expect(await groupSendRules(groupId, b)).toEqual({ role: "member", onlyAdminsSend: true, slowModeSeconds: 30 });
    expect((await groupSendRules(groupId, d)).role).toBeNull();
    await http("PATCH", `/groups/${groupId}`, a, { onlyAdminsSend: false, slowModeSeconds: 0 });
    expect((await http("GET", `/groups/${groupId}`, b)).j.group).toMatchObject({ onlyAdminsSend: false, slowModeSeconds: 0 });
  });

  it("slow mode lets one message (and its split frames) through, then waits", async () => {
    expect(slowModeDecision(null, 1000, 30)).toEqual({ allow: true, startNew: true });
    expect(slowModeDecision(1000, 1000 + SLOW_MODE_BURST_MS - 1, 30)).toEqual({ allow: true, startNew: false });
    expect(slowModeDecision(1000, 1000 + 5000, 30)).toEqual({ allow: false, retryAfterSeconds: 25 });
    expect(slowModeDecision(1000, 1000 + 30_000, 30)).toEqual({ allow: true, startNew: true });
    expect(slowModeDecision(null, 1000, 0)).toEqual({ allow: true, startNew: false });

    const now = Date.now();
    expect(await checkSlowMode(groupId, b, 10, now)).toBe(0);
    expect(await checkSlowMode(groupId, b, 10, now + 500)).toBe(0);
    expect(await checkSlowMode(groupId, b, 10, now + 4000)).toBe(6);
  });

  it("in a 1:1 chat, typing also reaches the other person's chat list (CON-I19)", async () => {
    const roomId = `chat_${[a, b].sort().join("_")}`;
    const ca = await joinRoom(server.wsUrl, a, roomId);
    const listB = await connectClient(server.wsUrl, signAccessToken({ subject: b }), b);
    try {
      ca.send({ type: "typing", isTyping: true });
      const got = await listB.waitFor((m: any) => m.type === "inbox-typing");
      expect(got).toMatchObject({ userId: a, isTyping: true, roomId });
      // Once B is in the chat itself, the chat's own indicator is enough.
      const cb = await joinRoom(server.wsUrl, b, roomId);
      const before = listB.received.filter((m: any) => m.type === "inbox-typing").length;
      ca.send({ type: "typing", isTyping: false });
      await cb.waitFor((m: any) => m.type === "typing-update" && m.isTyping === false);
      await new Promise((r) => setTimeout(r, 200));
      expect(listB.received.filter((m: any) => m.type === "inbox-typing").length).toBe(before);
      cb.close();
    } finally {
      ca.close();
      listB.close();
    }
  });
});
