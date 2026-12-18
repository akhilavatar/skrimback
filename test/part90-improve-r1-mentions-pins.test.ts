// -----------------------------------------------------------------------------
// PART 90 — Improvements round 1 (chats):
//   * CON-I27 @mentions: a group message can name members it mentions; the
//     server marks them (never the sender, non-members or blocked people) and
//     the chat list shows an unread @ until they open the chat.
//   * CON-I28 pinned announcement: owner/admins pin one message id per group;
//     everyone sees it in the group details; plain members can't change it.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { joinRoom } from "./helpers/roomHelpers.js";
import type { TestClient } from "./helpers/wsClient.js";
import { pool } from "../src/db/pool.js";
import { recordMentions } from "../src/services/groupsService.js";
import { groupEnvelopesMessageSchema } from "../src/validators/messageSchemas.js";

describe("Part 90 — improvements round 1: @mentions and pinned announcement", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [owner, ann, bob, cat, out] = ["owner", "ann", "bob", "cat", "out"].map((n) => `part81-${n}-${stamp}`);
  const clients: TestClient[] = [];
  let gid = "";
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const env = (tag: string) => ({ ratchet: { header: { dhPublicKey: "k", previousChainLength: 0, messageNumber: 0 }, iv: "aXY=", ciphertext: tag } });
  const mentionFlag = async (u: string) => {
    const list = await http("GET", "/conversations", u);
    return list.j.conversations.find((c: any) => c.conversationId === gid)?.hasUnreadMention;
  };

  beforeAll(async () => {
    server = await getTestServer();
    await pool.query(
      `INSERT INTO users (user_id, username, display_name) VALUES ($1,$2,'Owner'),($3,$4,'Ann'),($5,$6,'Bob'),($7,$8,'Cat'),($9,$10,'Out') ON CONFLICT DO NOTHING`,
      [owner, `o81${stamp}`, ann, `a81${stamp}`, bob, `b81${stamp}`, cat, `c81${stamp}`, out, `x81${stamp}`],
    ).catch(() => undefined);
    const made = await http("POST", "/groups", owner, { name: "Mention crew", memberIds: [ann, bob, cat] });
    gid = made.j.group.conversationId;
    await pool.query(`INSERT INTO blocked_users (blocker_id, blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [cat, owner]);
  });
  afterAll(async () => {
    for (const c of clients) c.close();
    await pool.query("DELETE FROM blocked_users WHERE blocker_id LIKE 'part81-%'");
    await pool.query("DELETE FROM room_members WHERE user_id LIKE 'part81-%'");
    await pool.query("DELETE FROM rooms WHERE created_by LIKE 'part81-%'");
    await pool.query("DELETE FROM conversations WHERE created_by LIKE 'part81-%'");
    await pool.query("DELETE FROM users WHERE user_id LIKE 'part81-%'").catch(() => undefined);
  });

  it("accepts a mentions list on group envelopes and refuses bad ids", () => {
    const base = { type: "group-envelopes", senderDeviceId: "d1", envelopes: [{ targetUserId: ann, targetDeviceId: "da", envelope: env("x") }] };
    expect(groupEnvelopesMessageSchema.safeParse({ ...base, mentions: [ann] }).success).toBe(true);
    expect(groupEnvelopesMessageSchema.safeParse(base).success).toBe(true);
    expect(groupEnvelopesMessageSchema.safeParse({ ...base, mentions: ["bad id with spaces"] }).success).toBe(false);
    expect(groupEnvelopesMessageSchema.safeParse({ ...base, mentions: Array.from({ length: 51 }, (_, i) => `u${i}`) }).success).toBe(false);
  });

  it("marks only members who were mentioned, never the sender, outsiders or people who blocked the sender", async () => {
    const marked = await recordMentions(gid, owner, [ann, owner, out, cat]);
    expect(marked).toEqual([ann]);
    expect(await recordMentions(gid, out, [ann])).toEqual([]);
  });

  it("shows an unread @ on the chat list until the person opens the chat", async () => {
    await pool.query(`UPDATE conversation_members SET mention_at = NULL WHERE conversation_id = $1`, [gid]);
    const o = await joinRoom(server.wsUrl, owner, gid); clients.push(o);
    o.send({
      type: "group-envelopes",
      senderDeviceId: "dev-o1",
      mentions: [bob],
      envelopes: [
        { targetUserId: ann, targetDeviceId: "dev-a1", envelope: env("hi-ann") },
        { targetUserId: bob, targetDeviceId: "dev-b1", envelope: env("hi-bob") },
      ],
    });
    await o.waitFor((m) => m.type === "group-envelopes-ack");
    expect(await mentionFlag(bob)).toBe(true);
    expect(await mentionFlag(ann)).toBe(false);
    const read = await http("PATCH", `/conversations/${gid}/read`, bob);
    expect(read.status).toBe(200);
    expect(await mentionFlag(bob)).toBe(false);
  });

  it("lets owner and admins pin one announcement; members and outsiders can't", async () => {
    const pinned = await http("PUT", `/groups/${gid}/pinned-announcement`, owner, { messageId: "msg-123" });
    expect(pinned.status).toBe(200);
    expect(pinned.j.pinnedAnnouncement).toMatchObject({ messageId: "msg-123", pinnedBy: owner });
    const seen = await http("GET", `/groups/${gid}`, ann);
    expect(seen.j.group.pinnedAnnouncement).toMatchObject({ messageId: "msg-123", pinnedBy: owner, pinnedByName: "Owner" });

    expect((await http("PUT", `/groups/${gid}/pinned-announcement`, ann, { messageId: "msg-9" })).status).toBe(403);
    expect([403, 404]).toContain((await http("PUT", `/groups/${gid}/pinned-announcement`, out, { messageId: "msg-9" })).status);
    expect((await http("PUT", `/groups/${gid}/pinned-announcement`, owner, { messageId: "has spaces" })).status).toBe(400);
    expect((await http("PUT", `/groups/${gid}/pinned-announcement`, owner, { messageId: "m", extra: 1 })).status).toBe(400);

    expect((await http("PATCH", `/groups/${gid}/members/${ann}`, owner, { role: "admin" })).status).toBe(200);
    const byAdmin = await http("PUT", `/groups/${gid}/pinned-announcement`, ann, { messageId: "msg-456" });
    expect(byAdmin.status).toBe(200);
    expect(byAdmin.j.pinnedAnnouncement.messageId).toBe("msg-456");

    const cleared = await http("PUT", `/groups/${gid}/pinned-announcement`, owner, { messageId: null });
    expect(cleared.status).toBe(200);
    expect(cleared.j.pinnedAnnouncement).toBeNull();
    expect((await http("GET", `/groups/${gid}`, bob)).j.group.pinnedAnnouncement).toBeNull();
  });
});
