// -----------------------------------------------------------------------------
// PART 71 — Medium round 6: Orbit, Love, Signal and Calendar (server side).
//
// Live against the real server and Postgres:
//   - ORB-B23: Orbit needs a real 18+ date of birth on file.
//   - ORB-B19: Orbit settings (mood) and your Orbit blocks come from the server.
//   - ORB-B10: deleting your Love data also deletes your Love notifications.
//   - SIG-B02: one new-follower notice per person per day.
//   - SIG-B10: approving a follow request tells the requester and marks the request answered.
//   - CAL-B02: a calendar reminder can only be linked to a real, unblocked person.
// -----------------------------------------------------------------------------

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 71 — Medium round 6 (Orbit, Love, Signal, Calendar)", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const id = (n: string) => `p71-${n}-${stamp}`;
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const user = async (u: string, opts: { dobYearsAgo?: number | null; isPrivate?: boolean } = {}) => {
    const dob = opts.dobYearsAgo == null ? null : `${opts.dobYearsAgo} years`;
    await pool.query(
      `INSERT INTO users (user_id, date_of_birth, is_private)
       VALUES ($1, CASE WHEN $2::text IS NULL THEN NULL ELSE current_date - $2::interval END, $3)
       ON CONFLICT (user_id) DO UPDATE SET date_of_birth = excluded.date_of_birth, is_private = excluded.is_private`,
      [u, dob, opts.isPrivate ?? false],
    );
    return u;
  };
  const wait = () => new Promise((r) => setTimeout(r, 300));
  const LAT = 48.85 + Math.random() * 0.01, LON = 2.35;

  beforeAll(async () => {
    server = await getTestServer();
  });

  afterAll(async () => {
    await pool.query("DELETE FROM orbit_requests WHERE from_user_id LIKE 'p71-%' OR to_user_id LIKE 'p71-%'");
    await pool.query("DELETE FROM orbit_blocks WHERE blocker_user_id LIKE 'p71-%'").catch(() => {});
    await pool.query("DELETE FROM orbit_presence WHERE user_id LIKE 'p71-%'");
    await pool.query("DELETE FROM orbit_profiles WHERE user_id LIKE 'p71-%'");
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'p71-%' OR actor_user_id LIKE 'p71-%'");
    await pool.query("DELETE FROM follow_requests WHERE requester_id LIKE 'p71-%' OR target_id LIKE 'p71-%'");
    await pool.query("DELETE FROM follows WHERE follower_id LIKE 'p71-%' OR followee_id LIKE 'p71-%'");
    await pool.query("DELETE FROM blocked_users WHERE blocker_id LIKE 'p71-%'");
    await pool.query("DELETE FROM calendar_events WHERE owner_user_id LIKE 'p71-%'");
    await pool.query("DELETE FROM users WHERE user_id LIKE 'p71-%'");
  });

  const orbitProfile = async (u: string, nickname: string) => {
    const p = await http("POST", "/presence/orbit/profile", u, { nickname, age: 25, gender: "other", interests: ["Music"] });
    expect(p.status).toBeLessThan(300);
    return p.j.profile.publicId as string;
  };
  const goLive = (u: string) => http("POST", "/presence/orbit/update", u, { lat: LAT, lon: LON, mood: "want_to_chat", duration: "1h" });

  describe("Orbit 18+ gate (ORB-B23)", () => {
    it("asks for a date of birth, refuses under-18s, and hides people with no date of birth", async () => {
      const adult = await user(id("adult"), { dobYearsAgo: 30 });
      const noDob = await user(id("nodob"), { dobYearsAgo: null });
      const teen = await user(id("teen"), { dobYearsAgo: 16 });
      const adultPub = await orbitProfile(adult, "A71");
      await orbitProfile(noDob, "N71");
      await orbitProfile(teen, "T71");

      expect((await goLive(adult)).status).toBe(200);
      const needs = await goLive(noDob);
      expect(needs.status).toBe(403);
      expect(needs.j.code).toBe("DOB_REQUIRED");
      const under = await goLive(teen);
      expect(under.status).toBe(403);
      expect(under.j.code).toBe("UNDERAGE");

      // Sending an icebreaker needs the same gate.
      const req = await http("POST", "/orbit/requests", noDob, { toPublicId: adultPub, type: "sayhi" });
      expect(req.status).toBe(403);
      expect(req.j.code).toBe("DOB_REQUIRED");

      // Someone who went live earlier but has no date of birth on file is never shown.
      await pool.query(
        `INSERT INTO orbit_presence (user_id, lat, lon, mood, expires_at)
         SELECT $1, lat, lon, mood, expires_at FROM orbit_presence WHERE user_id = $2
         ON CONFLICT (user_id) DO NOTHING`,
        [noDob, adult],
      ).catch(() => {});
      const near = (await http("GET", "/presence/orbit/users", adult)).j as any[];
      expect(near.map((c) => c.nickname)).not.toContain("N71");
    });

    it("returns your mood with your settings, and lists your Orbit blocks (ORB-B19)", async () => {
      const a = await user(id("prefs-a"), { dobYearsAgo: 30 });
      const b = await user(id("prefs-b"), { dobYearsAgo: 30 });
      await orbitProfile(a, "PA71");
      const bPub = await orbitProfile(b, "PB71");
      expect((await goLive(a)).status).toBe(200);
      const prefs = await http("GET", "/presence/orbit/preferences", a);
      expect(prefs.status).toBe(200);
      expect(JSON.stringify(prefs.j)).toContain("want_to_chat");

      expect((await http("POST", "/presence/orbit/block", a, { blockedPublicId: bPub })).status).toBeLessThan(300);
      const blocks = await http("GET", "/presence/orbit/blocks", a);
      expect(blocks.status).toBe(200);
      expect(blocks.j.blocks.map((x: any) => x.publicId)).toContain(bPub);
      expect(JSON.stringify(blocks.j)).not.toContain(b);
    });
  });

  it("deleting your Love data also deletes your Love notifications (ORB-B10)", async () => {
    const me = await user(id("love-me"), { dobYearsAgo: 30 });
    const other = await user(id("love-other"), { dobYearsAgo: 30 });
    await pool.query(
      `INSERT INTO notifications (recipient_user_id, actor_user_id, type, metadata) VALUES ($1, $2, 'love_match', '{}'), ($2, $1, 'love_like', '{}')`,
      [me, other],
    );
    const r = await http("DELETE", "/love/me", me);
    expect(r.status).toBeLessThan(300);
    const left = await pool.query(
      `SELECT 1 FROM notifications WHERE type LIKE 'love\\_%' AND (recipient_user_id = $1 OR actor_user_id = $1)`,
      [me],
    );
    expect(left.rowCount).toBe(0);
  });

  it("sends one new-follower notice per person per day (SIG-B02)", async () => {
    const star = await user(id("star"));
    const fan = await user(id("fan"));
    for (let i = 0; i < 2; i++) {
      expect((await http("POST", `/follows/${star}`, fan)).status).toBeLessThan(300);
      await wait();
      await http("DELETE", `/follows/${star}`, fan);
    }
    await http("POST", `/follows/${star}`, fan);
    await wait();
    const rows = await pool.query(
      `SELECT 1 FROM notifications WHERE recipient_user_id = $1 AND actor_user_id = $2 AND type = 'new_follower'`,
      [star, fan],
    );
    expect(rows.rowCount).toBe(1);
  });

  it("approving a follow request tells the requester and marks the request answered (SIG-B10)", async () => {
    const priv = await user(id("priv"), { isPrivate: true });
    const asker = await user(id("asker"));
    expect((await http("POST", `/follows/${priv}`, asker)).status).toBeLessThan(300);
    await wait();
    const reqRow = await pool.query(`SELECT id FROM follow_requests WHERE requester_id = $1 AND target_id = $2`, [asker, priv]);
    expect(reqRow.rowCount).toBe(1);
    const requestId = reqRow.rows[0].id;
    expect((await http("POST", `/follow-requests/${requestId}/approve`, priv)).status).toBe(200);
    await wait();
    const accepted = await pool.query(
      `SELECT 1 FROM notifications WHERE recipient_user_id = $1 AND actor_user_id = $2 AND type = 'follow_request_accepted'`,
      [asker, priv],
    );
    expect(accepted.rowCount).toBe(1);
    const original = await pool.query(
      `SELECT metadata, read_at FROM notifications WHERE recipient_user_id = $1 AND type = 'follow_request'`,
      [priv],
    );
    for (const n of original.rows) {
      expect(n.metadata.status).toBe("approved");
      expect(n.read_at).not.toBeNull();
    }
    // Answering twice gives a clear answer, not a crash.
    expect((await http("POST", `/follow-requests/${requestId}/deny`, priv)).status).toBe(409);
  });

  it("only links a calendar reminder to a real person who isn't blocked (CAL-B02)", async () => {
    const owner = await user(id("cal-owner"));
    const friend = await user(id("cal-friend"));
    const blocker = await user(id("cal-blocker"));
    await pool.query(`INSERT INTO blocked_users (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [blocker, owner]);
    const body = (linkedUserId: string) => ({ eventType: "birthday", personName: "Pal", eventMonth: 5, eventDay: 9, linkedUserId });
    expect((await http("POST", "/calendar-events", owner, body(friend))).status).toBe(201);
    expect((await http("POST", "/calendar-events", owner, body(id("nobody")))).status).toBe(400);
    expect((await http("POST", "/calendar-events", owner, body(blocker))).status).toBe(400);
  });
});
