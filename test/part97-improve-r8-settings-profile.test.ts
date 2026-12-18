// -----------------------------------------------------------------------------
// PART 97 — Improvement round 8 (Settings + profile): old usernames point to
// the new one (SET-I02), profile views by day (IDN-I15), the visitor intro
// line (IDN-I13), hidden presence reads as offline (SET-I09) and the For You
// feed preferences (SET-I18).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 97 — round 8 settings and profile", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = (n: string) => `part97-${n}-${stamp}`;
  const name = (n: string) => `p97${n}${stamp}`;
  const http = async (method: string, path: string, user: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: user })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    for (const n of ["ana", "ben", "cat", "shy"]) {
      await pool.query(
        `INSERT INTO users (user_id, display_name, username, location, is_private) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (user_id) DO NOTHING`,
        [u(n), n, name(n), "Warangal, Telangana", n === "shy"],
      );
    }
  });
  afterAll(async () => {
    await pool.query("DELETE FROM username_history WHERE user_id LIKE 'part97-%'");
    await pool.query("DELETE FROM profile_view_daily WHERE user_id LIKE 'part97-%'");
    await pool.query("DELETE FROM profile_view_dedup WHERE viewer_user_id LIKE 'part97-%'");
    await pool.query("DELETE FROM blocked_users WHERE blocker_id LIKE 'part97-%'");
    await pool.query("DELETE FROM follows WHERE follower_id LIKE 'part97-%'");
    await pool.query("DELETE FROM pulse_posts WHERE author_user_id LIKE 'part97-%'");
    await pool.query("DELETE FROM world_members WHERE user_id LIKE 'part97-%'");
    await pool.query("DELETE FROM worlds WHERE owner_user_id LIKE 'part97-%'");
    await pool.query("DELETE FROM orbit_presence WHERE user_id LIKE 'part97-%'");
    await pool.query("DELETE FROM orbit_profiles WHERE user_id LIKE 'part97-%'");
    await pool.query("DELETE FROM users WHERE user_id LIKE 'part97-%'");
  });

  it("an old username points to the new one until someone else takes it", async () => {
    const renamed = `${name("ana")}x`;
    expect((await http("PATCH", "/users/me", u("ana"), { username: renamed })).status).toBe(200);
    const old = await http("GET", `/users/${name("ana")}`, u("ben"));
    expect(old.status).toBe(404);
    expect(old.j.code).toBe("USERNAME_CHANGED");
    expect(old.j.movedTo).toBe(renamed);
    expect((await http("GET", `/users/${renamed}`, u("ben"))).status).toBe(200);

    // Blocked people get the plain not-found answer.
    await pool.query(`INSERT INTO blocked_users (blocker_id, blocked_id) VALUES ($1, $2)`, [u("ana"), u("cat")]);
    const blocked = await http("GET", `/users/${name("ana")}`, u("cat"));
    expect(blocked.status).toBe(404);
    expect(blocked.j.movedTo).toBeUndefined();

    // Someone else takes the old name: it is theirs now, no redirect.
    expect((await http("PATCH", "/users/me", u("ben"), { username: name("ana") })).status).toBe(200);
    const taken = await http("GET", `/users/${name("ana")}`, u("cat"));
    expect(taken.status).toBe(200);
    expect(taken.j.profile.userId).toBe(u("ben"));
  });

  it("someone you blocked shows a small Blocked page; the other way stays not found", async () => {
    // ana blocked cat in the test above.
    const mine = await http("GET", `/users/${name("cat")}`, u("ana"));
    expect(mine.status).toBe(200);
    expect(mine.j.blockedByMe).toBe(true);
    expect(mine.j.profile.bio).toBeUndefined();
    const anaNow = (await pool.query(`SELECT username FROM users WHERE user_id = $1`, [u("ana")])).rows[0].username;
    const theirs = await http("GET", `/users/${anaNow}`, u("cat"));
    expect(theirs.status).toBe(404);
  });

  it("saves an accent colour and avatar frame that visitors see", async () => {
    const ok = await http("PATCH", "/users/me", u("cat"), { profileAccent: "gold", avatarFrame: "diya" });
    expect(ok.status).toBe(200);
    expect(ok.j.profile.profileAccent).toBe("gold");
    const seen = await http("GET", `/users/${name("cat")}`, u("shy"));
    expect(seen.j.profile.avatarFrame).toBe("diya");
    expect((await http("PATCH", "/users/me", u("cat"), { avatarFrame: "sparkly" })).status).toBe(400);
    const cleared = await http("PATCH", "/users/me", u("cat"), { avatarFrame: "" });
    expect(cleared.j.profile.avatarFrame).toBeNull();
    expect(cleared.j.profile.profileAccent).toBe("gold");
  });

  it("counts profile views per day for the 7-day chart", async () => {
    await http("GET", `/users/${name("cat")}?view=1`, u("shy"));
    await http("GET", `/users/${name("cat")}?view=1`, u("shy")); // same viewer, same day: once
    const r = await http("GET", "/users/me/profile-views", u("cat"));
    expect(r.status).toBe(200);
    expect(r.j.days).toHaveLength(7);
    expect(r.j.days[6].views).toBe(1);
    expect(r.j.days.slice(0, 6).every((d: any) => d.views === 0)).toBe(true);
  });

  it("shows the visitor intro with Worlds in common, less for a private account", async () => {
    await pool.query(`INSERT INTO worlds (world_id, name, owner_user_id) VALUES ($1, 'Open', $2), ($3, 'Secret', $2)`, [u("w1"), u("cat"), u("w2")]);
    await pool.query(`UPDATE worlds SET is_private = true WHERE world_id = $1`, [u("w2")]);
    await pool.query(
      `INSERT INTO world_members (world_id, user_id) VALUES ($1, $3), ($1, $4), ($2, $3), ($2, $4)`,
      [u("w1"), u("w2"), u("cat"), u("ben")],
    );
    await http("PATCH", "/users/me/settings", u("cat"), { prefs: { profileLanguages: ["Telugu", "English"] } });
    const r = await http("GET", `/users/${u("cat")}/intro`, u("ben"));
    expect(r.status).toBe(200);
    expect(r.j.intro.city).toBe("Warangal");
    expect(r.j.intro.worldsInCommon).toBe(1); // the private World isn't counted
    expect(typeof r.j.intro.joinedAt).toBe("string");

    const locked = await http("GET", `/users/${u("shy")}/intro`, u("ben"));
    expect(locked.j.intro.city).toBeNull();
    expect(locked.j.intro.worldsInCommon).toBe(0);
  });

  it("hidden or blocked presence reads as plain offline", async () => {
    const r = await http("GET", `/presence?userIds=${u("ana")}`, u("cat"));
    expect(r.j.statuses[u("ana")].status).toBe("offline");
  });

  it("For You can show only people you follow and less of a mood", async () => {
    await pool.query(`INSERT INTO pulse_posts (author_user_id, caption, mood) VALUES ($1, 'p97 funny', 'funny'), ($1, 'p97 deep', 'deep'), ($2, 'p97 stranger', 'deep')`, [u("ben"), u("shy")]);
    await pool.query(`UPDATE users SET is_private = false WHERE user_id = $1`, [u("shy")]);
    await pool.query(`INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2)`, [u("cat"), u("ben")]);
    const only = await http("GET", "/posts?followingOnly=1&limit=50", u("cat"));
    const authors = new Set(only.j.posts.map((p: any) => p.authorUserId));
    expect(authors.has(u("ben"))).toBe(true);
    expect(authors.has(u("shy"))).toBe(false);
    const less = await http("GET", "/posts?followingOnly=1&lessMoods=funny&limit=50", u("cat"));
    expect(less.j.posts.some((p: any) => p.caption === "p97 funny")).toBe(false);
    expect(less.j.posts.some((p: any) => p.caption === "p97 deep")).toBe(true);
    // A chosen mood tab wins over "see less".
    const tab = await http("GET", "/posts?followingOnly=1&lessMoods=funny&mood=funny&limit=50", u("cat"));
    expect(tab.j.posts.some((p: any) => p.caption === "p97 funny")).toBe(true);
  });

  it("Stop sharing location ends Orbit presence now", async () => {
    expect((await http("POST", "/presence/orbit/stop", u("ben"))).j).toEqual({ success: true, stopped: false });
    await pool.query(
      `INSERT INTO orbit_profiles (user_id, public_id, nickname, age, gender) VALUES ($1, $2, 'ben', 25, 'male')`,
      [u("ben"), `p97-${stamp}`],
    );
    await pool.query(
      `INSERT INTO orbit_presence (user_id, mood, expires_at, last_known_geohash_cell, last_seen_at) VALUES ($1, 'want_to_chat', NULL, 'tepg2x', now())`,
      [u("ben")],
    );
    expect((await http("POST", "/presence/orbit/stop", u("ben"))).j).toEqual({ success: true, stopped: true });
    const live = await pool.query(`SELECT 1 FROM orbit_presence WHERE user_id = $1 AND (expires_at IS NULL OR expires_at > now())`, [u("ben")]);
    expect(live.rowCount).toBe(0);
  });
});
