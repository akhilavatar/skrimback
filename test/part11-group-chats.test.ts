// -----------------------------------------------------------------------------
// PART 11 — Group-membership backend (src/groupChatRegistry.ts), live
// against the real server + real Postgres, no mocks.
//
// Covers: create (creator becomes admin), add/remove members, role
// enforcement (only admins can add/remove — self-removal/leave is the one
// exception), GET returns an accurate roster, and a non-member cannot
// query membership of a group they're not in.
// -----------------------------------------------------------------------------

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { freshUserId } from "./helpers/roomHelpers.js";
import { pool } from "../src/db/pool.js";

describe("Part 11 — Group-chat membership backend", () => {
  let server: TestServerHandle;

  beforeAll(async () => {
    server = await getTestServer();
  });

  afterAll(async () => {
    await pool.query("DELETE FROM group_chats WHERE chat_id LIKE '%part11%' OR created_by LIKE 'part11-%'");
  });

  async function createGroupAs(userId: string, chatId?: string): Promise<Response> {
    const accessToken = signAccessToken({ subject: userId });
    return fetch(`${server.baseUrl}/group-chats`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(chatId ? { chatId } : {}),
    });
  }

  async function addMemberAs(userId: string, chatId: string, targetUserId: string, role?: "admin" | "member"): Promise<Response> {
    const accessToken = signAccessToken({ subject: userId });
    return fetch(`${server.baseUrl}/group-chats/${chatId}/members`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(role ? { userId: targetUserId, role } : { userId: targetUserId }),
    });
  }

  async function removeMemberAs(userId: string, chatId: string, targetUserId: string): Promise<Response> {
    const accessToken = signAccessToken({ subject: userId });
    return fetch(`${server.baseUrl}/group-chats/${chatId}/members/${targetUserId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  }

  async function getMembersAs(userId: string, chatId: string): Promise<Response> {
    const accessToken = signAccessToken({ subject: userId });
    return fetch(`${server.baseUrl}/group-chats/${chatId}/members`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  }

  it("creates a group chat (server-generated chatId) and the creator becomes admin", async () => {
    const creator = freshUserId("part11-creator-a");
    const res = await createGroupAs(creator);
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(typeof body.chatId).toBe("string");
    expect(body.createdBy).toBe(creator);

    const membersRes = await getMembersAs(creator, body.chatId);
    expect(membersRes.status).toBe(200);
    const membersBody = await membersRes.json();
    expect(membersBody.members).toEqual([expect.objectContaining({ userId: creator, role: "admin" })]);
  });

  it("creates a group chat with a client-supplied chatId; a duplicate create is rejected 409", async () => {
    const creator = freshUserId("part11-creator-b");
    const chatId = `part11-explicit-${creator}`;
    const firstRes = await createGroupAs(creator, chatId);
    expect(firstRes.status).toBe(201);
    const firstBody = await firstRes.json();
    expect(firstBody.chatId).toBe(chatId);

    const secondRes = await createGroupAs(freshUserId("part11-other"), chatId);
    expect(secondRes.status).toBe(409);
    const secondBody = await secondRes.json();
    expect(secondBody.success).toBe(false);
  });

  it("an admin adds a member, who then appears correctly in the GET roster", async () => {
    const admin = freshUserId("part11-admin-add");
    const member = freshUserId("part11-member-add");
    const createRes = await createGroupAs(admin);
    const { chatId } = await createRes.json();

    const addRes = await addMemberAs(admin, chatId, member);
    expect(addRes.status).toBe(200);
    const addBody = await addRes.json();
    expect(addBody.success).toBe(true);
    expect(addBody.member).toMatchObject({ userId: member, role: "member" });

    const membersRes = await getMembersAs(admin, chatId);
    const membersBody = await membersRes.json();
    expect(membersBody.members).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ userId: admin, role: "admin" }),
        expect.objectContaining({ userId: member, role: "member" }),
      ]),
    );
    expect(membersBody.members.length).toBe(2);
  });

  it("a non-admin member cannot add another member (403)", async () => {
    const admin = freshUserId("part11-admin-noadd");
    const member = freshUserId("part11-member-noadd");
    const outsider = freshUserId("part11-outsider-noadd");
    const createRes = await createGroupAs(admin);
    const { chatId } = await createRes.json();
    await addMemberAs(admin, chatId, member);

    const res = await addMemberAs(member, chatId, outsider);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.success).toBe(false);

    // Confirm the rejected add really didn't happen.
    const membersRes = await getMembersAs(admin, chatId);
    const membersBody = await membersRes.json();
    expect(membersBody.members.some((m: { userId: string }) => m.userId === outsider)).toBe(false);
  });

  it("adding a member to a nonexistent group chat is rejected 404", async () => {
    const res = await addMemberAs(freshUserId("part11-ghost-admin"), "part11-nonexistent-chat-id", freshUserId("part11-ghost-target"));
    expect(res.status).toBe(404);
  });

  it("an admin can remove a non-admin member", async () => {
    const admin = freshUserId("part11-admin-remove");
    const member = freshUserId("part11-member-remove");
    const createRes = await createGroupAs(admin);
    const { chatId } = await createRes.json();
    await addMemberAs(admin, chatId, member);

    const removeRes = await removeMemberAs(admin, chatId, member);
    expect(removeRes.status).toBe(200);
    const removeBody = await removeRes.json();
    expect(removeBody.success).toBe(true);

    const membersRes = await getMembersAs(admin, chatId);
    const membersBody = await membersRes.json();
    expect(membersBody.members).toEqual([expect.objectContaining({ userId: admin, role: "admin" })]);
  });

  it("a member can remove themselves (leave), without being an admin", async () => {
    const admin = freshUserId("part11-admin-leave");
    const member = freshUserId("part11-member-leave");
    const createRes = await createGroupAs(admin);
    const { chatId } = await createRes.json();
    await addMemberAs(admin, chatId, member);

    const leaveRes = await removeMemberAs(member, chatId, member);
    expect(leaveRes.status).toBe(200);

    const membersRes = await getMembersAs(admin, chatId);
    const membersBody = await membersRes.json();
    expect(membersBody.members.some((m: { userId: string }) => m.userId === member)).toBe(false);
  });

  it("a non-admin member cannot remove a DIFFERENT member (403) — self-removal is the only exception", async () => {
    const admin = freshUserId("part11-admin-noremove");
    const memberA = freshUserId("part11-member-noremove-a");
    const memberB = freshUserId("part11-member-noremove-b");
    const createRes = await createGroupAs(admin);
    const { chatId } = await createRes.json();
    await addMemberAs(admin, chatId, memberA);
    await addMemberAs(admin, chatId, memberB);

    const res = await removeMemberAs(memberA, chatId, memberB);
    expect(res.status).toBe(403);

    const membersRes = await getMembersAs(admin, chatId);
    const membersBody = await membersRes.json();
    expect(membersBody.members.some((m: { userId: string }) => m.userId === memberB)).toBe(true);
  });

  it("cannot remove the last remaining admin while other members are still in the group (409)", async () => {
    const admin = freshUserId("part11-admin-lastadmin");
    const member = freshUserId("part11-member-lastadmin");
    const createRes = await createGroupAs(admin);
    const { chatId } = await createRes.json();
    await addMemberAs(admin, chatId, member);

    const res = await removeMemberAs(admin, chatId, admin);
    expect(res.status).toBe(409);

    const membersRes = await getMembersAs(admin, chatId);
    const membersBody = await membersRes.json();
    expect(membersBody.members.some((m: { userId: string }) => m.userId === admin)).toBe(true);
  });

  it("the sole admin CAN leave once they are the group's only remaining member", async () => {
    const admin = freshUserId("part11-admin-solo-leave");
    const createRes = await createGroupAs(admin);
    const { chatId } = await createRes.json();

    const res = await removeMemberAs(admin, chatId, admin);
    expect(res.status).toBe(200);
  });

  it("an admin re-adding an existing member with role: 'admin' promotes them (upsert)", async () => {
    const admin = freshUserId("part11-admin-promote");
    const member = freshUserId("part11-member-promote");
    const createRes = await createGroupAs(admin);
    const { chatId } = await createRes.json();
    await addMemberAs(admin, chatId, member);

    const promoteRes = await addMemberAs(admin, chatId, member, "admin");
    expect(promoteRes.status).toBe(200);
    const promoteBody = await promoteRes.json();
    expect(promoteBody.member).toMatchObject({ userId: member, role: "admin" });

    const membersRes = await getMembersAs(admin, chatId);
    const membersBody = await membersRes.json();
    expect(membersBody.members).toEqual(
      expect.arrayContaining([expect.objectContaining({ userId: member, role: "admin" })]),
    );
  });

  it("GET /group-chats/:chatId/members returns an accurate {userId, role, joinedAt}[] roster", async () => {
    const admin = freshUserId("part11-admin-roster");
    const memberA = freshUserId("part11-member-roster-a");
    const memberB = freshUserId("part11-member-roster-b");
    const createRes = await createGroupAs(admin);
    const { chatId } = await createRes.json();
    await addMemberAs(admin, chatId, memberA);
    await addMemberAs(admin, chatId, memberB, "admin");

    const res = await getMembersAs(admin, chatId);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.chatId).toBe(chatId);
    expect(body.members.length).toBe(3);
    for (const m of body.members) {
      expect(typeof m.userId).toBe("string");
      expect(["admin", "member"]).toContain(m.role);
      expect(typeof m.joinedAt).toBe("string");
    }
    expect(body.members.find((m: { userId: string }) => m.userId === admin).role).toBe("admin");
    expect(body.members.find((m: { userId: string }) => m.userId === memberA).role).toBe("member");
    expect(body.members.find((m: { userId: string }) => m.userId === memberB).role).toBe("admin");
  });

  it("a non-member cannot query membership of a group they're not in (403)", async () => {
    const admin = freshUserId("part11-admin-private");
    const outsider = freshUserId("part11-outsider-private");
    const createRes = await createGroupAs(admin);
    const { chatId } = await createRes.json();

    const res = await getMembersAs(outsider, chatId);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.success).toBe(false);
  });

  it("GET members for a nonexistent group chat is rejected 404", async () => {
    const res = await getMembersAs(freshUserId("part11-ghost-getter"), "part11-nonexistent-for-get");
    expect(res.status).toBe(404);
  });

  it("removing a member from a nonexistent group chat is rejected 404", async () => {
    const res = await removeMemberAs(freshUserId("part11-ghost-remover"), "part11-nonexistent-for-remove", freshUserId("part11-ghost-target-2"));
    expect(res.status).toBe(404);
  });

  it("floods past the per-requester create rate-limit bucket and gets RATE_LIMITED (429)", async () => {
    const userId = freshUserId("part11-flood");
    const statuses: number[] = [];
    for (let i = 0; i < 15; i++) {
      const res = await createGroupAs(userId);
      statuses.push(res.status);
    }
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
    for (const status of statuses) {
      expect([201, 429]).toContain(status);
    }
  }, 20_000);
});
