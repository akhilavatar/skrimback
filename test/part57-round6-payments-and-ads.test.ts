// -----------------------------------------------------------------------------
// PART 57 — fix round 6: payments and ads.
//  - PRO-B02: an ad campaign is always charged its own full price.
//  - WLD-B38: someone who already paid for a World isn't charged again.
//  - PRO-B10: an ad counts as seen only when the app says it was seen, and
//    a dismissed ad isn't shown to that person again.
// -----------------------------------------------------------------------------

import { createHmac, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { freshUserId } from "./helpers/roomHelpers.js";
import { installRazorpayMock } from "./helpers/razorpayMock.js";
import { pool } from "../src/db/pool.js";
import { selectAdForUser } from "../src/services/promoteService.js";

const SECRET = process.env.RAZORPAY_KEY_SECRET!;
const sign = (orderId: string, paymentId: string) => createHmac("sha256", SECRET).update(`${orderId}|${paymentId}`).digest("hex");

describe("Part 57 — round 6: payments and ads", () => {
  let server: TestServerHandle;
  const campaignIds: string[] = [];
  const worldIds: string[] = [];

  beforeAll(async () => {
    server = await getTestServer();
    installRazorpayMock();
  });

  afterAll(async () => {
    if (campaignIds.length) await pool.query("DELETE FROM ad_campaigns WHERE id = ANY($1::uuid[])", [campaignIds]);
    if (worldIds.length) await pool.query("DELETE FROM worlds WHERE world_id = ANY($1)", [worldIds]);
  });

  async function post(userId: string, path: string, body: unknown = {}): Promise<Response> {
    return fetch(`${server.baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${signAccessToken({ subject: userId })}` },
      body: JSON.stringify(body),
    });
  }

  async function makeCampaign(creator: string, opts: { totalPaise?: number; status?: string; format?: string } = {}): Promise<string> {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO ad_campaigns (creator_user_id, format, goal, reach_scope, duration_days, base_cost_paise, gst_paise, total_paise, start_date, end_date, status, headline, frequency_cap_per_day)
       VALUES ($1, $2, 'clicks', 'worldwide', 7, 50000, 9000, $3, CURRENT_DATE, CURRENT_DATE + 7, $4, 'Part57 ad', 5)
       RETURNING id`,
      [creator, opts.format ?? "post", opts.totalPaise ?? 59000, opts.status ?? "pending_payment"],
    );
    campaignIds.push(r.rows[0].id);
    return r.rows[0].id;
  }

  it("charges an ad campaign its own full price, whatever amount the app sends", async () => {
    const owner = freshUserId("p57-adowner");
    const campaignId = await makeCampaign(owner, { totalPaise: 59000 });
    const res = await post(owner, "/payments/create-order", { amount: 100, currency: "INR", purchaseType: "ad_campaign", referenceId: campaignId });
    expect(res.status).toBe(200);
    expect((await res.json()).amount).toBe(59000);
  });

  it("won't create an order for someone else's campaign, or one already paid", async () => {
    const owner = freshUserId("p57-adowner2");
    const other = freshUserId("p57-other");
    const campaignId = await makeCampaign(owner);
    expect((await post(other, "/payments/create-order", { amount: 59000, purchaseType: "ad_campaign", referenceId: campaignId })).status).toBe(404);
    const activeId = await makeCampaign(owner, { status: "active" });
    expect((await post(owner, "/payments/create-order", { amount: 59000, purchaseType: "ad_campaign", referenceId: activeId })).status).toBe(404);
  });

  it("doesn't activate a campaign from a payment smaller than its price", async () => {
    const owner = freshUserId("p57-adowner3");
    const campaignId = await makeCampaign(owner, { totalPaise: 59000 });
    // An order written before this fix, for ₹1.
    const orderId = `order_p57_${randomUUID().slice(0, 8)}`;
    await pool.query(
      `INSERT INTO payment_orders (order_id, user_id, purchase_type, amount, currency, status, reference_id)
       VALUES ($1, $2, 'ad_campaign', 100, 'INR', 'created', $3)`,
      [orderId, owner, campaignId],
    );
    const paymentId = `pay_${randomUUID().slice(0, 8)}`;
    const res = await post(owner, "/payments/verify", { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: sign(orderId, paymentId) });
    expect(res.status).toBe(200);
    expect((await res.json()).campaignActivated).toBeUndefined();
    const st = await pool.query(`SELECT status FROM ad_campaigns WHERE id = $1`, [campaignId]);
    expect(st.rows[0].status).toBe("pending_payment");
  });

  it("tells someone who already paid for a World that they don't need to pay again", async () => {
    const owner = freshUserId("p57-wowner");
    const buyer = freshUserId("p57-buyer");
    const worldId = `p57-world-${randomUUID().slice(0, 8)}`;
    worldIds.push(worldId);
    await pool.query(`INSERT INTO worlds (world_id, name, owner_user_id, is_paid, price_paise) VALUES ($1, 'P57', $2, true, 9900)`, [worldId, owner]);

    const first = await post(buyer, "/payments/create-order", { amount: 9900, purchaseType: "world_subscription", referenceId: worldId });
    expect(first.status).toBe(200);
    const { orderId } = await first.json();
    const paymentId = `pay_${randomUUID().slice(0, 8)}`;
    expect((await post(buyer, "/payments/verify", { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: sign(orderId, paymentId) })).status).toBe(200);

    const again = await post(buyer, "/payments/create-order", { amount: 9900, purchaseType: "world_subscription", referenceId: worldId });
    expect(again.status).toBe(409);
    const body = await again.json();
    expect(body.code).toBe("ALREADY_PAID");
    expect(body.alreadyPaid).toBe(true);
    const orders = await pool.query(`SELECT count(*)::int AS n FROM payment_orders WHERE user_id = $1`, [buyer]);
    expect(orders.rows[0].n).toBe(1);
  });

  it("counts an ad only once it's seen, and stops showing a dismissed ad", async () => {
    const advertiser = freshUserId("p57-adv");
    const viewer = freshUserId("p57-viewer");
    const stranger = freshUserId("p57-stranger");
    const campaignId = await makeCampaign(advertiser, { status: "active" });

    // Other active campaigns in this shared test database may be picked; keep
    // asking until ours comes up (or none is left for this viewer).
    let ad = null as Awaited<ReturnType<typeof selectAdForUser>>;
    for (let i = 0; i < 40 && ad?.campaignId !== campaignId; i++) ad = await selectAdForUser(viewer, "pulse_feed");
    expect(ad?.campaignId).toBe(campaignId);
    expect(typeof ad!.impressionId).toBe("string");

    const dashboard = async () =>
      (await (await fetch(`${server.baseUrl}/ad-campaigns/${campaignId}/dashboard`, { headers: { Authorization: `Bearer ${signAccessToken({ subject: advertiser })}` } })).json()).dashboard ??
      null;
    const before = await dashboard();
    expect(before.totalImpressions).toBe(0);

    expect((await post(stranger, `/ad-impressions/${ad!.impressionId}/viewed`)).status).toBe(404);
    expect((await post(viewer, `/ad-impressions/${ad!.impressionId}/viewed`)).status).toBe(200);
    expect((await post(viewer, `/ad-impressions/${ad!.impressionId}/viewed`)).status).toBe(200);
    expect((await dashboard()).totalImpressions).toBe(1);

    expect((await post(viewer, `/ad-impressions/${ad!.impressionId}/dismiss`)).status).toBe(200);
    for (let i = 0; i < 20; i++) {
      const next = await selectAdForUser(viewer, "pulse_feed");
      expect(next?.campaignId).not.toBe(campaignId);
    }
    expect((await post(viewer, "/ad-impressions/not-a-uuid/viewed")).status).toBe(400);
  });
});
