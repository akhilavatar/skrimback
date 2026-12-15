// -----------------------------------------------------------------------------
// PART 67 — Medium round 2 (groups): description, rules and type are saved;
// adding people reports who was skipped (unknown or blocked with anyone in
// the group); the owner can delete a group; invite links can be turned off,
// limited and expire; removed people can't rejoin by link.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 67 — Medium round 2: groups", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [a, b, c, d, e] = ["a", "b", "c", "d", "e"].map((n) => `part67-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    for (const [u, name] of [[a, "Alpha"], [b, "Bravo"], [c, "Charlie"], [d, "Delta"], [e, "Echo"]] as const) {
      await http("PATCH", "/users/me", u, { username: `p67${name.toLowerCase()}${stamp}`.slice(0, 30), displayName: name });
    }
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM conversations WHERE created_by LIKE 'part67-%'`);
    await pool.query(`DELETE FROM blocked_users WHERE blocker_id LIKE 'part67-%'`);
  });

  it("saves description, rules and type, and shows them to members", async () => {
    const made = await http("POST", "/groups", a, { name: "Trek club", memberIds: [b], description: "Weekend treks", rules: "Be kind", visibility: "public" });
    expect(made.status).toBe(201);
    const id = made.j.group.conversationId;
    const seen = await http("GET", `/groups/${id}`, b);
    expect(seen.j.group).toMatchObject({ description: "Weekend treks", rules: "Be kind", visibility: "public" });
    const listed = ((await http("GET", "/groups", b)).j.groups as any[]).find((g) => g.conversationId === id);
    expect(listed.description).toBe("Weekend treks");
    const changed = await http("PATCH", `/groups/${id}`, a, { description: null, visibility: "private" });
    expect(changed.j.group).toMatchObject({ description: null, rules: "Be kind", visibility: "private" });
  });

  it("reports who was skipped when adding: unknown ids and people blocked with any member", async () => {
    const made = await http("POST", "/groups", a, { name: "Skip test", memberIds: [b] });
    const id = made.j.group.conversationId;
    // Charlie blocked Bravo (not the admin): Charlie can't join a group Bravo is in.
    expect((await http("POST", `/blocked-users/${b}`, c)).status).toBeLessThan(300);
    const added = await http("POST", `/groups/${id}/members`, a, { userIds: [c, d, `part67-nobody-${stamp}`, b] });
    expect(added.status).toBe(200);
    const skipped = added.j.group.skipped as { userId: string; reason: string }[];
    expect(skipped).toEqual(expect.arrayContaining([
      { userId: c, reason: "blocked" },
      { userId: `part67-nobody-${stamp}`, reason: "not_found" },
      { userId: b, reason: "already_member" },
    ]));
    expect(added.j.group.members.map((m: any) => m.userId)).toContain(d);
    expect(added.j.group.members.map((m: any) => m.userId)).not.toContain(c);
  });

  it("only the owner can delete a group, and it's gone for everyone", async () => {
    const made = await http("POST", "/groups", a, { name: "Delete me", memberIds: [b, d] });
    const id = made.j.group.conversationId;
    await http("PATCH", `/groups/${id}/members/${b}`, a, { role: "admin" });
    expect((await http("DELETE", `/groups/${id}`, b)).status).toBe(403);
    expect((await http("DELETE", `/groups/${id}`, a)).status).toBe(200);
    expect((await http("GET", `/groups/${id}`, d)).status).toBe(404);
  });

  it("rejects a group photo that wasn't uploaded through the app", async () => {
    const bad = await http("POST", "/groups", a, { name: "Bad photo", memberIds: [b], avatarUrl: "ftp://evil.example/x.png" });
    expect(bad.status).toBe(400);
  });

  it("invite links: not made just by looking, can be off, limited, and removed people can't rejoin", async () => {
    const made = await http("POST", "/groups", a, { name: "Link test", memberIds: [b] });
    const id = made.j.group.conversationId;
    const look = await http("GET", `/groups/${id}/invite-link`, a);
    expect(look.j.link.token).toBeNull();
    expect((await http("GET", `/groups/${id}/invite-link`, b)).status).toBe(403);

    const created = await http("POST", `/groups/${id}/invite-link`, a, {});
    const token = created.j.token as string;
    expect(token).toBeTruthy();
    await http("PATCH", `/groups/${id}/invite-link`, a, { maxUses: 1 });
    expect((await http("POST", `/group-invites/${token}/join`, d)).status).toBe(200);
    // Used up after one join.
    expect((await http("POST", `/group-invites/${token}/join`, e)).status).toBe(404);

    // Removed people can't come back by link, even after a reset.
    expect((await http("DELETE", `/groups/${id}/members/${d}`, a)).status).toBe(200);
    const reset = await http("PATCH", `/groups/${id}/invite-link`, a, { reset: true, maxUses: null });
    const back = await http("POST", `/group-invites/${reset.j.link.token}/join`, d);
    expect(back.status).toBe(403);
    expect(back.j.code).toBe("REMOVED_FROM_GROUP");

    // Turned off: the link stops working; on again: it works.
    await http("PATCH", `/groups/${id}/invite-link`, a, { enabled: false });
    expect((await http("GET", `/group-invites/${reset.j.link.token}`, e)).status).toBe(404);
    await http("PATCH", `/groups/${id}/invite-link`, a, { enabled: true });
    expect((await http("POST", `/group-invites/${reset.j.link.token}/join`, e)).status).toBe(200);

    // An admin adding the removed person back lifts the ban.
    await http("POST", `/groups/${id}/members`, a, { userIds: [d] });
    const ban = await pool.query(`SELECT 1 FROM group_bans WHERE conversation_id = $1 AND user_id = $2`, [id, d]);
    expect(ban.rowCount).toBe(0);

    // Expired links stop working.
    await pool.query(`UPDATE group_invite_links SET expires_at = now() - interval '1 minute' WHERE conversation_id = $1`, [id]);
    expect((await http("GET", `/group-invites/${reset.j.link.token}`, c)).status).toBe(404);
  });
});
