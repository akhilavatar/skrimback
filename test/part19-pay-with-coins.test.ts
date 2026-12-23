// -----------------------------------------------------------------------------
// PART 19 — Pay for a paid World with coins.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { giveAdultDob } from "./helpers/adultDob.js";
import { coinPriceForPaise } from "../src/services/coinsService.js";

describe("Part 19 — pay with coins", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const owner = `part19-owner-${stamp}`;
  const buyer = `part19-buyer-${stamp}`;
  const poor = `part19-poor-${stamp}`;
  let worldId = "";
  const createWorld = async (body: Record<string, unknown>) => (await (await send("POST", "/worlds", owner, body)).json()).world.worldId as string;

  beforeAll(async () => {
    server = await getTestServer();
    await giveAdultDob(owner);
    await pool.query(`INSERT INTO coin_balances (user_id, balance, total_earned, total_spent) VALUES ($1, 2000000, 2000000, 0) ON CONFLICT (user_id) DO UPDATE SET balance = 2000000`, [buyer]);
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part19-%'`);
    await pool.query(`DELETE FROM payment_orders WHERE user_id LIKE 'part19-%'`);
    await pool.query(`DELETE FROM coin_balances WHERE user_id LIKE 'part19-%'`);
    await pool.query(`DELETE FROM world_members WHERE world_id IN (SELECT world_id FROM worlds WHERE owner_user_id LIKE 'part19-%')`);
    await pool.query(`DELETE FROM worlds WHERE owner_user_id LIKE 'part19-%'`);
  });

  const send = (method: string, path: string, u: string, body?: unknown) =>
    fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

  it("prices in coins from the real price, takes the coins once, records the payment and joins", async () => {
    const created = await send("POST", "/worlds", owner, { name: "Paid World", isPaid: true, pricePaise: 9900 });
    expect(created.status).toBeLessThan(300);
    worldId = (await created.json()).world.worldId;
    const expected = coinPriceForPaise(9900);
    expect(expected).toBe(990000); // ₹99 at the base pack rate (₹1 = 10,000 coins)

    const price = await (await send("GET", `/worlds/${worldId}/coin-price`, buyer)).json();
    expect(price).toMatchObject({ isPaid: true, coins: expected, balance: 2000000, alreadyPaid: false });

    const paid = await send("POST", `/worlds/${worldId}/pay-with-coins`, buyer);
    expect(paid.status).toBe(200);
    expect(await paid.json()).toMatchObject({ coinsSpent: expected, balance: 2000000 - expected, joined: true, alreadyPaid: false });

    const again = await (await send("POST", `/worlds/${worldId}/pay-with-coins`, buyer)).json();
    expect(again).toMatchObject({ alreadyPaid: true, coinsSpent: 0, balance: 2000000 - expected });

    const member = await pool.query(`SELECT 1 FROM world_members WHERE world_id = $1 AND user_id = $2`, [worldId, buyer]);
    expect(member.rowCount).toBe(1);
    const ledger = await pool.query(`SELECT amount, related_payment_id FROM coin_transactions WHERE user_id = $1`, [buyer]);
    expect(ledger.rows).toHaveLength(1);
    expect(Number(ledger.rows[0].amount)).toBe(-expected);
    expect(ledger.rows[0].related_payment_id).toMatch(/^coins_/);
  });

  it("refuses with 402 when the balance is too low, and takes nothing", async () => {
    const res = await send("POST", `/worlds/${worldId}/pay-with-coins`, poor);
    expect(res.status).toBe(402);
    expect(await res.json()).toMatchObject({ code: "INSUFFICIENT_COINS", needed: 990000, balance: 0 });
    const orders = await pool.query(`SELECT 1 FROM payment_orders WHERE user_id = $1`, [poor]);
    expect(orders.rowCount).toBe(0);
  });

  it("two taps at the same time still charge only once", async () => {
    const w2 = await createWorld({ name: "Paid World B", isPaid: true, pricePaise: 100 });
    await pool.query(`UPDATE coin_balances SET balance = 50000 WHERE user_id = $1`, [buyer]);
    const [a, b] = await Promise.all([send("POST", `/worlds/${w2}/pay-with-coins`, buyer), send("POST", `/worlds/${w2}/pay-with-coins`, buyer)]);
    const bodies = [await a.json(), await b.json()];
    expect(bodies.filter((x) => x.coinsSpent > 0), JSON.stringify(bodies)).toHaveLength(1);
    const bal = await pool.query(`SELECT balance FROM coin_balances WHERE user_id = $1`, [buyer]);
    expect(Number(bal.rows[0].balance)).toBe(50000 - coinPriceForPaise(100));
    await pool.query(`DELETE FROM world_members WHERE world_id = $1`, [w2]);
    await pool.query(`DELETE FROM worlds WHERE world_id = $1`, [w2]);
  });

  it("free Worlds can't be paid for", async () => {
    const w3 = await createWorld({ name: "Free World" });
    expect((await send("POST", `/worlds/${w3}/pay-with-coins`, buyer)).status).toBe(400);
    await pool.query(`DELETE FROM world_members WHERE world_id = $1`, [w3]);
    await pool.query(`DELETE FROM worlds WHERE world_id = $1`, [w3]);
  });
});
