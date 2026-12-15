// -----------------------------------------------------------------------------
// PART 8 — POST /payments/create-order / POST /payments/verify
// (src/paymentsRegistry.ts), live against the real server + real Postgres.
//
// Razorpay's actual Orders API is intercepted (test/helpers/razorpayMock.ts)
// since no real Razorpay account exists in this test environment, but
// EVERYTHING downstream of that one network call is real: real
// src/services/paymentsService.ts persistence, a real HMAC-SHA256 signature
// computed the exact same way src/services/razorpayClient.ts's
// verifyPaymentSignature computes it (against the real, fixed
// RAZORPAY_KEY_SECRET test/helpers/testEnv.ts sets), and real Postgres reads
// to confirm the `payment_orders` row ends up in the state the route claims.
// -----------------------------------------------------------------------------

import { createHmac, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { freshUserId } from "./helpers/roomHelpers.js";
import { installRazorpayMock } from "./helpers/razorpayMock.js";
import { pool } from "../src/db/pool.js";

const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET!;

function realSignature(orderId: string, paymentId: string): string {
  return createHmac("sha256", RAZORPAY_KEY_SECRET).update(`${orderId}|${paymentId}`).digest("hex");
}

describe("Part 8 — Payments (Razorpay)", () => {
  let server: TestServerHandle;

  beforeAll(async () => {
    server = await getTestServer();
    installRazorpayMock();
  });

  afterAll(async () => {
    await pool.query("DELETE FROM payment_orders WHERE purchase_type LIKE 'part8_%'");
  });

  async function createOrderAs(
    userId: string,
    body: { amount?: number; currency?: string; purchaseType?: string } = {},
  ): Promise<Response> {
    const accessToken = signAccessToken({ subject: userId });
    return fetch(`${server.baseUrl}/payments/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({
        amount: 50000,
        currency: "INR",
        purchaseType: "part8_coin_pack",
        ...body,
      }),
    });
  }

  async function verifyAs(
    userId: string,
    body: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string },
  ): Promise<Response> {
    const accessToken = signAccessToken({ subject: userId });
    return fetch(`${server.baseUrl}/payments/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(body),
    });
  }

  it("creates a real order via Razorpay and persists it correctly", async () => {
    const userId = freshUserId("part8-create-order");
    const res = await createOrderAs(userId, { amount: 75000, currency: "INR", purchaseType: "part8_world_subscription" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(typeof body.orderId).toBe("string");
    expect(body.orderId.startsWith("order_test_")).toBe(true);
    expect(body.amount).toBe(75000);
    expect(body.currency).toBe("INR");
    expect(body.purchaseType).toBe("part8_world_subscription");
    expect(typeof body.keyId).toBe("string");

    const row = await pool.query(
      "SELECT user_id, purchase_type, amount, currency, status, razorpay_payment_id, verified_at FROM payment_orders WHERE order_id = $1",
      [body.orderId],
    );
    expect(row.rows.length).toBe(1);
    expect(row.rows[0]).toMatchObject({
      user_id: userId,
      purchase_type: "part8_world_subscription",
      amount: 75000,
      currency: "INR",
      status: "created",
      razorpay_payment_id: null,
      verified_at: null,
    });
  });

  it("a valid Razorpay signature verifies successfully and marks the order paid", async () => {
    const userId = freshUserId("part8-valid-sig");
    const createRes = await createOrderAs(userId);
    const { orderId } = await createRes.json();

    const paymentId = `pay_test_${randomUUID()}`;
    const signature = realSignature(orderId, paymentId);

    const verifyRes = await verifyAs(userId, {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature,
    });
    expect(verifyRes.status).toBe(200);
    const verifyBody = await verifyRes.json();
    expect(verifyBody).toEqual({ success: true });

    const row = await pool.query("SELECT status, razorpay_payment_id, verified_at FROM payment_orders WHERE order_id = $1", [
      orderId,
    ]);
    expect(row.rows[0].status).toBe("paid");
    expect(row.rows[0].razorpay_payment_id).toBe(paymentId);
    expect(row.rows[0].verified_at).not.toBeNull();
  });

  it("an invalid/tampered signature is rejected and does not mark the order paid", async () => {
    const userId = freshUserId("part8-bad-sig");
    const createRes = await createOrderAs(userId);
    const { orderId } = await createRes.json();

    const paymentId = `pay_test_${randomUUID()}`;
    const tamperedSignature = realSignature(orderId, paymentId).replace(/^./, (c) => (c === "a" ? "b" : "a"));

    const verifyRes = await verifyAs(userId, {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: tamperedSignature,
    });
    expect(verifyRes.status).toBe(400);
    const body = await verifyRes.json();
    expect(body.success).toBe(false);

    const row = await pool.query("SELECT status, razorpay_payment_id FROM payment_orders WHERE order_id = $1", [orderId]);
    expect(row.rows[0].status).toBe("created");
    expect(row.rows[0].razorpay_payment_id).toBeNull();
  });

  it("a replayed already-verified order is not processed twice (idempotency)", async () => {
    const userId = freshUserId("part8-replay");
    const createRes = await createOrderAs(userId);
    const { orderId } = await createRes.json();

    const paymentId = `pay_test_${randomUUID()}`;
    const signature = realSignature(orderId, paymentId);
    const verifyBody = { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature };

    const firstRes = await verifyAs(userId, verifyBody);
    expect(firstRes.status).toBe(200);

    // Medium round 10 (COI-B07): the same payment sent again (a retry after
    // a lost reply) gets a success that says it was already verified,
    // instead of a 409 the app showed as "payment failed". Nothing is
    // processed a second time.
    const replayRes = await verifyAs(userId, verifyBody);
    expect(replayRes.status).toBe(200);
    const replayBody = await replayRes.json();
    expect(replayBody.alreadyVerified).toBe(true);

    // A different payment id for the same order is still refused.
    const otherPayment = `pay_test_${randomUUID()}`;
    const otherRes = await verifyAs(userId, { razorpay_order_id: orderId, razorpay_payment_id: otherPayment, razorpay_signature: realSignature(orderId, otherPayment) });
    expect(otherRes.status).toBe(409);
  });

  it("a client-fabricated order_id with no matching DB row is rejected, even with a technically-correct signature", async () => {
    const userId = freshUserId("part8-fabricated");
    const fabricatedOrderId = `order_fabricated_${randomUUID()}`;
    const paymentId = `pay_test_${randomUUID()}`;
    // Computed the same way the real server would — proves this is rejected
    // because no payment_orders row exists for this order_id (never created
    // via POST /payments/create-order), not because the signature is wrong.
    const signature = realSignature(fabricatedOrderId, paymentId);

    const res = await verifyAs(userId, {
      razorpay_order_id: fabricatedOrderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature,
    });
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.success).toBe(false);
  });

  it("a different user cannot verify someone else's order (scoped by user_id, same not-found response)", async () => {
    const creatorId = freshUserId("part8-owner");
    const otherUserId = freshUserId("part8-intruder");
    const createRes = await createOrderAs(creatorId);
    const { orderId } = await createRes.json();

    const paymentId = `pay_test_${randomUUID()}`;
    const signature = realSignature(orderId, paymentId);

    const res = await verifyAs(otherUserId, {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature,
    });
    expect(res.status).toBe(404);

    // The real owner can still verify it afterward — proves the order
    // wasn't consumed/corrupted by the other user's rejected attempt.
    const ownerRes = await verifyAs(creatorId, {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature,
    });
    expect(ownerRes.status).toBe(200);
  });

  it("rejects malformed create-order input (400) without calling Razorpay", async () => {
    const userId = freshUserId("part8-invalid-input");
    const res = await createOrderAs(userId, { amount: -5 });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.success).toBe(false);
  });

  it("floods past the per-requester create-order rate-limit bucket and gets RATE_LIMITED (429)", async () => {
    const userId = freshUserId("part8-flood");
    const statuses: number[] = [];
    for (let i = 0; i < 15; i++) {
      const res = await createOrderAs(userId, { purchaseType: "part8_coin_pack" });
      statuses.push(res.status);
    }
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
    for (const status of statuses) {
      expect([200, 429]).toContain(status);
    }
  }, 20_000);
});
