// -----------------------------------------------------------------------------
// PART 91 — Improvements round 2 (profile):
//   * IDN-I05 status that clears itself: PATCH /users/me takes statusExpiresAt
//     (future, at most 8 days, only with statusMessage); once the time passes
//     the status reads as empty; saving other fields leaves it alone.
//   * IDN-I14 People you may know: each suggestion says why (followed by
//     someone you follow, same city, popular) and the best reasons come first.
//   * TRM-I12 "Report this" on the error screen: POST /app-error-reports,
//     signed-in only, checked, saved.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { liveStatus } from "../src/services/userProfileService.js";
import { updateProfileSchema } from "../src/validators/userProfileSchemas.js";

describe("Part 91 — improvements round 2: status clear time and suggestion reasons", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [me, friend, fof, local, privLocal] = ["me", "friend", "fof", "local", "priv"].map((n) => `part91-${n}-${stamp}`);
  const city = `Testpur ${stamp}`;
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    await pool.query(
      `INSERT INTO users (user_id, username, display_name, location, is_private) VALUES
        ($1,$2,'Me',$11,false),($3,$4,'Friend',NULL,false),($5,$6,'Fof Person',NULL,false),($7,$8,'Local',$11,false),($9,$10,'Private Local',$11,true)
       ON CONFLICT DO NOTHING`,
      [me, `m91${stamp}`, friend, `f91${stamp}`, fof, `g91${stamp}`, local, `l91${stamp}`, privLocal, `p91${stamp}`, city],
    );
    // me follows friend; friend follows fof → fof is "followed by Friend".
    await pool.query(`INSERT INTO follows (follower_id, followee_id) VALUES ($1,$2),($2,$3) ON CONFLICT DO NOTHING`, [me, friend, fof]);
  });
  afterAll(async () => {
    await pool.query("DELETE FROM follows WHERE follower_id LIKE 'part91-%' OR followee_id LIKE 'part91-%'");
    await pool.query("DELETE FROM app_error_reports WHERE user_id LIKE 'part91-%'").catch(() => undefined);
    await pool.query("DELETE FROM users WHERE user_id LIKE 'part91-%'").catch(() => undefined);
  });

  it("only accepts a clear time that is soon, in the future and sent with a status", () => {
    const inHour = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    expect(updateProfileSchema.safeParse({ statusMessage: "Busy", statusExpiresAt: inHour }).success).toBe(true);
    expect(updateProfileSchema.safeParse({ statusMessage: "Busy", statusExpiresAt: null }).success).toBe(true);
    expect(updateProfileSchema.safeParse({ statusExpiresAt: inHour }).success).toBe(false);
    expect(updateProfileSchema.safeParse({ statusMessage: "Busy", statusExpiresAt: new Date(Date.now() - 1000).toISOString() }).success).toBe(false);
    expect(updateProfileSchema.safeParse({ statusMessage: "Busy", statusExpiresAt: new Date(Date.now() + 9 * 86400000).toISOString() }).success).toBe(false);
    expect(updateProfileSchema.safeParse({ statusMessage: "Busy", statusExpiresAt: "tomorrow" }).success).toBe(false);
  });

  it("treats a status whose clear time has passed as no status", () => {
    const now = new Date("2026-12-16T10:00:00Z");
    expect(liveStatus("Busy", null, now)).toBe("Busy");
    expect(liveStatus("Busy", "2026-12-16T11:00:00Z", now)).toBe("Busy");
    expect(liveStatus("Busy", "2026-12-16T09:59:59Z", now)).toBeNull();
    expect(liveStatus(null, null, now)).toBeNull();
  });

  it("saves the clear time with the status, keeps it on other edits and drops it when the status changes", async () => {
    const inHour = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const set = await http("PATCH", "/users/me", me, { statusMessage: "Studying 📚", statusExpiresAt: inHour });
    expect(set.status).toBe(200);
    expect(set.j.profile.statusMessage).toBe("Studying 📚");
    expect(Date.parse(set.j.profile.statusExpiresAt)).toBe(Date.parse(inHour));

    const other = await http("PATCH", "/users/me", me, { bio: "hello" });
    expect(other.j.profile.statusMessage).toBe("Studying 📚");
    expect(other.j.profile.statusExpiresAt).not.toBeNull();

    const forever = await http("PATCH", "/users/me", me, { statusMessage: "Namaste 🙏" });
    expect(forever.j.profile.statusExpiresAt).toBeNull();

    // Pretend the clear time passed: the status no longer shows.
    await http("PATCH", "/users/me", me, { statusMessage: "At work", statusExpiresAt: inHour });
    await pool.query(`UPDATE users SET status_expires_at = now() - interval '1 minute' WHERE user_id = $1`, [me]);
    const after = await http("GET", "/users/me", me);
    expect(after.j.profile.statusMessage).toBeNull();
    expect(after.j.profile.statusExpiresAt).toBeNull();

    const bad = await http("PATCH", "/users/me", me, { statusExpiresAt: inHour });
    expect(bad.status).toBe(400);
  });

  it("says why each person is suggested and puts the best reasons first", async () => {
    const r = await http("GET", "/discover/suggested-creators?limit=20", me);
    expect(r.status).toBe(200);
    const list: any[] = r.j.creators;
    const ids = list.map((c) => c.userId);
    expect(ids).not.toContain(me);
    expect(ids).not.toContain(friend); // already followed
    expect(list[0].userId).toBe(fof);
    expect(list[0]).toMatchObject({ reason: "followed_by", reasonName: "Friend", mutualCount: 1 });
    const loc = list.find((c) => c.userId === local);
    expect(loc).toMatchObject({ reason: "same_city", reasonName: null });
    expect(ids.indexOf(local)).toBeLessThan(list.findIndex((c) => c.reason === "popular") === -1 ? Infinity : list.findIndex((c) => c.reason === "popular"));
    // A private account's city is never used as a reason.
    const priv = list.find((c) => c.userId === privLocal);
    if (priv) expect(priv.reason).not.toBe("same_city");
  });
  it("saves a report from the error screen, only when signed in and well formed", async () => {
    const anon = await fetch(`${server.baseUrl}/app-error-reports`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ screen: "/identity", message: "x" }) });
    expect(anon.status).toBe(401);
    expect((await http("POST", "/app-error-reports", me, { screen: "", message: "boom" })).status).toBe(400);
    expect((await http("POST", "/app-error-reports", me, { screen: "/identity", message: "boom", extra: 1 })).status).toBe(400);
    const ok = await http("POST", "/app-error-reports", me, { screen: "/identity", message: "TypeError: x is undefined", details: "at Identity", appVersion: "1.0" });
    expect(ok.status).toBe(201);
    const rows = await pool.query("SELECT screen, message, app_version FROM app_error_reports WHERE user_id = $1", [me]);
    expect(rows.rows).toEqual([{ screen: "/identity", message: "TypeError: x is undefined", app_version: "1.0" }]);
  });
});
