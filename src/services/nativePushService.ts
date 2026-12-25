// -----------------------------------------------------------------------------
// src/services/nativePushService.ts — Skrim Rail round 16: pushes to the
// SkrimChat phone apps through Firebase Cloud Messaging (HTTP v1).
//
// Every notification that would go out as a web push (the recipient is
// offline) also goes to their phone-app tokens, with the same title and text
// (buildPushContent). Signs in to Google with the service account's key
// (a signed JWT exchanged for an access token, kept for 50 minutes); no extra
// library. Off when FCM_* aren't set. Never throws.
// -----------------------------------------------------------------------------
import jwt from "jsonwebtoken";
import { pool } from "../db/pool.js";
import { config, type NativePushConfig } from "../config.js";
import { logAudit, logError } from "../logger.js";
import { buildPushContent } from "./pushSubscriptionsService.js";
import { getOwnProfile } from "./userProfileService.js";
import type { Notification } from "./notificationsService.js";

export type NativePlatform = "android" | "ios";
const MAX_TOKENS_PER_USER = 10;

export async function registerNativeToken(userId: string, token: string, platform: NativePlatform): Promise<void> {
  await pool.query(
    `INSERT INTO native_push_tokens (user_id, token, platform) VALUES ($1,$2,$3)
     ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, created_at = now()`,
    [userId, token, platform],
  );
  // keep the newest few per account
  await pool.query(
    `DELETE FROM native_push_tokens WHERE user_id = $1 AND id NOT IN (
       SELECT id FROM native_push_tokens WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2)`,
    [userId, MAX_TOKENS_PER_USER],
  );
}

export async function removeNativeToken(userId: string, token: string): Promise<boolean> {
  const r = await pool.query(`DELETE FROM native_push_tokens WHERE user_id = $1 AND token = $2`, [userId, token]);
  return (r.rowCount ?? 0) > 0;
}

export async function countNativeTokens(userId: string): Promise<number> {
  const r = await pool.query(`SELECT count(*)::int AS n FROM native_push_tokens WHERE user_id = $1`, [userId]);
  return r.rows[0].n;
}

/** The signed request Google trades for an access token (RS256, one hour). */
export function googleAssertion(cfg: NativePushConfig, nowSec = Math.floor(Date.now() / 1000)): string {
  return jwt.sign(
    { iss: cfg.clientEmail, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: nowSec, exp: nowSec + 3600 },
    cfg.privateKey,
    { algorithm: "RS256" },
  );
}

let cached: { token: string; until: number } | null = null;
async function accessToken(cfg: NativePushConfig): Promise<string> {
  if (cached && cached.until > Date.now()) return cached.token;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: googleAssertion(cfg) }),
  });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (!res.ok || !data.access_token) throw new Error(`Google sign-in for FCM failed (${res.status} ${data.error ?? ""})`);
  cached = { token: data.access_token, until: Date.now() + Math.min(50 * 60, (data.expires_in ?? 3600) - 60) * 1000 };
  return cached.token;
}

/** The FCM message body. Data values must be strings. */
export function fcmMessage(token: string, title: string, body: string, data: Record<string, unknown>): object {
  const strData: Record<string, string> = {};
  for (const [k, v] of Object.entries(data)) if (v !== null && v !== undefined) strData[k] = String(v);
  return {
    message: {
      token,
      notification: { title, body },
      data: strData,
      android: { priority: "HIGH", notification: { channel_id: "skrim_default" } },
      apns: { payload: { aps: { sound: "default" } } },
    },
  };
}

export async function deliverNativePush(notification: Notification): Promise<void> {
  const cfg = config.nativePush;
  if (!cfg) return;
  try {
    const rows = await pool.query(`SELECT id, token FROM native_push_tokens WHERE user_id = $1`, [notification.recipientUserId]);
    if (rows.rowCount === 0) return;
    let actorName: string | null = null;
    if (notification.actorUserId) {
      const p = await getOwnProfile(notification.actorUserId).catch(() => null);
      actorName = p && p.hasProfile ? p.displayName : null;
    }
    const { title, body } = buildPushContent(notification, actorName);
    const data = { type: notification.type, notificationId: notification.id, contentType: notification.contentType, contentId: notification.contentId, ...railData(notification) };
    const auth = await accessToken(cfg);
    await Promise.all(
      rows.rows.map(async (row: { id: string; token: string }) => {
        const res = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/messages:send`, {
          method: "POST",
          headers: { Authorization: `Bearer ${auth}`, "Content-Type": "application/json" },
          body: JSON.stringify(fcmMessage(row.token, title, body, data)),
        }).catch(() => null);
        if (res?.ok) {
          await pool.query(`UPDATE native_push_tokens SET last_used_at = now() WHERE id = $1`, [row.id]).catch(() => undefined);
          return;
        }
        // 404 UNREGISTERED / 400 INVALID_ARGUMENT for a bad token: drop it
        if (res && (res.status === 404 || res.status === 400)) {
          await pool.query(`DELETE FROM native_push_tokens WHERE id = $1`, [row.id]).catch(() => undefined);
          logAudit("native_push_token_self_cleaned", { recipientUserId: notification.recipientUserId, status: res.status }, true);
          return;
        }
        logError("Phone-app push failed (token left in place)", { recipientUserId: notification.recipientUserId, status: res?.status ?? 0 });
      }),
    );
  } catch (err) {
    logError("Phone-app push failed", { message: err instanceof Error ? err.message : String(err) });
  }
}

/** Skrim Rail alerts carry the train so the app can open it. */
function railData(n: Notification): Record<string, unknown> {
  const m = n.metadata ?? {};
  return typeof m.trainNumber === "string" ? { railTrain: m.trainNumber } : {};
}
