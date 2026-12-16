// -----------------------------------------------------------------------------
// src/services/conversationStreakService.ts
//
// Real data logic behind the streak/"bond" counter (Connect real-features
// pass). Root cause: main-app's streak counter was localStorage plus
// hardcoded seed data — never derived from any real activity. This makes it
// real: `recordConversationActivity` is called from server.ts's
// handleLiveChatMessage/handleLiveChatAttachment on every real chat send
// (fire-and-forget, mirroring maybeNotifyNewMessage's own posture), and
// GET /conversations/:id/streak (src/conversationsRegistry.ts) reads the
// result back.
//
// Deliberately 1:1-ONLY — a judgment call, not explicitly specified by this
// task's own instructions (which describe "both participants," a 1:1
// framing, but don't explicitly rule out groups). Main-app's own streak/
// bond UI (per this task's framing, "keeping the flame alive" with a
// specific person) is a 1:1 concept, same as Snapchat's own streak feature
// this repo's UI is modeled on — a "streak" for a 3+-member group chat has
// no obvious single meaning (mutual activity from ALL members, or just
// two of them?) and this task doesn't ask for that generalization.
// `recordConversationActivity` silently no-ops for a group conversation or
// a conversationId with no matching `conversations` row at all, rather
// than erroring — this is a fire-and-forget hook off the hot chat-relay
// path, so a caller error here must never surface to the sender.
//
// Migration 1735900000000_connect-real-features.cjs has the full schema
// design rationale (in particular why conversation_activity_log's PK column
// order is (conversation_id, activity_date, user_id), not the task's own
// literal (conversation_id, user_id, activity_date) — the hot query this
// table serves is "how many distinct users were active on this date").
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";

/** India date ('YYYY-MM-DD'): streaks and daily missions roll over at midnight India time, not 5:30 AM. */
function utcDateString(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

/**
 * Called on every real chat send in a 1:1 conversation (fire-and-forget —
 * see server.ts's call sites). Two steps:
 *   1. Mark `userId` active in `conversation_activity_log` for today
 *      (idempotent — ON CONFLICT DO NOTHING, repeated sends the same day
 *      are cheap no-ops).
 *   2. If BOTH of this 1:1 conversation's participants are now marked
 *      active today, atomically bump `conversation_streaks` — a single
 *      UPSERT (same "atomic, not read-then-write" discipline as
 *      userStatsService.ts's recordDailyActivity, which this mirrors
 *      almost exactly): a day missed by either party resets
 *      current_streak_days back to 1 (not 0 — a fresh day of mutual
 *      activity always starts a new 1-day streak, matching
 *      recordDailyActivity's own real behavior; this task's own literal
 *      "reset to 0" wording is corrected here to match that established,
 *      working precedent rather than followed literally, since resetting
 *      to 0 on the very day mutual activity just resumed would be wrong).
 *      The CASE's own `last_activity_date = today` branch makes this
 *      whole function idempotent for repeated calls the same day, so
 *      calling it on every message (not just the first of the day) is
 *      safe and cheap.
 */
export async function recordConversationActivity(conversationId: string, userId: string): Promise<void> {
  const conversationRow = await pool.query<{ is_group: boolean }>("SELECT is_group FROM conversations WHERE conversation_id = $1", [conversationId]);
  const conversation = conversationRow.rows[0];
  if (!conversation || conversation.is_group) return;

  const todayStr = utcDateString(new Date());

  await pool.query(
    `INSERT INTO conversation_activity_log (conversation_id, activity_date, user_id)
     VALUES ($1, $2::date, $3)
     ON CONFLICT (conversation_id, activity_date, user_id) DO NOTHING`,
    [conversationId, todayStr, userId],
  );

  const activeTodayResult = await pool.query<{ active_count: string }>(
    `SELECT COUNT(DISTINCT user_id)::text AS active_count FROM conversation_activity_log WHERE conversation_id = $1 AND activity_date = $2::date`,
    [conversationId, todayStr],
  );
  const activeToday = Number(activeTodayResult.rows[0]?.active_count ?? 0);
  if (activeToday < 2) return;

  await pool.query(
    `INSERT INTO conversation_streaks (conversation_id, current_streak_days, last_activity_date, best_streak_days, updated_at)
     VALUES ($1, 1, $2::date, 1, now())
     ON CONFLICT (conversation_id) DO UPDATE SET
       current_streak_days = CASE
         WHEN conversation_streaks.last_activity_date = $2::date THEN conversation_streaks.current_streak_days
         WHEN conversation_streaks.last_activity_date = ($2::date - 1) THEN conversation_streaks.current_streak_days + 1
         ELSE 1
       END,
       best_streak_days = GREATEST(
         conversation_streaks.best_streak_days,
         CASE
           WHEN conversation_streaks.last_activity_date = $2::date THEN conversation_streaks.current_streak_days
           WHEN conversation_streaks.last_activity_date = ($2::date - 1) THEN conversation_streaks.current_streak_days + 1
           ELSE 1
         END
       ),
       last_activity_date = $2::date,
       updated_at = now()`,
    [conversationId, todayStr],
  );
}

export interface ConversationStreakSummary {
  /** 0 once the streak is broken (last mutual day older than yesterday), even though the stored row still holds the old count until the next mutual day resets it. */
  currentStreakDays: number;
  bestStreakDays: number;
  /** Yesterday had mutual activity but today doesn't yet — matches the "AT RISK" concept already used for Blaze Run (userStatsService.ts's isAtRisk), same purely-computed-at-read-time posture. */
  isAtRisk: boolean;
  /** Last day both people were active ('YYYY-MM-DD', India date — same basis as recording), or null if never. */
  lastActivityDate: string | null;
  /** Both people have already been active today (India date). Computed here so the client never has to guess "today" from its own clock/timezone. */
  doneToday: boolean;
}

/** No row yet (never had a day of mutual activity) reads as an honest all-zero, not-at-risk summary — same "sensible default, never persisted" posture as userProfileService.ts's getOwnProfile. */
export async function getConversationStreak(conversationId: string): Promise<ConversationStreakSummary> {
  const result = await pool.query<{
    current_streak_days: number;
    best_streak_days: number;
    last_activity_date: string | null;
  }>(
    `SELECT current_streak_days, best_streak_days, TO_CHAR(last_activity_date, 'YYYY-MM-DD') AS last_activity_date
     FROM conversation_streaks WHERE conversation_id = $1`,
    [conversationId],
  );
  const row = result.rows[0];
  if (!row) return { currentStreakDays: 0, bestStreakDays: 0, isAtRisk: false, lastActivityDate: null, doneToday: false };

  const todayStr = utcDateString(new Date());
  const yesterdayStr = utcDateString(new Date(Date.now() - 86_400_000));
  const last = row.last_activity_date;
  const doneToday = last === todayStr;
  const isAtRisk = last === yesterdayStr;
  const alive = doneToday || isAtRisk;

  return {
    currentStreakDays: alive ? row.current_streak_days : 0,
    bestStreakDays: row.best_streak_days,
    isAtRisk,
    lastActivityDate: last,
    doneToday,
  };
}

/**
 * Low CON-B07: the chat list showed streaks from a local cache, so a row could
 * show no flame while the chat itself showed "🔥 1". This gives the list the
 * same server numbers for every 1:1 chat the caller is in, in one query.
 * Only live streaks (done today or at risk) are returned.
 */
export async function listMyConversationStreaks(userId: string): Promise<Record<string, { currentStreakDays: number; isAtRisk: boolean; doneToday: boolean }>> {
  const result = await pool.query<{ conversation_id: string; current_streak_days: number; last_activity_date: string | null }>(
    `SELECT s.conversation_id, s.current_streak_days, TO_CHAR(s.last_activity_date, 'YYYY-MM-DD') AS last_activity_date
     FROM conversation_streaks s
     JOIN conversation_members cm ON cm.conversation_id = s.conversation_id AND cm.user_id = $1
     WHERE s.current_streak_days > 0`,
    [userId],
  );
  const todayStr = utcDateString(new Date());
  const yesterdayStr = utcDateString(new Date(Date.now() - 86_400_000));
  const out: Record<string, { currentStreakDays: number; isAtRisk: boolean; doneToday: boolean }> = {};
  for (const r of result.rows) {
    const doneToday = r.last_activity_date === todayStr;
    const isAtRisk = r.last_activity_date === yesterdayStr;
    if (!doneToday && !isAtRisk) continue;
    out[r.conversation_id] = { currentStreakDays: r.current_streak_days, isAtRisk, doneToday };
  }
  return out;
}
