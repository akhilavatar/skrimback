// -----------------------------------------------------------------------------
// PART 24 — Real group chats (membership, roles, live-room access).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { PostgresRoomAuthorizationService } from "../src/services/authorizationService.js";

describe("Part 24 — group chats", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [owner, ann, bob, cat, blocker] = ["owner", "ann", "bob", "cat", "blk"].map((n) => `part24-${n}-${stamp}`);
  const auth = new PostgresRoomAuthorizationService();
  beforeAll(async () => {
    server = await getTestServer();
    // Groups only add real accounts (Medium round 2), so these test users get a profile row.
    for (const u of [owner, ann, bob, cat, blocker]) await pool.query(`INSERT INTO users (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`, [u]);
    await pool.query("INSERT INTO blocked_users (blocker_id, blocked_id) VALUES ($1, $2)", [blocker, owner]);
  });
  afterAll(async () => {
    await pool.query("DELETE FROM room_members WHERE user_id LIKE 'part24-%'");
    await pool.query("DELETE FROM rooms WHERE created_by LIKE 'part24-%'");
    await pool.query("DELETE FROM conversations WHERE created_by LIKE 'part24-%'");
    await pool.query("DELETE FROM blocked_users WHERE blocker_id LIKE 'part24-%'");
  });
  const send = (method: string, path: string, u: string, body?: unknown) =>
    fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = async (r: Response) => r.json();
  let gid = "";

  it("creating a group saves it for every member (blocked people are left out)", async () => {
    const r = await send("POST", "/groups", owner, { name: "Telugu Squad", memberIds: [ann, bob, blocker] });
    expect(r.status).toBe(201);
    const g = (await j(r)).group;
    gid = g.conversationId;
    expect(g.myRole).toBe("owner");
    expect(g.members.map((m: any) => [m.userId, m.role])).toEqual([[owner, "owner"], [ann, "member"], [bob, "member"]]);
    const annGroups = (await j(await send("GET", "/groups", ann))).groups;
    expect(annGroups.some((x: any) => x.conversationId === gid && x.memberCount === 3)).toBe(true);
    expect((await send("GET", `/groups/${gid}`, cat)).status).toBe(403); // not a member
  });

  it("roles: members can't manage; owner promotes an admin who can add & remove", async () => {
    expect((await send("POST", `/groups/${gid}/members`, ann, { userIds: [cat] })).status).toBe(403);
    expect((await send("PATCH", `/groups/${gid}`, ann, { name: "Hacked" })).status).toBe(403);
    expect((await send("PATCH", `/groups/${gid}/members/${bob}`, ann, { role: "admin" })).status).toBe(403);
    expect((await j(await send("PATCH", `/groups/${gid}/members/${ann}`, owner, { role: "admin" }))).group.members.find((m: any) => m.userId === ann).role).toBe("admin");
    expect((await j(await send("POST", `/groups/${gid}/members`, ann, { userIds: [cat] }))).group.memberCount).toBe(4);
    expect((await send("DELETE", `/groups/${gid}/members/${owner}`, ann)).status).toBe(403); // can't remove the owner
    expect((await j(await send("PATCH", `/groups/${gid}`, ann, { name: "Telugu Squad 2.0" }))).group.name).toBe("Telugu Squad 2.0");
  });

  it("only current members can join the live room — removal locks you out at once", async () => {
    expect(await auth.canJoinRoom({ userId: cat } as any, gid)).toBe(true);
    await pool.query("INSERT INTO room_members (room_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [gid, cat]).catch(() => {});
    expect((await send("DELETE", `/groups/${gid}/members/${cat}`, ann)).status).toBe(200);
    expect(await auth.canJoinRoom({ userId: cat } as any, gid)).toBe(false); // even as a former room member
    expect(await auth.canJoinRoom({ userId: "part24-stranger" } as any, gid)).toBe(false);
  });

  it("leaving: the owner hands over to an admin; the group ends with the last person", async () => {
    expect((await send("POST", `/groups/${gid}/leave`, owner)).status).toBe(200);
    const g = (await j(await send("GET", `/groups/${gid}`, ann))).group;
    expect(g.members.find((m: any) => m.userId === ann).role).toBe("owner");
    await send("POST", `/groups/${gid}/leave`, bob);
    const last = await j(await send("POST", `/groups/${gid}/leave`, ann));
    expect(last.group).toEqual({ left: true, deleted: true });
    expect((await send("GET", `/groups/${gid}`, ann)).status).toBe(404);
  });
});
