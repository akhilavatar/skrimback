// -----------------------------------------------------------------------------
// src/services/rail/shareService.ts — Skrim Rail round 10: "share my journey".
//
// A share link names a train run plus the sharer's boarding and destination
// stations. Whoever opens it sees the TRAIN's place (the same live view anyone
// can open), with the sharer's two stations marked. It never carries the
// sharer's own phone location, journey id or account id. The link stops
// working once the run is over or the sharer turns it off.
// -----------------------------------------------------------------------------
import { randomBytes } from "node:crypto";
import { pool } from "../../db/pool.js";
import { config } from "../../config.js";
import { runTimeMs } from "../../data/rail/time.js";

export interface RailShare {
  token: string;
  trainNumber: string;
  runDate: string;
  fromCode: string | null;
  toCode: string | null;
  views: number;
  createdAt: string;
  expiresAt: string;
}

/** What someone who opens the link sees about the share itself (no account, no counts). */
export interface PublicShare {
  token: string;
  trainNumber: string;
  runDate: string;
  fromCode: string | null;
  toCode: string | null;
  expiresAt: string;
}

const dateOnly = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
function mapShare(r: any): RailShare {
  return {
    token: r.token,
    trainNumber: r.train_number,
    runDate: dateOnly(r.run_date),
    fromCode: r.from_code ?? null,
    toCode: r.to_code ?? null,
    views: r.views,
    createdAt: new Date(r.created_at).toISOString(),
    expiresAt: new Date(r.expires_at).toISOString(),
  };
}

/** 24 random bytes, URL-safe: about 192 bits, not guessable. */
export const newShareToken = (): string => randomBytes(24).toString("base64url");

export type CreateShareResult = { ok: true; share: RailShare; reused: boolean } | { ok: false; reason: "too_many" };

/**
 * Make a share link for a run, or hand back the caller's open link for the
 * same run and stations so tapping Share twice doesn't make two links. It ends
 * 3 hours after the run's last arrival.
 */
export async function createShare(
  userId: string,
  input: { trainNumber: string; runDate: string; fromCode: string | null; toCode: string | null; lastArrivalMin: number },
): Promise<CreateShareResult> {
  const same = await pool.query(
    `SELECT * FROM rail_shares
      WHERE user_id = $1 AND train_number = $2 AND run_date = $3
        AND from_code IS NOT DISTINCT FROM $4 AND to_code IS NOT DISTINCT FROM $5
        AND revoked_at IS NULL AND expires_at > now()
      ORDER BY created_at DESC LIMIT 1`,
    [userId, input.trainNumber, input.runDate, input.fromCode, input.toCode],
  );
  if (same.rows[0]) return { ok: true, share: mapShare(same.rows[0]), reused: true };
  const count = await pool.query(`SELECT count(*)::int AS n FROM rail_shares WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()`, [userId]);
  if (count.rows[0].n >= config.rail.maxShares) return { ok: false, reason: "too_many" };
  const expires = new Date(runTimeMs(input.runDate, input.lastArrivalMin) + 3 * 3_600_000);
  const r = await pool.query(
    `INSERT INTO rail_shares (token, user_id, train_number, run_date, from_code, to_code, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [newShareToken(), userId, input.trainNumber, input.runDate, input.fromCode, input.toCode, expires],
  );
  return { ok: true, share: mapShare(r.rows[0]), reused: false };
}

export async function listShares(userId: string): Promise<RailShare[]> {
  const r = await pool.query(`SELECT * FROM rail_shares WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC`, [userId]);
  return r.rows.map(mapShare);
}

/** Turn a link off. Only the account that made it can. */
export async function revokeShare(userId: string, token: string): Promise<boolean> {
  const r = await pool.query(`UPDATE rail_shares SET revoked_at = now() WHERE token = $1 AND user_id = $2 AND revoked_at IS NULL`, [token, userId]);
  return (r.rowCount ?? 0) > 0;
}

/** Open a link: null when it doesn't exist, was turned off or has run out. Counts the view. */
export async function openShare(token: string): Promise<PublicShare | null> {
  const r = await pool.query(
    `UPDATE rail_shares SET views = views + 1
      WHERE token = $1 AND revoked_at IS NULL AND expires_at > now()
      RETURNING token, train_number, run_date, from_code, to_code, expires_at`,
    [token],
  );
  const row = r.rows[0];
  if (!row) return null;
  return {
    token: row.token,
    trainNumber: row.train_number,
    runDate: dateOnly(row.run_date),
    fromCode: row.from_code ?? null,
    toCode: row.to_code ?? null,
    expiresAt: new Date(row.expires_at).toISOString(),
  };
}

/** Housekeeping: drop links that ran out or were turned off more than a day ago. */
export async function purgeShares(): Promise<number> {
  const r = await pool.query(`DELETE FROM rail_shares WHERE coalesce(revoked_at, expires_at) < now() - interval '1 day'`);
  return r.rowCount ?? 0;
}
