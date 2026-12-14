// -----------------------------------------------------------------------------
// PART 12 — Notifications backend (src/notificationsRegistry.ts), live
// against the real server + real Postgres, no mocks.
//
// Covers: list returns empty for a fresh user; a real notification (via
// the worlds-approval wiring, worldsService.ts's approveJoinRequest) is
// created and shows up in the recipient's list; mark-read flips read_at
// and drops the unread count; mark-read on someone else's notification
// 404s; mark-all-read zeroes the unread count; a self-notification
// (recipientUserId === actorUserId) is silently skipped.
// -----------------------------------------------------------------------------

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { freshUserId } from "./helpers/roomHelpers.js";
import { pool } from "../src/db/pool.js";
import { createNotification } from "../src/services/notificationsService.js";

describe("Part 12 — Notifications backend", () => {
  let server: TestServerHandle;

  beforeAll(async () => {
    server = await getTestServer();
  });

  afterAll(async () => {
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'part12-%' OR actor_user_id LIKE 'part12-%'");
    await pool.query("DELETE FROM worlds WHERE owner_user_id LIKE 'part12-%'");
  });

  function authHeaders(userId: string): Record<string, string> {
    return { Authorization: `Bearer ${signAccessToken({ subject: userId })}` };
  }

  // The server makes the World's id (fix round 3); the test reads it back.
  async function createWorldAs(userId: string, name: string, isPrivate: boolean): Promise<{ status: number; worldId: string }> {
    const res = await fetch(`${server.baseUrl}/worlds`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders(userId) },
      body: JSON.stringify({ name, isPrivate }),
    });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, worldId: body?.world?.worldId ?? "" };
  }

  async function requestJoinAs(userId: string, worldId: string): Promise<Response> {
    return fetch(`${server.baseUrl}/skrimchat-world-members/request-join`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders(userId) },
      body: JSON.stringify({ worldId }),
    });
  }

  async function approveAs(userId: string, worldId: string, requesterId: string): Promise<Response> {
    return fetch(`${server.baseUrl}/skrimchat-world-members/${worldId}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders(userId) },
      body: JSON.stringify({ requesterId }),
    });
  }

  async function listNotificationsAs(userId: string): Promise<Response> {
    return fetch(`${server.baseUrl}/notifications`, { headers: authHeaders(userId) });
  }

  async function unreadCountAs(userId: string): Promise<Response> {
    return fetch(`${server.baseUrl}/notifications/unread-count`, { headers: authHeaders(userId) });
  }

  async function markReadAs(userId: string, notificationId: string): Promise<Response> {
    return fetch(`${server.baseUrl}/notifications/${notificationId}/read`, {
      method: "PATCH",
      headers: authHeaders(userId),
    });
  }

  async function markAllReadAs(userId: string): Promise<Response> {
    return fetch(`${server.baseUrl}/notifications/read-all`, { method: "POST", headers: authHeaders(userId) });
  }

  it("returns 401 with no auth header", async () => {
    const res = await fetch(`${server.baseUrl}/notifications`);
    expect(res.status).toBe(401);
  });

  it("lists empty for a fresh user with no notifications", async () => {
    const user = freshUserId("part12-fresh");
    const res = await listNotificationsAs(user);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.notifications).toEqual([]);

    const countRes = await unreadCountAs(user);
    expect(countRes.status).toBe(200);
    const countBody = await countRes.json();
    expect(countBody.count).toBe(0);
  });

  it("a real world-join-approval creates a notification the recipient can list", async () => {
    const owner = freshUserId("part12-owner");
    const requester = freshUserId("part12-requester");
    const createRes = await createWorldAs(owner, `part12-world-${owner}`, true);
    expect(createRes.status).toBe(201);
    const worldId = createRes.worldId;

    const requestRes = await requestJoinAs(requester, worldId);
    expect(requestRes.status).toBe(202);

    const approveRes = await approveAs(owner, worldId, requester);
    expect(approveRes.status).toBe(200);

    const listRes = await listNotificationsAs(requester);
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.notifications.length).toBe(1);
    const notification = listBody.notifications[0];
    expect(notification.recipientUserId).toBe(requester);
    expect(notification.actorUserId).toBe(owner);
    expect(notification.type).toBe("world_join_approved");
    expect(notification.contentType).toBe("world");
    expect(notification.contentId).toBe(worldId);
    expect(notification.readAt).toBeNull();
    expect(typeof notification.id).toBe("string");
    expect(typeof notification.createdAt).toBe("string");

    const countRes = await unreadCountAs(requester);
    const countBody = await countRes.json();
    expect(countBody.count).toBe(1);

    // The owner (actor) got no notification of their own approval — only
    // the earlier "someone asked to join" one (Worlds fixes).
    const ownerListRes = await listNotificationsAs(owner);
    const ownerListBody = await ownerListRes.json();
    expect(ownerListBody.notifications.map((n: any) => n.type)).toEqual(["world_join_request"]);
  });

  it("mark-read flips read_at and the unread count drops", async () => {
    const recipient = freshUserId("part12-markread");
    const actor = freshUserId("part12-markread-actor");
    const created = await createNotification({
      recipientUserId: recipient,
      actorUserId: actor,
      type: "test_type",
      contentType: "test_content",
      contentId: "abc",
    });
    expect(created).not.toBeNull();

    const beforeCount = await unreadCountAs(recipient);
    expect((await beforeCount.json()).count).toBe(1);

    const markRes = await markReadAs(recipient, created!.id);
    expect(markRes.status).toBe(200);
    const markBody = await markRes.json();
    expect(markBody.success).toBe(true);

    const afterCount = await unreadCountAs(recipient);
    expect((await afterCount.json()).count).toBe(0);

    const listRes = await listNotificationsAs(recipient);
    const listBody = await listRes.json();
    const found = listBody.notifications.find((n: { id: string }) => n.id === created!.id);
    expect(found.readAt).not.toBeNull();
  });

  it("mark-read on someone else's notification 404s and leaves it unread", async () => {
    const recipient = freshUserId("part12-notyours-recipient");
    const outsider = freshUserId("part12-notyours-outsider");
    const created = await createNotification({
      recipientUserId: recipient,
      actorUserId: null,
      type: "test_type",
    });
    expect(created).not.toBeNull();

    const res = await markReadAs(outsider, created!.id);
    expect(res.status).toBe(404);

    const countRes = await unreadCountAs(recipient);
    expect((await countRes.json()).count).toBe(1);
  });

  it("mark-read on a nonexistent notification 404s", async () => {
    const user = freshUserId("part12-ghost-marker");
    const res = await markReadAs(user, "00000000-0000-0000-0000-000000000000");
    expect(res.status).toBe(404);
  });

  it("mark-all-read zeroes the unread count", async () => {
    const recipient = freshUserId("part12-markall");
    await createNotification({ recipientUserId: recipient, actorUserId: null, type: "a" });
    await createNotification({ recipientUserId: recipient, actorUserId: null, type: "b" });
    await createNotification({ recipientUserId: recipient, actorUserId: null, type: "c" });

    const beforeCount = await unreadCountAs(recipient);
    expect((await beforeCount.json()).count).toBe(3);

    const res = await markAllReadAs(recipient);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.updated).toBe(3);

    const afterCount = await unreadCountAs(recipient);
    expect((await afterCount.json()).count).toBe(0);
  });

  it("a self-notification (recipientUserId === actorUserId) is silently skipped", async () => {
    const user = freshUserId("part12-self");
    const result = await createNotification({
      recipientUserId: user,
      actorUserId: user,
      type: "self_action",
    });
    expect(result).toBeNull();

    const countRes = await unreadCountAs(user);
    expect((await countRes.json()).count).toBe(0);
  });
});
