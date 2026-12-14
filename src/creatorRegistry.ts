/**
 * Real creator numbers (the creator screens used to show sample data).
 *
 *   GET /creator/stats?username=x   (no username = you)
 *       → {isMe, pulseScore, blazeRun, profileViews, vibeRating, followers, posts, reactionsReceived}
 *   GET /creator/earnings/monthly   (you)
 *       → real income by source. Today the only real income source is paid
 *         World memberships (Razorpay or coins); the other sources have no
 *         payment system yet, so they report 0 with available: false.
 *         Amounts are in rupees (gross, matching the per-World earnings report).
 */
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { pool } from "./db/pool.js";
import { areBlockedEitherDirection } from "./services/privacyService.js";
import { config } from "./config.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logAudit, logWarn } from "./logger.js";

const router = Router();
// Same read budget as the Creator Dashboard routes (creatorAnalyticsRegistry.ts).
const readLimiter = new TokenBucketRateLimiter("http-creator-read");
const READ_RATE_LIMIT = config.creatorAnalyticsRateLimits.read;

async function underReadLimit(res: Response, userId: string, route: string): Promise<boolean> {
  if (await readLimiter.consume(userId, READ_RATE_LIMIT)) return true;
  logWarn("Creator read rate limited", { userId, route });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
  return false;
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

router.get("/creator/stats", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const me = req.authUser!.userId;
  const username = typeof req.query.username === "string" ? req.query.username.replace(/^@/, "").trim().toLowerCase() : "";
  (async () => {
    if (!(await underReadLimit(res, me, "stats"))) return;
    let userId = me;
    if (username) {
      const u = await pool.query<{ user_id: string }>(`SELECT user_id FROM users WHERE lower(username) = $1`, [username]);
      if (!u.rows[0]) { res.status(404).json({ success: false, error: "User not found." }); return; }
      userId = u.rows[0].user_id;
      if (userId !== me && (await areBlockedEitherDirection(me, userId))) { res.status(404).json({ success: false, error: "User not found." }); return; }
    }
    const [s, followers, posts, reactions] = await Promise.all([
      pool.query(`SELECT pulse_score, blaze_run_days, profile_views, vibe_rating_sum, vibe_rating_count FROM user_stats WHERE user_id = $1`, [userId]),
      pool.query<{ n: string }>(`SELECT count(*) AS n FROM follows WHERE followee_id = $1`, [userId]),
      pool.query<{ n: string }>(`SELECT count(*) AS n FROM pulse_posts WHERE author_user_id = $1`, [userId]),
      pool.query<{ n: string }>(
        `SELECT count(*) AS n FROM content_reactions cr JOIN pulse_posts p ON cr.content_type = 'pulse_post' AND cr.content_id = p.id::text
          WHERE p.author_user_id = $1 AND cr.user_id <> $1`, [userId]),
    ]);
    if (userId !== me) logAudit("creator_stats_viewed", { actorUserId: me, targetUserId: userId }, false);
    const row = s.rows[0] || {};
    const ratingCount = Number(row.vibe_rating_count || 0);
    res.status(200).json({
      success: true,
      isMe: userId === me,
      pulseScore: Number(row.pulse_score || 0),
      blazeRun: Number(row.blaze_run_days || 0),
      profileViews: Number(row.profile_views || 0),
      vibeRating: ratingCount ? Math.round((Number(row.vibe_rating_sum) / ratingCount) * 10) / 10 : 0,
      followers: Number(followers.rows[0].n),
      posts: Number(posts.rows[0].n),
      reactionsReceived: Number(reactions.rows[0].n),
    });
  })().catch(next);
});

// Moved to /creator/earnings/monthly: it was registered first and hid the
// Creator Dashboard's real GET /creator/earnings (creatorAnalyticsRegistry.ts),
// whose different shape the Earnings tab reads — the tab crashed.
router.get("/creator/earnings/monthly", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const me = req.authUser!.userId;
  (async () => {
    if (!(await underReadLimit(res, me, "earnings_monthly"))) return;
    // Paid World memberships for Worlds you own, by month (last 6 months).
    const monthly = await pool.query<{ m: Date; paise: string; buyers: string }>(
      `SELECT date_trunc('month', po.verified_at) AS m, COALESCE(SUM(po.amount), 0) AS paise, count(DISTINCT po.user_id) AS buyers
         FROM payment_orders po JOIN worlds w ON w.world_id = po.reference_id
        WHERE w.owner_user_id = $1 AND po.purchase_type = 'world_subscription' AND po.status = 'paid'
          AND po.verified_at >= date_trunc('month', now()) - interval '5 months'
        GROUP BY 1`,
      [me],
    );
    const members = await pool.query<{ n: string }>(
      `SELECT count(DISTINCT po.user_id) AS n FROM payment_orders po JOIN worlds w ON w.world_id = po.reference_id
        WHERE w.owner_user_id = $1 AND po.purchase_type = 'world_subscription' AND po.status = 'paid'`,
      [me],
    );
    const now = new Date();
    const trend6mo = Array.from({ length: 6 }, (_, i) => {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (5 - i), 1));
      const hit = monthly.rows.find((r) => new Date(r.m).getUTCFullYear() === d.getUTCFullYear() && new Date(r.m).getUTCMonth() === d.getUTCMonth());
      return { month: MONTHS[d.getUTCMonth()], amount: hit ? Math.round(Number(hit.paise) / 100) : 0 };
    });
    const thisMonth = trend6mo[5].amount;
    const lastMonth = trend6mo[4].amount;
    const paidMembers = Number(members.rows[0].n);
    res.status(200).json({
      success: true,
      totalThisMonth: thisMonth,
      trendPercent: lastMonth > 0 ? Math.round(((thisMonth - lastMonth) / lastMonth) * 100) : null,
      breakdown: [
        { source: "Paid Worlds", emoji: "💎", color: "#D4AF37", amount: thisMonth, detail: `${paidMembers} paid ${paidMembers === 1 ? "member" : "members"}`, available: true },
        { source: "Live Gifts", emoji: "🎁", color: "#FF2D87", amount: 0, detail: "Not set up yet", available: false },
        { source: "Creator Tips", emoji: "⭐", color: "#B026FF", amount: 0, detail: "Not set up yet", available: false },
        { source: "Premium Content", emoji: "🔒", color: "#00E676", amount: 0, detail: "Not set up yet", available: false },
        { source: "Ad Revenue", emoji: "📢", color: "#00A0FF", amount: 0, detail: "Not set up yet", available: false },
      ],
      trend6mo,
      // No payout system yet — the app shows this honestly instead of a fake schedule.
      payout: null,
      payoutHistory: [],
    });
  })().catch(next);
});

export { router as creatorRouter };
