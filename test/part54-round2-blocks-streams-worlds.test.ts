// -----------------------------------------------------------------------------
// PART 54 — Fix round 2: blocks hold in 1:1 chats and calls and in Orbit
// (CON-B17, ORB-B03, ORB-B04), only the right people can join a live
// stream and streams can't take room names meant for chats (CALL-B11,
// CALL-B12), scheduled World posts stay hidden until they go live and an
// admin can't demote the Owner (WLD-B02, WLD-B24). Every case is checked
// from a second account.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { connectClient, type TestClient } from "./helpers/wsClient.js";
import { joinRoom } from "./helpers/roomHelpers.js";
import { pool } from "../src/db/pool.js";
import { createBlock, listRequests, respondToRequest, revealRequest } from "../src/services/orbitService.js";
import { notifyDueWorldPosts } from "../src/services/worldPostsService.js";

describe("Part 54 — round 2 blocks, streams and Worlds", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = (n: string) => `part54-${n}-${stamp}`;
  const clients: TestClient[] = [];
  const http = async (method: string, path: string, user: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: user })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  /** Sends a join and returns the first "joined" or "error" reply. */
  const tryJoin = async (user: string, roomId: string, extra: Record<string, unknown> = {}) => {
    const c = await connectClient(server.wsUrl, signAccessToken({ subject: user }), user);
    clients.push(c);
    c.send({ type: "join", roomId, ...extra });
    const reply = await c.waitFor((m) => m.type === "joined" || m.type === "error");
    return { client: c, reply };
  };
  const pair = (prefix: string, a: string, b: string) => `${prefix}${[a, b].sort().join("_")}`;
  const env = (tag: string) => ({ ratchet: { header: { dhPublicKey: "k", previousChainLength: 0, messageNumber: 0 }, iv: "aXY=", ciphertext: tag } });

  beforeAll(async () => {
    server = await getTestServer();
  });
  afterAll(async () => {
    for (const c of clients) c.close();
    await pool.query("DELETE FROM blocked_users WHERE blocker_id LIKE 'part54-%'");
    await pool.query("DELETE FROM follows WHERE follower_id LIKE 'part54-%'");
    await pool.query("DELETE FROM orbit_requests WHERE from_user_id LIKE 'part54-%'");
    await pool.query("DELETE FROM orbit_blocks WHERE blocker_user_id LIKE 'part54-%'").catch(() => {});
    await pool.query("DELETE FROM call_invites WHERE inviter_id LIKE 'part54-%'");
    await pool.query("DELETE FROM room_members WHERE user_id LIKE 'part54-%'");
    await pool.query("DELETE FROM rooms WHERE created_by LIKE 'part54-%'");
    await pool.query("DELETE FROM worlds WHERE owner_user_id LIKE 'part54-%'");
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'part54-%'");
    await pool.query("UPDATE users SET date_of_birth = NULL WHERE user_id LIKE 'part54-%'").catch(() => {});
  });

  it("a stranger can't take over two people's 1:1 room, and the two of them still get in (CALL-B12)", async () => {
    const [ann, bob, carl] = [u("ann"), u("bob"), u("carl")];
    const room = pair("dm_", ann, bob);
    const squat = await tryJoin(carl, room);
    expect(squat.reply).toMatchObject({ type: "error", code: "UNAUTHORIZED" });
    expect((await pool.query("SELECT 1 FROM rooms WHERE room_id = $1", [room])).rowCount).toBe(0);
    // Neither side sends invitees, and both are still let in.
    expect((await tryJoin(bob, room)).reply.type).toBe("joined");
    expect((await tryJoin(ann, room)).reply.type).toBe("joined");
    expect((await tryJoin(carl, room)).reply).toMatchObject({ type: "error" });
  });

  it("blocks stop 1:1 joins and messages (CON-B17)", async () => {
    const [dan, eve] = [u("dan"), u("eve")];
    const room = pair("chat_", dan, eve);
    const d = await joinRoom(server.wsUrl, dan, room, { inviteeIds: [eve] });
    clients.push(d);
    expect((await http("POST", `/blocked-users/${dan}`, eve)).status).toBeLessThan(300);
    d.send({ type: "live-chat-message", envelope: env("hi"), id: "m1", senderDeviceId: "d1", targetDeviceId: "e1", recipientUserId: eve });
    expect(await d.waitFor((m) => m.type === "error")).toMatchObject({ code: "USER_BLOCKED" });
    expect((await tryJoin(eve, room)).reply).toMatchObject({ type: "error", code: "USER_BLOCKED" });
    expect((await tryJoin(dan, pair("dm_", dan, eve))).reply).toMatchObject({ type: "error", code: "USER_BLOCKED" });
  });

  it("an Orbit request can't be accepted or revealed after a block, and blocked people leave the lists (ORB-B03, ORB-B04)", async () => {
    const [o1, o2, o3, o4, o5, o6] = ["o1", "o2", "o3", "o4", "o5", "o6"].map(u);
    const ins = (id: string, from: string, to: string, status: string) =>
      pool.query(`INSERT INTO orbit_requests (id, from_user_id, to_user_id, type, status) VALUES ($1, $2, $3, 'sayhi', $4)`, [id, from, to, status]);
    await ins(`p54r1-${stamp}`, o1, o2, "sent");
    await ins(`p54r2-${stamp}`, o3, o4, "accepted");
    await ins(`p54r3-${stamp}`, o5, o6, "accepted");

    expect((await listRequests(o2)).incoming.map((r) => r.id)).toContain(`p54r1-${stamp}`);
    await http("POST", `/blocked-users/${o1}`, o2); // a block made outside Orbit
    expect((await respondToRequest(o2, `p54r1-${stamp}`, "accepted")).outcome).toBe("forbidden");
    expect((await listRequests(o2)).incoming.map((r) => r.id)).not.toContain(`p54r1-${stamp}`);
    expect((await listRequests(o1)).outgoing.map((r) => r.id)).not.toContain(`p54r1-${stamp}`);

    await http("POST", `/blocked-users/${o3}`, o4);
    expect((await revealRequest(o3, `p54r2-${stamp}`)).outcome).toBe("forbidden");

    await createBlock(o6, o5); // a block made inside Orbit closes the match
    const r3 = await pool.query("SELECT status FROM orbit_requests WHERE id = $1", [`p54r3-${stamp}`]);
    expect(r3.rows[0].status).toBe("declined");
  });

  it("streams can't use reserved room names, and new ids don't carry the streamer's account id (CALL-B12, CALL-B11)", async () => {
    const host = u("host1");
    for (const roomId of [pair("chat_", host, u("x")), "dm_a_b", `gconv-${stamp}`, `veil-a:b`, `world-voice:w${stamp}`, "skrimchat-app"]) {
      expect((await http("POST", "/streams", host, { title: "t", roomId })).status).toBe(400);
    }
    const made = await http("POST", "/streams", host, { title: "Hello" });
    expect(made.status).toBe(201);
    expect(made.j.stream.room_id).toMatch(/^stream-[0-9a-f-]{36}$/);
    expect(made.j.stream.room_id).not.toContain(host);
  });

  it("only the right people can join a live stream (CALL-B11)", async () => {
    const [host, fan, stranger, blocked, kid, adult] = ["host2", "fan", "stranger", "blocked", "kid", "adult"].map(u);
    const create = async (body: Record<string, unknown>) => (await http("POST", "/streams", host, { title: "s", ...body })).j.stream.room_id as string;
    const pub = await create({ visibility: "public" });
    const followers = await create({ visibility: "followers_only" });
    const invite = await create({ visibility: "private_invite" });
    const aged = await create({ visibility: "public", minAge: 18 });
    const later = await create({ visibility: "public", scheduledAt: new Date(Date.now() + 86_400_000).toISOString() });

    await pool.query(`INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [fan, host]);
    await http("POST", `/blocked-users/${blocked}`, host);

    expect((await tryJoin(stranger, pub, { role: "viewer" })).reply.type).toBe("joined");
    expect((await tryJoin(blocked, pub, { role: "viewer" })).reply.type).toBe("error");
    expect((await tryJoin(stranger, followers, { role: "viewer" })).reply.type).toBe("error");
    expect((await tryJoin(fan, followers, { role: "viewer" })).reply.type).toBe("joined");
    expect((await tryJoin(fan, invite, { role: "viewer" })).reply.type).toBe("error");
    expect((await tryJoin(host, invite, { role: "streamer" })).reply.type).toBe("joined");
    expect((await tryJoin(stranger, later, { role: "viewer" })).reply.type).toBe("error");

    // Age-limited: no date of birth, or too young, is refused.
    await pool.query(`INSERT INTO users (user_id, date_of_birth) VALUES ($1, '2015-01-01'), ($2, '1990-01-01')
                      ON CONFLICT (user_id) DO UPDATE SET date_of_birth = EXCLUDED.date_of_birth`, [kid, adult]);
    expect((await tryJoin(stranger, aged, { role: "viewer" })).reply.type).toBe("error");
    expect((await tryJoin(kid, aged, { role: "viewer" })).reply.type).toBe("error");
    expect((await tryJoin(adult, aged, { role: "viewer" })).reply.type).toBe("joined");

    // An ended stream keeps everyone out, even someone who was in before.
    await pool.query(`UPDATE rooms SET status = 'ended' WHERE room_id = $1`, [pub]);
    expect((await tryJoin(stranger, pub, { role: "viewer" })).reply.type).toBe("error");
  });

  it("scheduled World posts stay hidden from members until they go live, then notify (WLD-B02)", async () => {
    const [owner, mod, member] = [u("wowner"), u("wmod"), u("wmember")];
    const made0 = await http("POST", "/worlds", owner, { name: "Fifty Four" });
    expect(made0.status).toBe(201);
    const worldId = made0.j.world.worldId;
    for (const m of [mod, member]) expect((await http("POST", "/skrimchat-world-members/join", m, { worldId })).status).toBeLessThan(300);
    expect((await http("POST", `/skrimchat-world-members/${worldId}/role`, owner, { userId: mod, role: "moderator" })).status).toBe(200);

    const when = new Date(Date.now() + 86_400_000).toISOString();
    const made = await http("POST", `/worlds/${worldId}/posts`, owner, { type: "announcement", text: "Big news soon", scheduledFor: when });
    expect(made.status).toBe(201);
    const postId = made.j.post.id;
    await new Promise((r) => setTimeout(r, 300));

    const ids = async (who: string) => ((await http("GET", `/worlds/${worldId}/posts`, who)).j.posts ?? []).map((p: any) => p.id);
    expect(await ids(member)).not.toContain(postId);
    expect((await http("GET", `/worlds/${worldId}/posts/${postId}`, member)).status).toBe(404);
    expect((await http("POST", `/worlds/${worldId}/posts/${postId}/comments`, member, { text: "early" })).status).toBe(404);
    expect(await ids(mod)).toContain(postId);
    expect(await ids(owner)).toContain(postId);
    const notesFor = async (who: string) =>
      (await pool.query(`SELECT 1 FROM notifications WHERE recipient_user_id = $1 AND type = 'world_announcement' AND content_id = $2`, [who, postId])).rowCount;
    expect(await notesFor(member)).toBe(0);

    await pool.query(`UPDATE world_posts SET scheduled_for = now() - interval '1 minute' WHERE id = $1`, [postId]);
    await notifyDueWorldPosts();
    expect(await ids(member)).toContain(postId);
    expect(await notesFor(member)).toBe(1);
    await notifyDueWorldPosts(); // never twice
    expect(await notesFor(member)).toBe(1);
  });

  it("a World admin can't demote the Owner or another admin; the Owner can (WLD-B24)", async () => {
    const [owner, admin, admin2] = [u("rowner"), u("radmin"), u("radmin2")];
    const made0 = await http("POST", "/worlds", owner, { name: "Roles Fifty Four" });
    expect(made0.status).toBe(201);
    const worldId = made0.j.world.worldId;
    for (const m of [admin, admin2]) {
      await http("POST", "/skrimchat-world-members/join", m, { worldId });
      expect((await http("POST", `/skrimchat-world-members/${worldId}/role`, owner, { userId: m, role: "admin" })).status).toBe(200);
    }
    const role = (by: string, target: string, r: string) => http("POST", `/skrimchat-world-members/${worldId}/role`, by, { userId: target, role: r });
    expect((await role(admin, owner, "member")).status).toBe(403);
    expect((await role(admin, admin2, "member")).status).toBe(403);
    expect((await role(owner, admin2, "member")).status).toBe(200);
    expect((await role(admin, admin, "moderator")).status).toBe(200); // stepping yourself down is fine
    const owners = await pool.query(`SELECT role FROM world_members WHERE world_id = $1 AND user_id = $2`, [worldId, owner]);
    expect(owners.rows[0].role).toBe("owner");
  });
});
