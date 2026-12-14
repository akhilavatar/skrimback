// -----------------------------------------------------------------------------
// Mocks Razorpay's Orders API (POST https://api.razorpay.com/v1/orders) so
// src/services/paymentsService.ts's createOrder can actually succeed in
// tests, without a real Razorpay account. src/services/razorpayClient.ts
// calls `https.request` directly (no SDK) — nock intercepts Node's
// http/https module the same way it already does for AWS SDK calls
// elsewhere in this suite (test/helpers/cognitoAdminMock.ts), just against
// a different host, so no extra interception mechanism is needed here.
//
// Unlike cognitoAdminMock.ts, no throwaway credential env vars are needed —
// RAZORPAY_KEY_ID/RAZORPAY_KEY_SECRET are already permanent, required
// config (test/helpers/testEnv.ts; config.ts's RazorpayConfig has no
// optional/"fails fast without credentials" mode the way the AWS SDK does),
// so there's nothing to install/restore beyond the nock interceptor itself.
// -----------------------------------------------------------------------------

import { createHash } from "node:crypto";
import nock from "nock";

const RAZORPAY_HOST = "https://api.razorpay.com";

let registered = false;

/**
 * Registers a persistent interceptor for POST /v1/orders that echoes back a
 * real-shaped Razorpay order object. `id` is deterministically derived from
 * the request body's `receipt` field (paymentsService.ts's createOrder
 * always sets this to a fresh `receipt_<uuid>` per call), so distinct calls
 * get distinct, stable order ids without this mock needing any shared
 * mutable counter. Idempotent — safe to call from multiple test files'
 * beforeAll, same convention as testAuth.ts's mockJwksEndpoint.
 */
export function installRazorpayMock(): void {
  if (registered) return;
  registered = true;

  nock(RAZORPAY_HOST)
    .persist()
    .post("/v1/orders")
    .reply(function reply(_uri, requestBody) {
      const body =
        typeof requestBody === "string" ? JSON.parse(requestBody) : (requestBody as Record<string, unknown>);
      const receipt = typeof body.receipt === "string" ? body.receipt : "unknown-receipt";
      const orderId = `order_test_${createHash("sha256").update(receipt).digest("hex").slice(0, 20)}`;
      return [
        200,
        {
          id: orderId,
          entity: "order",
          amount: body.amount,
          amount_paid: 0,
          amount_due: body.amount,
          currency: body.currency,
          receipt,
          status: "created",
          attempts: 0,
          notes: [],
          created_at: Math.floor(Date.now() / 1000),
        },
      ];
    });
}
