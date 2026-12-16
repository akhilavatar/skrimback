/**
 * Low round 2 (CON-B64): the client's "silent" flag on an attachment is
 * only for poll votes and poll closes (ids "pv_"/"pc_"). It is ignored on
 * view-once or timed items, and each user gets a small budget of silent
 * attachments per minute, so it can't be used to hide real messages from
 * notifications, unread counts and streaks.
 */
const SILENT_ATTACHMENT_BUDGET = 30;
const silentAttachmentUse = new Map<string, { windowStart: number; count: number }>();
export function allowSilentAttachment(userId: string, message: { silent?: boolean; id?: string; viewOnce?: unknown; expiresInSeconds?: unknown }, now = Date.now()): boolean {
  if (!message.silent) return false;
  if (message.viewOnce || message.expiresInSeconds) return false;
  if (typeof message.id !== "string" || !/^(pv|pc)_/.test(message.id)) return false;
  const entry = silentAttachmentUse.get(userId);
  if (!entry || now - entry.windowStart > 60_000) {
    silentAttachmentUse.set(userId, { windowStart: now, count: 1 });
    if (silentAttachmentUse.size > 10_000) silentAttachmentUse.clear();
    return true;
  }
  entry.count += 1;
  return entry.count <= SILENT_ATTACHMENT_BUDGET;
}
