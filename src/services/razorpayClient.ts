// -----------------------------------------------------------------------------
// src/services/razorpayClient.ts
//
// Thin wrapper around Razorpay's REST API (Orders API) and its documented
// HMAC-SHA256 payment-signature verification scheme. Uses Node's built-in
// `https`/`crypto` rather than adding the `razorpay` npm package or a
// general-purpose HTTP client dependency — this repo already prefers
// Node's own `crypto` (and, here, `https`) over a new library for a call
// surface this small (one POST, one HMAC compare); see
// backupCodeService.ts's scrypt doc comment for the same reasoning applied
// elsewhere in this codebase.
//
// config.razorpay (RAZORPAY_KEY_ID/RAZORPAY_KEY_SECRET) is read only via
// config, never process.env directly — same convention as every other
// credential in this repo. keySecret is a SECRET: sourced from AWS Secrets
// Manager / SSM Parameter Store at the ECS task-definition level in
// production, never hardcoded, never logged (see config.ts's RazorpayConfig
// doc comment).
// -----------------------------------------------------------------------------

import { createHmac, timingSafeEqual } from "node:crypto";
import https from "node:https";
import { config } from "../config.js";

const RAZORPAY_API_HOST = "api.razorpay.com";

export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
  status: string;
}

interface RazorpayErrorBody {
  error?: { description?: string; code?: string };
}

/**
 * Creates a real order via Razorpay's Orders API
 * (POST https://api.razorpay.com/v1/orders), authenticated with HTTP Basic
 * Auth using the account's key id/secret — Razorpay's documented
 * server-side auth scheme for this API, no OAuth/session token involved.
 * Throws on any non-2xx response or network failure — there is
 * deliberately no silent fallback path; a caller (paymentsService.ts)
 * must never persist a `payment_orders` row for an order Razorpay didn't
 * actually create.
 */
export function createRazorpayOrder(params: {
  amount: number;
  currency: string;
  receipt: string;
}): Promise<RazorpayOrder> {
  const body = JSON.stringify({ amount: params.amount, currency: params.currency, receipt: params.receipt });
  const auth = Buffer.from(`${config.razorpay.keyId}:${config.razorpay.keySecret}`).toString("base64");

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: RAZORPAY_API_HOST,
        path: "/v1/orders",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          Authorization: `Basic ${auth}`,
        },
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          raw += chunk;
        });
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          let parsed: unknown;
          try {
            parsed = raw.length > 0 ? JSON.parse(raw) : {};
          } catch {
            reject(new Error(`Razorpay order creation returned a non-JSON response (status ${status}).`));
            return;
          }

          if (status < 200 || status >= 300) {
            const description = (parsed as RazorpayErrorBody).error?.description;
            reject(new Error(`Razorpay order creation failed (status ${status}): ${description ?? raw}`));
            return;
          }

          resolve(parsed as RazorpayOrder);
        });
      },
    );
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

/**
 * Razorpay's documented payment-verification scheme: HMAC-SHA256 of
 * `"{order_id}|{payment_id}"`, keyed by the account's key SECRET (never the
 * key id, which is not a secret), compared against the signature the
 * client returned from Razorpay Checkout. `timingSafeEqual` (not `===`) —
 * same defense-in-depth convention this repo already uses for backup-code
 * hash comparison (backupCodeService.ts's verifyCode); the length check
 * before it is required because `timingSafeEqual` throws on
 * differently-sized buffers rather than returning false.
 */
export function verifyPaymentSignature(orderId: string, paymentId: string, signature: string): boolean {
  const expected = createHmac("sha256", config.razorpay.keySecret).update(`${orderId}|${paymentId}`).digest("hex");
  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(signature, "utf8");
  return expectedBuf.length === actualBuf.length && timingSafeEqual(expectedBuf, actualBuf);
}
