// -----------------------------------------------------------------------------
// PART 211 — Kheti Duniya round 11: friends' farms. Only friends (you follow
// each other, no block) can see a farm, only when it is open to visits, and
// only the plot and a few counts. Seed and water gifts go once a day of each
// kind and are collected once.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 211 — Kheti Duniya friends", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const a = `part211-a-${stamp}`, b = `part211-b-${stamp}`, c = `part211-c-${stamp}`;
  const ua = `p211a${stamp}`, ub = `p211b${stamp}`, uc = `p211c${stamp}`;
  const http = async (method: string, path: string, body: unknown, who: string) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const world = (open: boolean) => ({ s: { open, home: 3, farm: { beds: [{ tilled: true, water: 60, plant: { crop: "wheat", growth: 0.5, health: 0.9 } }] }, learn: { passed: ["mulch", "compost"] }, diary: [{ kind: "note", ref: "private note" }], streak: { count: 4 } }, at: Date.now() });

  beforeAll(async () => {
    server = await getTestServer();
    for (const [id, u] of [[a, ua], [b, ub], [c, uc]]) await pool.query(`INSERT INTO users (user_id, username, display_name) VALUES ($1, $2, $2) ON CONFLICT DO NOTHING`, [id, u]);
    await pool.query(`INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2), ($2, $1), ($1, $3) ON CONFLICT DO NOTHING`, [a, b, c]);
    for (const [who, open] of [[b, true], [c, true]] as const) expect((await http("PUT", "/games/kheti_world/levels/save", { level: 1, state: world(open) }, who)).status).toBe(200);
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM kheti_gifts WHERE from_user LIKE 'part211-%' OR to_user LIKE 'part211-%'`).catch(() => {});
    await pool.query(`DELETE FROM game_level_saves WHERE user_id LIKE 'part211-%'`).catch(() => {});
    await pool.query(`DELETE FROM follows WHERE follower_id LIKE 'part211-%'`).catch(() => {});
    await pool.query(`DELETE FROM blocked_users WHERE blocker_id LIKE 'part211-%'`).catch(() => {});
    await pool.query(`DELETE FROM users WHERE user_id LIKE 'part211-%'`).catch(() => {});
  });

  it("lists only friends who follow you back", async () => {
    const r = await http("GET", "/games/kheti/friends", undefined, a);
    expect(r.status).toBe(200);
    const names = r.j.friends.map((f: any) => f.username);
    expect(names).toContain(ub);
    expect(names).not.toContain(uc);
    expect(JSON.stringify(r.j)).not.toContain(b);
  });

  it("shows a friend's plot and counts, never their diary", async () => {
    const r = await http("GET", `/games/kheti/farm/${ub}`, undefined, a);
    expect(r.status).toBe(200);
    expect(r.j.farm.beds[0].crop).toBe("wheat");
    expect(r.j.farm.learned).toBe(2);
    expect(r.j.farm.streak).toBe(4);
    expect(JSON.stringify(r.j)).not.toContain("private note");
    expect((await http("GET", `/games/kheti/farm/${uc}`, undefined, a)).status).toBe(404);
  });

  it("hides a farm that is closed to visits, or when blocked", async () => {
    await http("PUT", "/games/kheti_world/levels/save", { level: 1, state: world(false) }, b);
    expect((await http("GET", `/games/kheti/farm/${ub}`, undefined, a)).status).toBe(404);
    await http("PUT", "/games/kheti_world/levels/save", { level: 1, state: world(true) }, b);
    await pool.query(`INSERT INTO blocked_users (blocker_id, blocked_id) VALUES ($1, $2)`, [b, a]);
    expect((await http("GET", `/games/kheti/farm/${ub}`, undefined, a)).status).toBe(404);
    await pool.query(`DELETE FROM blocked_users WHERE blocker_id = $1`, [b]);
  });

  it("sends a gift once a day and hands it out once", async () => {
    expect((await http("POST", `/games/kheti/farm/${ub}/gift`, { kind: "seeds", crop: "moong" }, a)).status).toBe(200);
    expect((await http("POST", `/games/kheti/farm/${ub}/gift`, { kind: "seeds", crop: "ragi" }, a)).status).toBe(409);
    expect((await http("POST", `/games/kheti/farm/${ub}/gift`, { kind: "water" }, a)).status).toBe(200);
    expect((await http("POST", `/games/kheti/farm/${ub}/gift`, { kind: "seeds" }, a)).status).toBe(400);
    const got = await http("POST", "/games/kheti/gifts/claim", {}, b);
    expect(got.j.gifts.length).toBe(2);
    expect(got.j.gifts.find((g: any) => g.kind === "seeds").crop).toBe("moong");
    expect((await http("POST", "/games/kheti/gifts/claim", {}, b)).j.gifts.length).toBe(0);
  });
});
