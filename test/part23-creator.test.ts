// -----------------------------------------------------------------------------
// PART 23 — Real creator stats & earnings.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 23 — creator stats & earnings", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const creator = `part23-c-${stamp}`, fan = `part23-f-${stamp}`, stampWorld = `p23-${stamp}`;
  let worldId = "";
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query("DELETE FROM coin_transactions WHERE user_id LIKE 'part23-%'");
    await pool.query("DELETE FROM payment_orders WHERE user_id LIKE 'part23-%'");
    await pool.query("DELETE FROM coin_balances WHERE user_id LIKE 'part23-%'");
    await pool.query("DELETE FROM world_members WHERE world_id = $1", [worldId]);
    await pool.query("DELETE FROM worlds WHERE world_id = $1", [worldId]);
    await pool.query("DELETE FROM content_reactions WHERE user_id LIKE 'part23-%'");
    await pool.query("DELETE FROM follows WHERE follower_id LIKE 'part23-%'");
    await pool.query("DELETE FROM pulse_posts WHERE author_user_id LIKE 'part23-%'");
    await pool.query("DELETE FROM user_stats WHERE user_id LIKE 'part23-%'");
    await pool.query("DELETE FROM users WHERE user_id LIKE 'part23-%'");
  });
  const send = (method: string, path: string, u: string, body?: unknown) =>
    fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

  it("stats are real: followers, posts, reactions received, pulse score", async () => {
    await send("PATCH", "/users/me", creator, { username: `p23c${stamp}`, displayName: "Creator" });
    await send("PATCH", "/users/me", fan, { username: `p23f${stamp}`, displayName: "Fan" });
    const p = (await (await send("POST", "/posts", creator, { caption: "hello" })).json()).post;
    await send("PUT", `/reactions/pulse_post/${p.id}`, fan, { reactionType: "blaze" });
    await send("POST", `/follows/${creator}`, fan);
    const s = await (await send("GET", `/creator/stats?username=p23c${stamp}`, fan)).json();
    expect(s).toMatchObject({ followers: 1, posts: 1, reactionsReceived: 1 });
    expect(s.pulseScore).toBeGreaterThan(0); // posting earns real Pulse Score
    expect((await send("GET", "/creator/stats?username=nobody_here_xyz", fan)).status).toBe(404);
  });

  it("earnings show real paid-World income; other sources are honestly 0", async () => {
    worldId = (await (await send("POST", "/worlds", creator, { name: `Creator World ${stampWorld}`, isPaid: true, pricePaise: 4900 })).json()).world.worldId;
    await pool.query(`INSERT INTO coin_balances (user_id, balance, total_earned, total_spent) VALUES ($1, 10000000, 10000000, 0) ON CONFLICT (user_id) DO UPDATE SET balance = 10000000`, [fan]);
    expect((await send("POST", `/worlds/${worldId}/pay-with-coins`, fan)).status).toBe(200);
    const e = await (await send("GET", "/creator/earnings/monthly", creator)).json();
    expect(e.totalThisMonth).toBe(49);
    expect(e.breakdown[0]).toMatchObject({ source: "Paid Worlds", amount: 49, available: true, detail: "1 paid member" });
    expect(e.breakdown.slice(1).every((b: any) => b.amount === 0 && b.available === false)).toBe(true);
    expect(e.trend6mo).toHaveLength(6);
    expect(e.payout).toBeNull();
    const fanEarnings = await (await send("GET", "/creator/earnings/monthly", fan)).json();
    expect(fanEarnings.totalThisMonth).toBe(0); // buyers don't earn
  });
});
