// -----------------------------------------------------------------------------
// Kheti Duniya round 11: friends' farms. A "friend" here is someone you follow
// who follows you back, with no block either way. You can see a friend's farm
// (only what the picture needs: their plot, how much they have learned) when
// they leave "friends may visit" on, and leave them seed or help water, once a
// day of each kind. Account ids never leave the server: farms are found by
// username.
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";
import { getSave } from "./gameLevelsService.js";

export class KhetiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const FRIEND_SQL = `EXISTS (SELECT 1 FROM follows WHERE follower_id = $1 AND followee_id = u.user_id)
  AND EXISTS (SELECT 1 FROM follows WHERE follower_id = u.user_id AND followee_id = $1)
  AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = $1 AND b.blocked_id = u.user_id) OR (b.blocker_id = u.user_id AND b.blocked_id = $1))`;

export interface KhetiFriend { username: string; displayName: string | null; avatarUrl: string | null }

/** Your friends who have a farm open to visits. */
export async function listKhetiFriends(me: string, limit = 50): Promise<KhetiFriend[]> {
  const r = await pool.query<{ username: string; display_name: string | null; avatar_url: string | null; state: string }>(
    `SELECT u.username, u.display_name, u.avatar_url, s.state
       FROM users u JOIN game_level_saves s ON s.user_id = u.user_id AND s.game_type = 'kheti_world'
      WHERE u.user_id <> $1 AND u.username IS NOT NULL AND ${FRIEND_SQL}
      ORDER BY s.updated_at DESC LIMIT $2`,
    [me, Math.min(Math.max(limit, 1), 100)],
  );
  return r.rows.filter((row) => isOpen(parse(row.state))).map((row) => ({ username: row.username, displayName: row.display_name, avatarUrl: row.avatar_url }));
}

function parse(text: string): unknown { try { return JSON.parse(text); } catch { return null; } }
/** the world inside a save ({ s: world, at }) */
const worldOf = (state: unknown): Record<string, unknown> | null => {
  const s = (state as { s?: unknown } | null)?.s;
  return s && typeof s === "object" && !Array.isArray(s) ? s as Record<string, unknown> : null;
};
const isOpen = (state: unknown) => { const w = worldOf(state); return !!w && w.open !== false; };

async function friendByUsername(me: string, username: string): Promise<{ userId: string; displayName: string | null; avatarUrl: string | null }> {
  const r = await pool.query<{ user_id: string; display_name: string | null; avatar_url: string | null }>(
    `SELECT u.user_id, u.display_name, u.avatar_url FROM users u WHERE u.username = $2 AND u.user_id <> $1 AND ${FRIEND_SQL}`, [me, username]);
  // the same answer for "no such user" and "not your friend", so nobody can probe for accounts
  if (!r.rows[0]) throw new KhetiError(404, "No friend's farm here.");
  return { userId: r.rows[0].user_id, displayName: r.rows[0].display_name, avatarUrl: r.rows[0].avatar_url };
}

export interface FarmView {
  username: string; displayName: string | null; avatarUrl: string | null;
  home: number; learned: number; streak: number; visited: number;
  beds: { crop: string | null; growth: number; health: number; thirsty: boolean; mulch: boolean; tilled: boolean; water: number }[];
}

const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const CROP_RE = /^[a-z]{2,20}$/;

/** What a friend may see of a farm: the plot and a few counts, nothing else (no notes, no diary). */
export function projectFarm(username: string, displayName: string | null, avatarUrl: string | null, state: unknown): FarmView | null {
  const w = worldOf(state);
  if (!w || w.open === false) return null;
  const farm = (w.farm ?? {}) as { beds?: unknown };
  const beds = Array.from({ length: 24 }, (_, i) => {
    const b = (Array.isArray(farm.beds) ? farm.beds[i] : null) as Record<string, unknown> | null;
    const p = (b?.plant ?? null) as Record<string, unknown> | null;
    const crop = p && typeof p.crop === "string" && CROP_RE.test(p.crop) ? p.crop : null;
    return {
      crop, growth: crop ? clamp(num(p!.growth), 0, 1) : 0, health: crop ? clamp(num(p!.health, 1), 0, 1) : 0, thirsty: !!p?.thirsty,
      mulch: !!b?.mulch, tilled: !!b?.tilled, water: clamp(num(b?.water, 30), 0, 100),
    };
  });
  const learn = (w.learn ?? {}) as { passed?: unknown };
  const streak = (w.streak ?? {}) as { count?: unknown };
  return {
    username, displayName, avatarUrl,
    home: clamp(Math.round(num(w.home, 1)), 1, 10),
    learned: Array.isArray(learn.passed) ? Math.min(learn.passed.length, 999) : 0,
    streak: clamp(Math.round(num(streak.count)), 0, 9999),
    visited: Array.isArray(w.visited) ? Math.min(w.visited.length, 10) : 0,
    beds,
  };
}

export async function getFriendFarm(me: string, username: string): Promise<FarmView> {
  const f = await friendByUsername(me, username);
  const save = await getSave(f.userId, "kheti_world");
  const v = save ? projectFarm(username, f.displayName, f.avatarUrl, save.state) : null;
  if (!v) throw new KhetiError(404, "No friend's farm here.");
  return v;
}

/** Leave seed or help water a friend's farm (once a day of each kind, India day). */
export async function sendGift(me: string, username: string, kind: "seeds" | "water", crop: string | null): Promise<void> {
  const f = await friendByUsername(me, username);
  const save = await getSave(f.userId, "kheti_world");
  if (!save || !isOpen(save.state)) throw new KhetiError(404, "No friend's farm here.");
  if (kind === "seeds" && (!crop || !CROP_RE.test(crop))) throw new KhetiError(400, "Pick a seed to give.");
  const r = await pool.query(
    `INSERT INTO kheti_gifts (from_user, to_user, kind, crop, day) VALUES ($1, $2, $3, $4, (now() AT TIME ZONE 'Asia/Kolkata')::date)
     ON CONFLICT ON CONSTRAINT kheti_gifts_once_a_day DO NOTHING`,
    [me, f.userId, kind, kind === "seeds" ? crop : null]);
  if (!r.rowCount) throw new KhetiError(409, kind === "seeds" ? "You already gave seed to this farm today." : "You already helped water this farm today.");
}

export interface Gift { kind: "seeds" | "water"; crop: string | null; from: string | null }

/** Collect every gift waiting for you (each is handed out once). */
export async function claimGifts(me: string): Promise<Gift[]> {
  const r = await pool.query<{ kind: "seeds" | "water"; crop: string | null; from_name: string | null }>(
    `WITH g AS (
       UPDATE kheti_gifts SET claimed_at = now()
        WHERE id IN (SELECT id FROM kheti_gifts WHERE to_user = $1 AND claimed_at IS NULL ORDER BY id LIMIT 50)
        RETURNING kind, crop, from_user)
     SELECT g.kind, g.crop, COALESCE(u.display_name, u.username) AS from_name FROM g LEFT JOIN users u ON u.user_id = g.from_user`,
    [me]);
  return r.rows.map((x) => ({ kind: x.kind, crop: x.crop, from: x.from_name }));
}
