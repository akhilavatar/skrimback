// -----------------------------------------------------------------------------
// PART 31 — Orbit fixes: "Women only" works both ways, server-side daily
// icebreaker limit, icebreaker notifications that never reveal identity,
// nicknames on requests (Matches list), avatar must be an https link.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 31 — Orbit fixes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [woman, man, other, sender] = ["woman", "man", "other", "sender"].map((n) => `part31-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const pubIds: Record<string, string> = {};
  // Spread across a far-away area so no other test's Orbit users show up.
  const LAT = -33.9 + Math.random() * 0.01, LON = 151.2;
  const setup = async (u: string, nickname: string, gender: string) => {
    // Medium round 6 (ORB-B23): Orbit needs a real 18+ date of birth on file.
    await pool.query(
      `INSERT INTO users (user_id, date_of_birth) VALUES ($1, current_date - interval '25 years')
       ON CONFLICT (user_id) DO UPDATE SET date_of_birth = excluded.date_of_birth`,
      [u],
    );
    const p = await http("POST", "/presence/orbit/profile", u, { nickname, age: 25, gender, interests: ["Music"] });
    expect(p.status).toBeLessThan(300);
    pubIds[u] = p.j.profile.publicId;
    expect((await http("POST", "/presence/orbit/update", u, { lat: LAT, lon: LON, mood: "want_to_chat", duration: "1h" })).status).toBe(200);
  };
  const nearby = async (u: string) => ((await http("GET", "/presence/orbit/users", u)).j as any[]).map((c) => c.nickname);
  const notes = async (u: string) => (await pool.query(`SELECT type, actor_user_id, metadata FROM notifications WHERE recipient_user_id = $1`, [u])).rows;

  beforeAll(async () => {
    server = await getTestServer();
    await setup(woman, "W31", "female");
    await setup(man, "M31", "male");
    await setup(other, "O31", "other");
    await setup(sender, "S31", "female");
  });
  afterAll(async () => {
    await pool.query("DELETE FROM orbit_requests WHERE from_user_id LIKE 'part31-%' OR to_user_id LIKE 'part31-%'");
    await pool.query("DELETE FROM orbit_safety_flags WHERE user_id LIKE 'part31-%'");
    await pool.query("DELETE FROM orbit_presence WHERE user_id LIKE 'part31-%'");
    await pool.query("DELETE FROM orbit_profiles WHERE user_id LIKE 'part31-%'");
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'part31-%'");
  });

  it('"Women only" hides her from men (and others) and stops their icebreakers; women still see her', async () => {
    expect(await nearby(man)).toContain("W31");
    expect((await http("POST", "/presence/orbit/safety-mode", woman, { safetyMode: "women_only" })).status).toBe(200);
    expect(await nearby(man)).not.toContain("W31");
    expect(await nearby(other)).not.toContain("W31");
    expect(await nearby(sender)).toContain("W31");
    // She only sees women.
    expect(await nearby(woman)).toEqual(["S31"]);
    const r = await http("POST", "/orbit/requests", man, { toPublicId: pubIds[woman], type: "sayhi" });
    expect(r.status).toBe(403);
    expect(r.j.code).toBeUndefined(); // same generic answer as a block — doesn't reveal her setting
    expect((await http("POST", "/orbit/requests", sender, { toPublicId: pubIds[woman], type: "coffee" })).status).toBe(201);
    await http("POST", "/presence/orbit/safety-mode", woman, { safetyMode: "off" });
  });

  it("icebreakers notify by Orbit nickname only — never the real sender — and accepting notifies back", async () => {
    const created = await http("POST", "/orbit/requests", man, { toPublicId: pubIds[other], type: "movie" });
    expect(created.status).toBe(201);
    await new Promise((r) => setTimeout(r, 300));
    const got = (await notes(other)).find((n) => n.type === "orbit_icebreaker");
    expect(got).toBeTruthy();
    expect(got!.actor_user_id).toBeNull();
    expect(got!.metadata.nickname).toBe("M31");
    expect(JSON.stringify(got!.metadata)).not.toContain(man);

    expect((await http("POST", `/orbit/requests/${created.j.request.id}/accept`, other)).status).toBe(200);
    await new Promise((r) => setTimeout(r, 300));
    const back = (await notes(man)).find((n) => n.type === "orbit_icebreaker_accepted");
    expect(back?.actor_user_id).toBeNull();
    expect(back?.metadata.nickname).toBe("O31");
  });

  it("requests carry the other person's Orbit nickname, so matches can be listed even when they aren't nearby", async () => {
    const list = (await http("GET", "/orbit/requests", man)).j;
    const match = list.outgoing.find((r: any) => r.counterpartPublicId === pubIds[other]);
    expect(match).toMatchObject({ status: "accepted", counterpartNickname: "O31" });
    expect(JSON.stringify(list)).not.toContain(other); // still no real ids
  });

  it("the daily icebreaker limit is enforced on the server (10 per 24h for unverified accounts)", async () => {
    const before = (await http("GET", "/orbit/requests", sender)).j;
    expect(before.dailyLimit).toBe(10);
    expect(before.remainingToday).toBe(9); // sent one earlier
    // Fill up the allowance directly (each pair is separately rate limited).
    for (let i = 0; i < 9; i++) {
      await pool.query(`INSERT INTO orbit_requests (id, from_user_id, to_user_id, type) VALUES (gen_random_uuid(), $1, $2, 'sayhi')`, [sender, `part31-fake-${i}-${stamp}`]);
    }
    expect((await http("GET", "/orbit/requests", sender)).j.remainingToday).toBe(0);
    const r = await http("POST", "/orbit/requests", sender, { toPublicId: pubIds[man], type: "sayhi" });
    expect(r.status).toBe(429);
    expect(r.j.code).toBe("DAILY_LIMIT");
  });

  it("an Orbit profile photo must be an https link", async () => {
    expect((await http("POST", "/presence/orbit/profile", other, { nickname: "O31", age: 25, gender: "other", avatar: "data:image/png;base64,AAAA" })).status).toBe(400);
    const ok = await http("POST", "/presence/orbit/profile", other, { nickname: "O31", age: 25, gender: "other", avatar: "https://cdn.example/o.jpg" });
    expect(ok.j.profile.avatar).toBe("https://cdn.example/o.jpg");
  });
});
