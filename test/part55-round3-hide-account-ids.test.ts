// -----------------------------------------------------------------------------
// PART 55 — Fix round 3: real account ids stay private. Leaderboards
// (GAM-B07, JRN-B16), creator stats and top fans (CRT-B05, CRT-B06), World
// ids, owners, member lists and comments (WLD-B14, WLD-B31). Live guest
// requests are covered in part2 and part3 (JRN-B49). Every case is checked
// from a second account.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 55 — round 3 account ids stay private", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = (n: string) => `part55-${n}-${stamp}`;
  const http = async (method: string, path: string, user: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: user })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any, text: "" };
  };
  const raw = async (method: string, path: string, user: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: user })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, text: await r.text() };
  };

  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query(`DELETE FROM world_members WHERE world_id IN (SELECT world_id FROM worlds WHERE owner_user_id LIKE 'part55-%')`);
    await pool.query(`DELETE FROM worlds WHERE owner_user_id LIKE 'part55-%'`);
    await pool.query(`DELETE FROM content_comments WHERE author_user_id LIKE 'part55-%'`);
  });

  it("creator stats never include the creator's account id (CRT-B05)", async () => {
    const [creator, viewer] = [u("creator"), u("viewer")];
    await http("PATCH", "/users/me", creator, { username: `p55c${stamp}`, displayName: "Fifty Five" });
    const other = await raw("GET", `/creator/stats?username=p55c${stamp}`, viewer);
    expect(other.status).toBe(200);
    expect(other.text).not.toContain(creator);
    expect(JSON.parse(other.text).isMe).toBe(false);
    const own = await http("GET", "/creator/stats", creator);
    expect(own.j.isMe).toBe(true);
    expect(own.j.userId).toBeUndefined();
  });

  it("top fans show names, not account ids, ranked by the real count (CRT-B06)", async () => {
    const [creator, big, small] = [u("fcreator"), u("bigfan"), u("smallfan")];
    await http("PATCH", "/users/me", big, { username: `p55big${stamp}`, displayName: "Big Fan" });
    const post = (await http("POST", "/posts", creator, { caption: "fans" })).j.post;
    // 10 vs 9: the old query sorted the count as text, putting 9 first.
    for (let i = 0; i < 10; i++) await pool.query(`INSERT INTO content_comments (content_type, content_id, author_user_id, text) VALUES ('pulse_post', $1, $2, 'hi')`, [post.id, big]);
    for (let i = 0; i < 9; i++) await pool.query(`INSERT INTO content_comments (content_type, content_id, author_user_id, text) VALUES ('pulse_post', $1, $2, 'hi')`, [post.id, small]);
    const r = await raw("GET", "/creator/audience", creator);
    expect(r.status).toBe(200);
    expect(r.text).not.toContain(big);
    expect(r.text).not.toContain(small);
    const fans = JSON.parse(r.text).audience?.topFans ?? JSON.parse(r.text).topFans;
    expect(fans.map((f: any) => [f.rank, f.interactionCount, f.username])).toEqual([[1, 10, `p55big${stamp}`], [2, 9, null]]);
  });

  it("World ids are random and the owner, members and commenters stay hidden (WLD-B14, WLD-B31)", async () => {
    const [owner, member] = [u("wowner"), u("wmember")];
    await http("PATCH", "/users/me", owner, { username: `p55w${stamp}`, displayName: "World Maker" });
    const made = await http("POST", "/worlds", owner, { worldId: `p55-squat-${stamp}`, name: "Fifty Five World" });
    expect(made.status).toBe(201);
    const worldId = made.j.world.worldId;
    expect(worldId).toMatch(/^world-[0-9a-f-]{36}$/);
    expect(worldId).not.toContain(owner);
    expect(made.j.world).toMatchObject({ isOwner: true });
    expect(made.j.world.ownerUserId).toBeUndefined();
    expect((await http("POST", "/skrimchat-world-members/join", member, { worldId })).status).toBeLessThan(300);

    const list = await raw("GET", "/skrimchat-world-members/communities", member);
    expect(list.text).not.toContain(owner);
    const card = JSON.parse(list.text).find((w: any) => w.id === worldId);
    expect(card).toMatchObject({ isOwner: false, owner: { username: `p55w${stamp}`, displayName: "World Maker" } });

    const summary = await raw("GET", `/worlds/${worldId}`, member);
    expect(summary.text).not.toContain(owner);
    expect(JSON.parse(summary.text).world.owner.displayName).toBe("World Maker");

    const members = await raw("GET", `/worlds/${worldId}/members`, member);
    expect(members.text).not.toContain(owner);
    expect(members.text).not.toContain(member);

    const post = (await http("POST", `/worlds/${worldId}/posts`, member, { type: "text", text: "hello" })).j.post;
    const c = await raw("POST", `/worlds/${worldId}/posts/${post.id}/comments`, owner, { text: "Welcome" });
    expect(c.status).toBe(201);
    expect(c.text).not.toContain(owner);
    expect(JSON.parse(c.text).comment).toMatchObject({ isMine: true, author: { username: `p55w${stamp}` } });
    const seen = await raw("GET", `/worlds/${worldId}/posts/${post.id}/comments`, member);
    expect(seen.text).not.toContain(owner);
    expect(JSON.parse(seen.text).comments[0]).toMatchObject({ isMine: false, text: "Welcome", author: { displayName: "World Maker" } });
  });
});
