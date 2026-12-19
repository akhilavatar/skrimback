// -----------------------------------------------------------------------------
// PART 117 — Jyotish Mitra round 19: the lifetime pass.
// Paid features answer 402 without the pass; Razorpay (mocked) and coins
// both give it; the server sets the price; admins can give and take it away.
// -----------------------------------------------------------------------------
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { installRazorpayMock } from "./helpers/razorpayMock.js";
import { pool } from "../src/db/pool.js";
import { config } from "../src/config.js";

const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };

describe("Part 117 — Jyotish Mitra round 19 lifetime pass", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part117-asha-${stamp}`; // pays with Razorpay
  const ravi = `part117-ravi-${stamp}`; // pays with coins
  const admin = `part117-admin-${stamp}`;
  const gift = `part117-gift-${stamp}`;
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  const sign = (orderId: string, paymentId: string) => createHmac("sha256", process.env.RAZORPAY_KEY_SECRET!).update(`${orderId}|${paymentId}`).digest("hex");

  beforeAll(async () => {
    server = await getTestServer();
    installRazorpayMock();
    config.adminUserIds.push(admin);
    for (const u of [asha, ravi, admin, gift]) await pool.query(`INSERT INTO users (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`, [u]);
  });
  afterAll(async () => {
    config.adminUserIds.splice(config.adminUserIds.indexOf(admin), 1);
    await pool.query(`DELETE FROM jyotish_passes WHERE user_id LIKE 'part117-%'`).catch(() => {});
    await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part117-%'`).catch(() => {});
    await pool.query(`DELETE FROM coin_balances WHERE user_id LIKE 'part117-%'`).catch(() => {});
  });

  it("defaults: ₹9, three features behind the pass, no refunds", async () => {
    const r = await call("GET", "/jyotish/pass", asha);
    expect(r.status).toBe(200);
    expect(r.j.pass).toMatchObject({ active: false, pricePaise: 900, refundDays: 0 });
    expect(r.j.pass.features.sort()).toEqual(["match", "personal_horoscope", "report"]);
    expect(r.j.pass.priceCoins).toBeGreaterThan(0);
  });

  it("paid features answer 402 without the pass; free ones still work", async () => {
    const p = await call("POST", "/jyotish/profiles", asha, { name: "Asha", relation: "self", ...base });
    const id = p.j.profile.id;
    const rep = await call("GET", `/jyotish/profiles/${id}/report`, asha);
    expect(rep.status).toBe(402);
    expect(rep.j).toMatchObject({ code: "PASS_REQUIRED", feature: "report", pricePaise: 900 });
    expect((await call("GET", `/jyotish/profiles/${id}/day-score?date=2026-01-01&lat=17.4&lon=78.5&tz=Asia/Kolkata`, asha)).status).toBe(402);
    expect((await call("POST", "/jyotish/match", asha, { groomProfileId: id, brideProfileId: id })).j.code).toBe("PASS_REQUIRED");
    // Kundli and doshas stay free.
    expect((await call("GET", `/jyotish/profiles/${id}/chart`, asha)).status).toBe(200);
    expect((await call("GET", `/jyotish/profiles/${id}/doshas`, asha)).status).toBe(200);
  });

  it("Razorpay: the server sets ₹9 whatever the app sends, verify gives the pass, a second order is refused", async () => {
    const order = await call("POST", "/payments/create-order", asha, { amount: 100, currency: "INR", purchaseType: "jyotish_pass" });
    expect(order.status).toBe(200);
    expect(order.j.amount).toBe(900);
    const paymentId = `pay_test_${stamp}`;
    const v = await call("POST", "/payments/verify", asha, { razorpay_order_id: order.j.orderId, razorpay_payment_id: paymentId, razorpay_signature: sign(order.j.orderId, paymentId) });
    expect(v.status).toBe(200);
    expect(v.j.jyotishPassActivated).toBe(true);
    expect((await call("GET", "/jyotish/pass", asha)).j.pass).toMatchObject({ active: true, source: "razorpay" });
    const again = await call("POST", "/payments/create-order", asha, { amount: 900, currency: "INR", purchaseType: "jyotish_pass" });
    expect(again.status).toBe(409);
    // Now the report opens.
    const list = await call("GET", "/jyotish/profiles", asha);
    expect((await call("GET", `/jyotish/profiles/${list.j.profiles[0].id}/report`, asha)).status).toBe(200);
  });

  it("coins: not enough coins is refused without charging; enough coins gives the pass once", async () => {
    const price = (await call("GET", "/jyotish/pass", ravi)).j.pass.priceCoins as number;
    await pool.query(`INSERT INTO coin_balances (user_id, balance, total_earned, total_spent) VALUES ($1, $2, $2, 0) ON CONFLICT (user_id) DO UPDATE SET balance = $2`, [ravi, price - 1]);
    const low = await call("POST", "/jyotish/pass/coins", ravi);
    expect(low.status).toBe(402);
    expect(low.j).toMatchObject({ code: "NOT_ENOUGH_COINS", needed: price, balance: price - 1 });
    await pool.query(`UPDATE coin_balances SET balance = $2 WHERE user_id = $1`, [ravi, price + 5]);
    const ok = await call("POST", "/jyotish/pass/coins", ravi);
    expect(ok.status).toBe(200);
    expect(ok.j).toMatchObject({ coinsSpent: price, balance: 5 });
    expect(ok.j.pass).toMatchObject({ active: true, source: "coins" });
    expect((await call("POST", "/jyotish/pass/coins", ravi)).status).toBe(409);
  });

  it("admin list, gift and take away; hidden from everyone else", async () => {
    expect((await call("GET", "/jyotish/admin/passes", asha)).status).toBe(404);
    expect((await call("POST", "/jyotish/admin/passes/grant", asha, { userId: gift })).status).toBe(404);

    expect((await call("POST", "/jyotish/admin/passes/grant", admin, { userId: gift })).status).toBe(200);
    expect((await call("GET", "/jyotish/pass", gift)).j.pass).toMatchObject({ active: true, source: "admin" });
    const list = await call("GET", "/jyotish/admin/passes?limit=200", admin);
    expect(list.status).toBe(200);
    expect(list.j.passes.map((p: any) => p.userId)).toEqual(expect.arrayContaining([asha, ravi, gift]));

    expect((await call("POST", "/jyotish/admin/passes/revoke", admin, { userId: gift, reason: "test" })).status).toBe(200);
    expect((await call("GET", "/jyotish/pass", gift)).j.pass.active).toBe(false);
    expect((await call("POST", "/jyotish/admin/passes/revoke", admin, { userId: gift, reason: "again" })).status).toBe(404);
  });

  it("an empty feature list makes everything free again", async () => {
    const saved = config.jyotish.passFeatures.splice(0);
    try {
      const p = await call("POST", "/jyotish/profiles", gift, { name: "Gift", relation: "self", ...base });
      expect((await call("GET", `/jyotish/profiles/${p.j.profile.id}/report`, gift)).status).toBe(200);
    } finally {
      config.jyotish.passFeatures.push(...saved);
    }
  });
});
