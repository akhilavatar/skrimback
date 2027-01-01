// -----------------------------------------------------------------------------
// src/services/pushSubscriptionsService.ts
//
// Real data logic behind src/pushSubscriptionsRegistry.ts's REST routes
// (migration 1736100000000_push-subscriptions.cjs: push_subscriptions).
// See that migration's doc comment for the schema design rationale.
//
// `deliverWebPush` is the ONE function notificationsService.ts's
// `createNotification` calls to reach a recipient with no currently-open
// WebSocket connection — see that file's own doc comment for exactly where
// this plugs in (an ADDITION alongside the row-write and the existing
// live-WS-push, never a replacement for either).
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { sendWebPush, type WebPushSubscriptionTarget } from "./webPushClient.js";
import { logAudit, logError } from "../logger.js";
import type { Notification } from "./notificationsService.js";
import { getOwnProfile } from "./userProfileService.js";
import { webPushDeliveryTotal } from "../metrics/definitions.js";

export interface PushSubscription {
  id: string;
  endpoint: string;
  userAgent: string | null;
  createdAt: string;
  lastUsedAt: string;
}

interface PushSubscriptionDbRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh_key: string;
  auth_key: string;
  user_agent: string | null;
  created_at: string;
  last_used_at: string;
}

function mapSubscription(row: PushSubscriptionDbRow): PushSubscription {
  return {
    id: row.id,
    endpoint: row.endpoint,
    userAgent: row.user_agent,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
  };
}

// -----------------------------------------------------------------------------
// POST /push/subscribe
// -----------------------------------------------------------------------------

export interface SubscribeInput {
  endpoint: string;
  p256dhKey: string;
  authKey: string;
  userAgent?: string;
}

/**
 * Upserts on `endpoint` (globally unique — see the migration's doc
 * comment): the SAME browser subscription re-subscribing (e.g. after a
 * service-worker update, or simply calling this again) updates the
 * existing row in place — including `user_id`, so a subscription created
 * under one account and later re-subscribed while signed into a different
 * account on the same browser correctly transfers to the new owner rather
 * than silently continuing to notify the old one.
 */
export async function upsertSubscription(userId: string, input: SubscribeInput): Promise<PushSubscription> {
  const result = await pool.query<PushSubscriptionDbRow>(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh_key, auth_key, user_agent, last_used_at)
     VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (endpoint) DO UPDATE SET
       user_id = $1, p256dh_key = $3, auth_key = $4, user_agent = $5, last_used_at = now()
     RETURNING *`,
    [userId, input.endpoint, input.p256dhKey, input.authKey, input.userAgent ?? null],
  );
  return mapSubscription(result.rows[0]);
}

// -----------------------------------------------------------------------------
// DELETE /push/subscribe
// -----------------------------------------------------------------------------

export type RemoveSubscriptionOutcome = { outcome: "removed" } | { outcome: "not_found" };

/**
 * Ownership-scoped — a caller can only remove their OWN subscription
 * (`WHERE user_id = $1 AND endpoint = $2`), same posture as every other
 * owner-only delete in this repo (calendar events, notifications). A
 * mismatched or already-removed endpoint is reported the same "not_found"
 * way, not distinguished.
 */
export async function removeSubscription(userId: string, endpoint: string): Promise<RemoveSubscriptionOutcome> {
  const result = await pool.query(`DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2`, [userId, endpoint]);
  return (result.rowCount ?? 0) > 0 ? { outcome: "removed" } : { outcome: "not_found" };
}

// -----------------------------------------------------------------------------
// GET /push/subscriptions
// -----------------------------------------------------------------------------

/** The caller's own registered devices — a real "manage notification devices" settings list. Newest-first. */
export async function listSubscriptions(userId: string): Promise<PushSubscription[]> {
  const result = await pool.query<PushSubscriptionDbRow>(
    `SELECT * FROM push_subscriptions WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId],
  );
  return result.rows.map(mapSubscription);
}

// -----------------------------------------------------------------------------
// Real Web Push delivery — called from notificationsService.ts's
// createNotification, ONLY when the recipient has no currently-open
// WebSocket connection (see that file's doc comment for the presence
// check that decides this).
// -----------------------------------------------------------------------------

/**
 * Maps a notification `type` to a short, honest {title, body} pair for a
 * real OS-level push banner. Deliberately generic, never including private
 * message content — same E2E boundary Phase 6's `new_message` notification
 * metadata already established (this server never reads/forwards
 * `text`/`envelope`/`payload`, only who-and-what-kind-of-event). `actorName`
 * is resolved once by the caller (see deliverWebPush below) via
 * `getOwnProfile` — this repo's existing "no display name resolution"
 * convention applies to STORED notification rows/metadata (which stay
 * userId-only, so a client can resolve identity itself), not to a
 * human-readable OS push banner, which has no client-side rendering step
 * to do that resolution in — a bare userId in a push banner would be
 * useless to the person reading it.
 *
 * A `type` with no entry below (or any future type this map hasn't been
 * updated for) gets the generic fallback rather than a thrown error or a
 * skipped push — every real notification should still produce SOME
 * banner, even a generic one, rather than none at all.
 */
export function buildPushContent(notification: Notification, actorName: string | null): { title: string; body: string } {
  const who = actorName ?? "Someone";
  const metadata = notification.metadata ?? {};
  const worldName = typeof metadata.worldName === "string" ? metadata.worldName : "a world you're in";

  switch (notification.type) {
    case "reaction":
      return { title: "New reaction", body: `${who} reacted to your post.` };
    case "comment":
      if ((metadata as any).isSparkReply) return { title: "Spark reply", body: `${who} replied to your Spark.` };
      return { title: "New comment", body: `${who} commented on your post.` };
    case "new_follower":
      return { title: "New follower", body: `${who} started following you.` };
    case "new_device_sign_in":
      // SET-B18: no device details in the push itself.
      return { title: "New sign-in", body: "Your account was just signed in on a new device. If this wasn't you, open Settings > Devices." };
    case "new_message":
      // Deliberately no message content — see this function's doc comment.
      return { title: "New message", body: `${who} sent you a message.` };
    case "missed_call":
      return { title: "Missed call", body: `You missed a ${(metadata as any).callType === "video" ? "video call" : "call"} from ${who}.` };
    case "world_event":
      return { title: "New world event", body: `${worldName} posted a new event.` };
    case "world_announcement":
      return { title: "New announcement", body: `${worldName} posted an announcement.` };
    case "repost":
    case "quote_repost":
      return { title: "New repost", body: `${who} reposted your content.` };
    case "spark_reshare":
    case "vibe_reshare":
      return { title: "New reshare", body: `${who} reshared your content.` };
    case "orbit_icebreaker":
      return { title: "Orbit", body: `${typeof (metadata as any).nickname === "string" ? (metadata as any).nickname : "Someone nearby"} sent you an icebreaker.` };
    case "orbit_icebreaker_accepted":
      return { title: "Orbit", body: `${typeof (metadata as any).nickname === "string" ? (metadata as any).nickname : "Someone"} accepted your icebreaker — say hi!` };
    case "spark_collab_invite":
      return { title: "Collab invite", body: `${who} invited you to a Spark collab.` };
    case "spark_collab_accepted":
      return { title: "Collab accepted", body: `${who} accepted your collab invite.` };
    case "world_join_request":
      return { title: "Join request", body: `${who} asked to join ${worldName}.` };
    case "world_post_comment":
      return { title: "New comment", body: `${who} commented on your post in ${worldName}.` };
    case "world_join_approved":
      return { title: "Request approved", body: `Your request to join ${worldName} was approved.` };
    case "world_join_denied":
      return { title: "Request declined", body: `Your request to join ${worldName} wasn't accepted this time.` };
    case "betaal_waiting":
      // Vikram aur Betaal round 10: the nightly reminder the player turned on.
      return { title: "Vikram aur Betaal", body: "Betaal is waiting with tonight's riddle." };
    case "jyotish_daily": {
      // Jyotish Mitra round 9: no birth details, only the day's word and score.
      const label = metadata.label === "good" ? "A good day" : metadata.label === "mixed" ? "A mixed day" : "Go gently today";
      const score = typeof metadata.score === "number" ? ` (${metadata.score}/100)` : "";
      return { title: "Your day", body: `${label}${score}. Open Jyotish Mitra for your Panchang.` };
    }
    case "rail_late": {
      // Skrim Rail round 9: from riders on board, never from the timetable alone.
      const n = typeof metadata.trainNumber === "string" ? metadata.trainNumber : "Your train";
      const d = typeof metadata.delayMin === "number" ? metadata.delayMin : null;
      return { title: "Skrim Rail", body: d !== null ? `Train ${n} is running about ${d} min late.` : `Train ${n} is running late.` };
    }
    case "rail_near": {
      const n = typeof metadata.trainNumber === "string" ? metadata.trainNumber : "Your train";
      const st = typeof metadata.stationName === "string" ? metadata.stationName : "your station";
      const away = typeof metadata.stopsAway === "number" ? metadata.stopsAway : null;
      const est = metadata.label === "timetable_estimate" ? " (by the timetable)" : "";
      return { title: "Skrim Rail", body: away === 0 ? `Train ${n} is at ${st}${est}.` : `Train ${n} is ${away ?? "a few"} stop${away === 1 ? "" : "s"} from ${st}${est}.` };
    }
    case "calendar_reminder": {
      const personName = typeof metadata.personName === "string" ? metadata.personName : "An event";
      return { title: "Reminder", body: `${personName} is coming up soon.` };
    }
    default:
      return { title: "New notification", body: "You have a new notification." };
  }
}

/**
 * Fetches the recipient's registered subscriptions and sends a real Web
 * Push message to each, in parallel. A silent no-op if Web Push isn't
 * configured in this environment (config.webPush unset — see
 * WebPushConfig's doc comment, src/config.ts) or the recipient has no
 * registered subscriptions at all — neither is an error condition, same
 * "harmless if the target isn't reachable this way" posture as
 * src/redis/userNotify.ts's pushToUser.
 *
 * Self-cleanup: a subscription the push service reports as gone (HTTP
 * 404/410 — see webPushClient.ts's WebPushSendOutcome) is deleted
 * immediately, so a dead subscription (uninstalled browser, revoked
 * permission, expired token) stops accumulating failed-send attempts
 * forever instead of self-cleaning the moment it's actually found dead.
 * Any OTHER failure (network blip, etc.) is logged but the subscription is
 * left in place — a transient failure shouldn't delete a still-good
 * subscription.
 *
 * Never throws — caught and logged per-subscription; a failure to deliver
 * must never surface back to createNotification, whose row is already
 * durably committed by the time this runs (same contract as the existing
 * live-WS-push step it sits alongside).
 */
export async function deliverWebPush(notification: Notification): Promise<void> {
  const result = await pool.query<PushSubscriptionDbRow>(`SELECT * FROM push_subscriptions WHERE user_id = $1`, [
    notification.recipientUserId,
  ]);
  if (result.rows.length === 0) return;

  let actorName: string | null = null;
  if (notification.actorUserId) {
    try {
      const actorProfile = await getOwnProfile(notification.actorUserId);
      actorName = actorProfile.hasProfile ? actorProfile.displayName : null;
    } catch (err) {
      // Non-fatal — buildPushContent's "Someone" fallback covers this.
      logError("Failed to resolve actor display name for a Web Push notification", {
        actorUserId: notification.actorUserId,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const { title, body } = buildPushContent(notification, actorName);
  const payload = {
    title,
    body,
    data: {
      type: notification.type,
      notificationId: notification.id,
      contentType: notification.contentType,
      contentId: notification.contentId,
    },
  };

  await Promise.all(
    result.rows.map(async (row) => {
      const target: WebPushSubscriptionTarget = { endpoint: row.endpoint, p256dhKey: row.p256dh_key, authKey: row.auth_key };
      const sendResult = await sendWebPush(target, payload);

      if (sendResult.outcome === "success") {
        webPushDeliveryTotal.inc({ outcome: "success" });
        await pool.query(`UPDATE push_subscriptions SET last_used_at = now() WHERE id = $1`, [row.id]).catch((err: unknown) => {
          logError("Failed to bump push_subscriptions.last_used_at after a successful send", {
            subscriptionId: row.id,
            message: err instanceof Error ? err.message : String(err),
          });
        });
        return;
      }

      if (sendResult.outcome === "expired") {
        webPushDeliveryTotal.inc({ outcome: "expired" });
        await pool.query(`DELETE FROM push_subscriptions WHERE id = $1`, [row.id]).catch((err: unknown) => {
          logError("Failed to self-clean an expired push_subscriptions row", {
            subscriptionId: row.id,
            message: err instanceof Error ? err.message : String(err),
          });
        });
        logAudit(
          "push_subscription_self_cleaned",
          { recipientUserId: notification.recipientUserId, subscriptionId: row.id },
          true,
        );
        return;
      }

      webPushDeliveryTotal.inc({ outcome: "error" });
      logError("Web Push delivery failed (subscription left in place)", {
        subscriptionId: row.id,
        recipientUserId: notification.recipientUserId,
        message: sendResult.message,
      });
    }),
  );
}

/**
 * Connect & Veil round 3: a quiet push that says only "Skrim". Used for Veil
 * when the person's app is closed and they turned on "Alerts when the app is
 * closed". It carries no name, no text, no Veil word and no ids, so a lock
 * screen shows nothing about Veil. Same send / self-clean rules as
 * deliverWebPush; never throws.
 */
export async function deliverQuietPush(recipientUserId: string): Promise<void> {
  const result = await pool.query<PushSubscriptionDbRow>(`SELECT * FROM push_subscriptions WHERE user_id = $1`, [recipientUserId]);
  if (result.rows.length === 0) return;
  const payload = { title: "Skrim", body: "You have a new notification.", tag: "skrim-quiet", data: { type: "quiet" } };
  await Promise.all(
    result.rows.map(async (row) => {
      const target: WebPushSubscriptionTarget = { endpoint: row.endpoint, p256dhKey: row.p256dh_key, authKey: row.auth_key };
      const sendResult = await sendWebPush(target, payload);
      if (sendResult.outcome === "success") {
        webPushDeliveryTotal.inc({ outcome: "success" });
        await pool.query(`UPDATE push_subscriptions SET last_used_at = now() WHERE id = $1`, [row.id]).catch(() => {});
        return;
      }
      if (sendResult.outcome === "expired") {
        webPushDeliveryTotal.inc({ outcome: "expired" });
        await pool.query(`DELETE FROM push_subscriptions WHERE id = $1`, [row.id]).catch(() => {});
        return;
      }
      webPushDeliveryTotal.inc({ outcome: "error" });
      logError("Quiet Web Push delivery failed (subscription left in place)", { subscriptionId: row.id, message: sendResult.message });
    }),
  ).catch((err: unknown) => {
    logError("Quiet Web Push failed", { message: err instanceof Error ? err.message : String(err) });
  });
}
