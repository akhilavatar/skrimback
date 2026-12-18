// -----------------------------------------------------------------------------
// PART 98 — Improvement round 9 (Orbit + Worlds): a Love match shows only the
// Love first name until both people show their account (ORB-I10), and a
// World post can be reported by its World's members (WLD-I08).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { __setModerationOverride } from "../src/services/loveModeration.js";
import { listCommunities } from "../src/services/worldsService.js";

describe("Part 98 — round 9 Orbit and Worlds", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = (n: string) => `part98-${n}-${stamp}`;
  const http = async (method: string, path: string, user: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: user })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const [arjun, divya, eve, out] = ["arjun", "divya", "eve", "out"].map(u);

  beforeAll(async () => {
    server = await getTestServer();
    __setModerationOverride(async () => ({ status: "approved" }));
    const dob = (years: number) => new Date(Date.now() - years * 366 * 86400_000).toISOString().slice(0, 10);
    for (const who of [arjun, divya, eve, out]) {
      const short = who.split("-")[1];
      await http("PATCH", "/users/me", who, { username: `p98${short}${stamp}`.slice(0, 30), displayName: `${short} Real`, location: "Nellore, India", dateOfBirth: dob(26) });
    }
  });
  afterAll(async () => {
    __setModerationOverride(null);
    for (const q of [
      "DELETE FROM love_likes WHERE from_user_id LIKE 'part98-%'",
      "DELETE FROM love_matches WHERE user_a LIKE 'part98-%' OR user_b LIKE 'part98-%'",
      "DELETE FROM love_profiles WHERE user_id LIKE 'part98-%'",
      "DELETE FROM notifications WHERE recipient_user_id LIKE 'part98-%'",
      "DELETE FROM conversations WHERE conversation_id LIKE '%part98-%'",
      "DELETE FROM content_reports WHERE reporter_user_id LIKE 'part98-%'",
      "DELETE FROM world_voice_sessions WHERE world_id LIKE 'part98-%'",
      "DELETE FROM worlds WHERE world_id LIKE 'part98-%'",
    ]) await pool.query(q).catch(() => {});
  });

  it("a Love match shows only the first name until both show their account", async () => {
    for (const [who, gender, wants] of [[arjun, "man", ["woman"]], [divya, "woman", ["man"]]] as const) {
      expect((await http("POST", "/love/enable", who, { consent: true })).status).toBe(200);
      expect((await http("PUT", "/love/me", who, { firstName: who.split("-")[1], gender, interestedIn: wants, distance: "india" })).status).toBe(200);
      expect((await http("POST", "/love/photos", who, { url: `https://cdn.example.com/love/${who}.jpg` })).status).toBe(201);
    }
    const pid = async (who: string) => (await http("GET", "/love/me", who)).j.profile.publicId as string;
    await http("POST", "/love/likes", arjun, { publicId: await pid(divya) });
    expect((await http("POST", "/love/likes", divya, { publicId: await pid(arjun) })).j.matched).toBe(true);

    const m1 = (await http("GET", "/love/matches", arjun)).j.matches[0];
    expect(m1.card.firstName).toBe("divya");
    expect(m1.person).toMatchObject({ userId: divya, username: null, displayName: null, avatarUrl: null });
    expect(m1.reveal).toEqual({ me: false, them: false });

    // Only one side: still hidden for both.
    const r1 = await http("POST", `/love/matches/${m1.matchId}/reveal`, arjun);
    expect(r1.status).toBe(200);
    expect(r1.j.match.reveal).toEqual({ me: true, them: false });
    expect(r1.j.match.person.displayName).toBeNull();
    const fromDivya = (await http("GET", "/love/matches", divya)).j.matches[0];
    expect(fromDivya.reveal).toEqual({ me: false, them: true });
    expect(fromDivya.person.username).toBeNull();

    // Both: the account shows.
    await http("POST", `/love/matches/${m1.matchId}/reveal`, divya);
    const after = (await http("GET", "/love/matches", arjun)).j.matches[0];
    expect(after.reveal).toEqual({ me: true, them: true });
    expect(after.person.displayName).toBe("divya Real");

    // Someone outside the match can't reveal it.
    expect((await http("POST", `/love/matches/${m1.matchId}/reveal`, eve)).status).toBe(404);
  });

  it("a World post can be reported by members only, never by its author", async () => {
    const world = u("w");
    await pool.query(`INSERT INTO worlds (world_id, name, owner_user_id) VALUES ($1, 'P98', $2)`, [world, arjun]);
    await pool.query(`INSERT INTO world_members (world_id, user_id) VALUES ($1, $2), ($1, $3)`, [world, arjun, eve]);
    const post = await http("POST", `/worlds/${world}/posts`, arjun, { type: "text", text: "hello" });
    expect(post.status).toBe(201);
    const postId = post.j.post.id as string;

    const report = (who: string) => http("POST", "/content-reports", who, { contentType: "world_post", contentId: postId, reason: "spam" });
    const ok = await report(eve);
    expect(ok.status).toBe(201);
    const row = await pool.query(`SELECT content_type, reported_user_id FROM content_reports WHERE reporter_user_id = $1`, [eve]);
    expect(row.rows[0]).toMatchObject({ content_type: "world_post", reported_user_id: arjun });
    expect((await report(out)).status).toBe(404);
    expect((await report(arjun)).status).toBe(400);
  });

  it("the World list says which Worlds have a voice room live", async () => {
    const world = u("live");
    await pool.query(`INSERT INTO worlds (world_id, name, owner_user_id) VALUES ($1, 'P98 live', $2)`, [world, arjun]);
    await pool.query(`INSERT INTO world_members (world_id, user_id) VALUES ($1, $2)`, [world, arjun]);
    const find = async () => (await listCommunities(eve)).find((w) => w.id === world);
    expect((await find())?.voiceLive).toBe(false);
    await pool.query(
      `INSERT INTO world_voice_sessions (world_id, room_id, room_format, title, started_by_user_id, status) VALUES ($1, $2, 'campfire', 'Chat', $3, 'active')`,
      [world, `room-${world}`, arjun],
    );
    expect((await find())?.voiceLive).toBe(true);
    await pool.query(`UPDATE world_voice_sessions SET status = 'ended' WHERE world_id = $1`, [world]);
    expect((await find())?.voiceLive).toBe(false);
  });
});
