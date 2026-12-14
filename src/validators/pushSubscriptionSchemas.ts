// -----------------------------------------------------------------------------
// Input validation for the Web Push REST routes
// (src/pushSubscriptionsRegistry.ts). Same conventions as
// src/validators/veilWebauthnSchemas.ts: plain zod object schemas,
// `safeParse`.
//
// `endpoint`/`keys.{p256dh,auth}` come directly off the browser's real
// `PushSubscription` object (`subscription.endpoint`,
// `subscription.toJSON().keys`) — this server never generates or
// interprets them, only stores and later replays them back to `web-push`'s
// `sendNotification`. Bounded, not open-ended, as defense-in-depth (the
// primary abuse defense is rate limiting — see
// PushSubscriptionsRateLimitConfig, src/config.ts).
// -----------------------------------------------------------------------------

import { z } from "zod";

const MAX_ENDPOINT_LENGTH = 2048;
const MAX_KEY_LENGTH = 512;
const MAX_USER_AGENT_LENGTH = 256;

export const subscribeSchema = z.object({
  /** The push-service-issued URL this subscription's messages are POSTed to (e.g. https://fcm.googleapis.com/... or https://updates.push.services.mozilla.com/...). Real Push API subscriptions are always https. */
  endpoint: z.string().url("endpoint must be a valid URL").max(MAX_ENDPOINT_LENGTH),
  keys: z.object({
    p256dh: z.string().min(1).max(MAX_KEY_LENGTH),
    auth: z.string().min(1).max(MAX_KEY_LENGTH),
  }),
  /** Optional, client-supplied browser/OS string — purely for the caller's own "manage notification devices" list; this server never interprets it. */
  userAgent: z.string().trim().min(1).max(MAX_USER_AGENT_LENGTH).optional(),
});

export const unsubscribeSchema = z.object({
  endpoint: z.string().url("endpoint must be a valid URL").max(MAX_ENDPOINT_LENGTH),
});

export type SubscribeInput = z.infer<typeof subscribeSchema>;
export type UnsubscribeInput = z.infer<typeof unsubscribeSchema>;
