// -----------------------------------------------------------------------------
// PART 81 — Low round 4 (profile and settings): portfolio reorder must list
// every entry once (IDN-B48), name and age rules on the profile (SET-B01),
// going public accepts waiting follow requests (SET-B10), and the "people
// also follow" list (IDN-B17).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 81 — Low round 4: profile and settings", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [a, b, c, d] = ["a", "b", "c", "d"].map((n) => `part81-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    for (const [u, name] of [[a, "Asha"], [b, "Bala"], [c, "Chitra"], [d, "Dev"]] as const) {
      const r = await http("PATCH", "/users/me", u, { username: `p81${name.toLowerCase()}${stamp}`.slice(0, 30), displayName: name });
      expect(r.status).toBe(200);
    }
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM portfolio_entries WHERE user_id LIKE 'part81-%'`);
    await pool.query(`DELETE FROM follows WHERE follower_id LIKE 'part81-%' OR followee_id LIKE 'part81-%'`);
    await pool.query(`DELETE FROM follow_requests WHERE requester_id LIKE 'part81-%' OR target_id LIKE 'part81-%'`).catch(() => undefined);
  });

  it("only accepts a portfolio order that lists every entry once", async () => {
    const ids: string[] = [];
    for (const title of ["One", "Two"]) {
      const r = await http("POST", "/users/me/portfolio", a, { title });
      expect(r.status).toBe(201);
      ids.push(r.j.entry?.id ?? r.j.id);
    }
    expect((await http("PUT", "/users/me/portfolio/order", a, { orderedIds: [ids[0]] })).status).toBe(400);
    expect((await http("PUT", "/users/me/portfolio/order", a, { orderedIds: [ids[0], ids[0]] })).status).toBe(400);
    expect((await http("PUT", "/users/me/portfolio/order", a, { orderedIds: [ids[1], ids[0]] })).status).toBeLessThan(300);
  });

  it("refuses a one-letter name and an under-13 birthday", async () => {
    expect((await http("PATCH", "/users/me", a, { displayName: "A" })).status).toBe(400);
    const young = new Date(Date.now() - 10 * 365 * 86400_000).toISOString().slice(0, 10);
    expect((await http("PATCH", "/users/me", a, { dateOfBirth: young })).status).toBe(400);
  });

  it("accepts waiting follow requests when an account goes public", async () => {
    expect((await http("PATCH", "/users/me/privacy", b, { isPrivate: true })).status).toBe(200);
    const asked = await http("POST", `/follows/${b}`, c);
    expect(asked.status).toBeLessThan(300);
    expect((await http("PATCH", "/users/me/privacy", b, { isPrivate: false })).status).toBe(200);
    const follows = await pool.query(`SELECT 1 FROM follows WHERE follower_id = $1 AND followee_id = $2`, [c, b]);
    expect(follows.rowCount).toBe(1);
  });

  it("lists people this account's followers also follow", async () => {
    // c and d follow a; both also follow b, so b shows up for a viewer (d's view excludes what d already follows).
    for (const [f, t] of [[c, a], [d, a], [c, b]] as const) {
      await pool.query(`INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [f, t]);
    }
    const r = await http("GET", `/users/${a}/also-follow`, d);
    expect(r.status).toBe(200);
    const ids = (r.j.people as Array<{ userId: string }>).map((p) => p.userId);
    expect(ids).toContain(b);
    expect(ids).not.toContain(a);
    expect(ids).not.toContain(d);
  });
});
