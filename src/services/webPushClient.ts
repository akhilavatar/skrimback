// -----------------------------------------------------------------------------
// src/services/webPushClient.ts
//
// Thin wrapper around the real `web-push` npm library (the maintained,
// standard implementation of the Web Push protocol — VAPID-signed
// requests, ECDH/AES-GCM payload encryption per RFC 8291) — same "prefer a
// real, maintained library over hand-rolling this" posture this repo
// already applied for WebAuthn (@simplewebauthn/server) rather than a
// hand-rolled cryptographic implementation. Callers never talk to
// `web-push` directly — only through `sendWebPush` below, so the one
// "never throws, classify every outcome" contract lives in exactly one
// place.
//
// VAPID keys (config.webPush) are configured once, at module load, if
// present in this environment — see WebPushConfig's doc comment
// (src/config.ts) for why this whole feature is optional rather than
// required-at-startup.
// -----------------------------------------------------------------------------

import webpush from "web-push";
import { config } from "../config.js";
import { logError } from "../logger.js";

if (config.webPush) {
  webpush.setVapidDetails(config.webPush.subject, config.webPush.publicKey, config.webPush.privateKey);
}

export class WebPushNotConfiguredError extends Error {
  constructor() {
    super("Web Push is not configured in this environment.");
    this.name = "WebPushNotConfiguredError";
  }
}

export interface WebPushSubscriptionTarget {
  endpoint: string;
  p256dhKey: string;
  authKey: string;
}

export type WebPushSendOutcome =
  // Delivered to the push service successfully (this does NOT guarantee
  // the end device has shown it yet — only that the push service accepted
  // it for delivery, the same "fire and forget beyond this point" contract
  // every push-notification system has).
  | { outcome: "success" }
  // The push service reported the subscription no longer exists (HTTP 404)
  // or is gone/expired (HTTP 410) — the real, documented signal a
  // subscription should be deleted rather than retried. See
  // src/services/webPushService.ts's self-cleanup logic, which is the
  // actual caller that acts on this outcome.
  | { outcome: "expired" }
  // Any other failure (network error, other non-2xx status, malformed
  // subscription, etc.) — logged by the caller, subscription NOT deleted
  // (a transient failure shouldn't nuke a still-good subscription).
  | { outcome: "error"; message: string };

/**
 * Sends one real Web Push message to one subscription. Never throws —
 * every failure mode `web-push`'s `sendNotification` can produce is
 * caught and classified into `WebPushSendOutcome` above, so a caller
 * fanning this out across a user's several registered devices can await
 * each independently without one bad subscription aborting the others.
 *
 * `payload` is JSON-stringified here (not by the caller) so every call
 * site sends a consistently-shaped, already-serialized string to
 * `web-push`, which itself handles the actual RFC 8291 encryption against
 * the subscription's `p256dh`/`auth` keys.
 */
export async function sendWebPush(subscription: WebPushSubscriptionTarget, payload: unknown): Promise<WebPushSendOutcome> {
  if (!config.webPush) {
    return { outcome: "error", message: "Web Push is not configured in this environment." };
  }

  try {
    await webpush.sendNotification(
      {
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dhKey, auth: subscription.authKey },
      },
      JSON.stringify(payload),
    );
    return { outcome: "success" };
  } catch (err) {
    const statusCode = err instanceof webpush.WebPushError ? err.statusCode : undefined;
    if (statusCode === 404 || statusCode === 410) {
      return { outcome: "expired" };
    }

    const message = err instanceof Error ? err.message : String(err);
    logError("Web Push send failed", { endpoint: subscription.endpoint, statusCode, message });
    return { outcome: "error", message };
  }
}
