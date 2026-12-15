// -----------------------------------------------------------------------------
// Offline delivery (Part 3) — the encrypted inbox.
//
// Every encrypted chat copy addressed to a device (1:1 and group) is saved
// here as well as relayed live. The device confirms ("acks") each copy once
// it has processed it, which deletes the row; a device that was offline
// fetches what it missed when it opens that chat. Rows the device never
// collects expire after config.inbox.ttlDays.
//
// The stored `frame` is exactly the opaque payload the server would relay
// live — ciphertext plus routing fields. Nothing here can read a message.
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";
import { config } from "../config.js";
import { logError, logInfo } from "../logger.js";

export interface InboxItem {
  deviceId: string;
  frame: Record<string, unknown>;
  /** Group copies name their user too; the device must belong to that user. */
  expectUserId?: string;
  /** Not a new message (reaction, edit, read receipt, vote…): not counted as unread. */
  silent?: boolean;
}

/**
 * Saves copies for the given devices. Only active devices whose owner
 * passes `isAllowedRecipient` are stored. Returns deviceId -> inbox id.
 * Never throws (offline storage must not break live delivery).
 */
export async function storeInboxFrames(
  roomId: string,
  senderUserId: string,
  items: InboxItem[],
  isAllowedRecipient: (userId: string) => boolean | Promise<boolean>,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!config.inbox.enabled || items.length === 0) return out;
  try {
    const devices = await pool.query<{ device_id: string; user_id: string }>(
      `SELECT device_id, user_id FROM devices WHERE device_id = ANY($1) AND status = 'active'`,
      [Array.from(new Set(items.map((i) => i.deviceId)))],
    );
    const owner = new Map(devices.rows.map((r) => [r.device_id, r.user_id]));
    const allowedCache = new Map<string, boolean>();
    const rows: { deviceId: string; userId: string; frame: string; silent: boolean }[] = [];
    for (const item of items) {
      const userId = owner.get(item.deviceId);
      if (!userId) continue;
      if (item.expectUserId && item.expectUserId !== userId) continue;
      if (!allowedCache.has(userId)) allowedCache.set(userId, await isAllowedRecipient(userId));
      if (!allowedCache.get(userId)) continue;
      rows.push({ deviceId: item.deviceId, userId, frame: JSON.stringify(item.frame), silent: !!item.silent });
    }
    if (!rows.length) return out;
    const r = await pool.query<{ id: string; recipient_device_id: string }>(
      `INSERT INTO message_inbox (recipient_user_id, recipient_device_id, room_id, sender_user_id, frame, silent, expires_at)
       SELECT x.user_id, x.device_id, $1, $2, x.frame::json, x.silent, now() + make_interval(days => $3)
         FROM unnest($4::text[], $5::text[], $6::text[], $7::boolean[]) AS x(user_id, device_id, frame, silent)
       RETURNING id, recipient_device_id`,
      [roomId, senderUserId, config.inbox.ttlDays, rows.map((x) => x.userId), rows.map((x) => x.deviceId), rows.map((x) => x.frame), rows.map((x) => x.silent)],
    );
    for (const row of r.rows) out.set(row.recipient_device_id, String(row.id));
  } catch (err) {
    logError("Failed to store inbox copies", { roomId, message: err instanceof Error ? err.message : String(err) });
  }
  return out;
}

export interface InboxEntry {
  inboxId: string;
  frame: Record<string, unknown>;
}

/** Waiting copies for one of the caller's devices in one room, oldest first. */
export async function listInbox(userId: string, deviceId: string, roomId: string, afterId: string | undefined, limit: number): Promise<{ entries: InboxEntry[]; more: boolean }> {
  const after = afterId && /^[0-9]{1,19}$/.test(afterId) ? afterId : "0";
  const r = await pool.query<{ id: string; frame: Record<string, unknown> }>(
    `SELECT id, frame FROM message_inbox
      WHERE recipient_user_id = $1 AND recipient_device_id = $2 AND room_id = $3 AND id > $4::bigint AND expires_at > now()
        AND EXISTS (SELECT 1 FROM devices d WHERE d.device_id = $2 AND d.user_id = $1 AND d.status <> 'revoked')
      ORDER BY id LIMIT $5`,
    [userId, deviceId, roomId, after, limit + 1],
  );
  const more = r.rows.length > limit;
  return { entries: r.rows.slice(0, limit).map((row) => ({ inboxId: String(row.id), frame: row.frame })), more };
}

/** How many NEW MESSAGES are waiting per room for one of the caller's devices (for unread badges) — silent copies, and copies of your own messages synced to your other devices, don't count. */
export async function inboxSummary(userId: string, deviceId: string): Promise<Record<string, number>> {
  const r = await pool.query<{ room_id: string; n: string }>(
    `SELECT room_id, count(*)::text AS n FROM message_inbox
      WHERE recipient_user_id = $1 AND recipient_device_id = $2 AND expires_at > now() AND NOT silent
        AND sender_user_id <> recipient_user_id
        AND EXISTS (SELECT 1 FROM devices d WHERE d.device_id = $2 AND d.user_id = $1 AND d.status <> 'revoked')
      GROUP BY room_id`,
    [userId, deviceId],
  );
  return Object.fromEntries(r.rows.map((row) => [row.room_id, Number(row.n)]));
}

/** Deletes copies the caller's device has processed. Only the caller's own rows. */
/** Deletes copies meant for THIS device only — another of your devices can't clear them (SYS-B04). */
export async function ackInbox(userId: string, deviceId: string, ids: string[]): Promise<number> {
  const clean = ids.filter((id) => /^[0-9]{1,19}$/.test(id));
  if (!clean.length) return 0;
  const r = await pool.query(
    `DELETE FROM message_inbox WHERE id = ANY($1::bigint[]) AND recipient_user_id = $2 AND recipient_device_id = $3`,
    [clean, userId, deviceId],
  );
  return r.rowCount ?? 0;
}

/** Hourly clean-up: expired copies, and anything beyond the per-device cap (oldest first). */
export async function sweepInbox(): Promise<void> {
  try {
    const expired = await pool.query(`DELETE FROM message_inbox WHERE expires_at <= now()`);
    const capped = await pool.query(
      `DELETE FROM message_inbox m USING (
         SELECT id FROM (
           SELECT id, row_number() OVER (PARTITION BY recipient_device_id ORDER BY id DESC) AS rn FROM message_inbox
         ) ranked WHERE rn > $1) old
       WHERE m.id = old.id`,
      [config.inbox.maxPerDevice],
    );
    if ((expired.rowCount ?? 0) + (capped.rowCount ?? 0) > 0) {
      logInfo("Inbox sweep", { expired: expired.rowCount, overCap: capped.rowCount });
    }
  } catch (err) {
    logError("Inbox sweep failed", { message: err instanceof Error ? err.message : String(err) });
  }
}
