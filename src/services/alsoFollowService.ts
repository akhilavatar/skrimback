import { pool } from "../db/pool.js";

export interface AlsoFollowRow {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  /** How many of the target's followers follow this account. */
  mutualCount: number;
}

/**
 * Low round 4 (IDN-B17): "People also follow" on a profile — accounts that
 * this person's followers also follow, most shared first. Only followers with
 * public accounts are counted, so a private account's following list never
 * leaks through this. Leaves out the target, the viewer, people the viewer
 * already follows, and anyone blocked either way with the viewer.
 */
export async function listPeopleAlsoFollow(targetUserId: string, viewerUserId: string, limit = 10): Promise<AlsoFollowRow[]> {
  const r = await pool.query<{ user_id: string; username: string; display_name: string | null; avatar_url: string | null; n: string }>(
    `SELECT u.user_id, u.username, u.display_name, u.avatar_url, COUNT(*) AS n
       FROM follows f1
       JOIN users fu ON fu.user_id = f1.follower_id AND fu.is_private = false
       JOIN follows f2 ON f2.follower_id = f1.follower_id
       JOIN users u ON u.user_id = f2.followee_id AND u.username IS NOT NULL
      WHERE f1.followee_id = $1
        AND f2.followee_id NOT IN ($1, $2)
        AND f1.follower_id <> $2
        AND NOT EXISTS (SELECT 1 FROM follows mine WHERE mine.follower_id = $2 AND mine.followee_id = f2.followee_id)
        AND NOT EXISTS (
          SELECT 1 FROM blocked_users b
           WHERE (b.blocker_id = $2 AND b.blocked_id = f2.followee_id)
              OR (b.blocker_id = f2.followee_id AND b.blocked_id = $2)
        )
      GROUP BY u.user_id, u.username, u.display_name, u.avatar_url
      ORDER BY COUNT(*) DESC, u.username ASC
      LIMIT $3`,
    [targetUserId, viewerUserId, Math.max(1, Math.min(limit, 20))],
  );
  return r.rows.map((x) => ({ userId: x.user_id, username: x.username, displayName: x.display_name, avatarUrl: x.avatar_url, mutualCount: Number(x.n) }));
}
