// -----------------------------------------------------------------------------
// Jyotish Mitra round 3 — birth profiles (you, family and friends).
// Every query is scoped to the owner in its WHERE clause; another person's
// profile id behaves exactly like one that doesn't exist.
// -----------------------------------------------------------------------------
import { pool } from "../../db/pool.js";
import { buildChart, type BirthChart, type TimeAccuracy } from "./chartService.js";
import type { NodeType } from "./astro.js";

export type Relation = "self" | "family" | "friend" | "child" | "other";
/** Round 40: optional; older profiles have none. */
export type Gender = "male" | "female" | "other";

export interface BirthProfile {
  id: string;
  name: string;
  relation: Relation;
  gender: Gender | null;
  date: string;
  time: string | null;
  timeAccuracy: TimeAccuracy;
  timeWindowMinutes: number | null;
  latitude: number;
  longitude: number;
  placeLabel: string | null;
  timeZone: string | null;
  utcOffsetMinutes: number | null;
  createdAt: string;
  updatedAt: string;
}

interface Row {
  id: string;
  name: string;
  relation: Relation;
  gender: Gender | null;
  birth_date: string;
  birth_time: string | null;
  time_accuracy: TimeAccuracy;
  time_window_minutes: number | null;
  latitude: number;
  longitude: number;
  place_label: string | null;
  time_zone: string | null;
  utc_offset_minutes: number | null;
  created_at: Date;
  updated_at: Date;
}

const COLS = `id, name, relation, gender, to_char(birth_date, 'YYYY-MM-DD') AS birth_date, birth_time, time_accuracy, time_window_minutes,
  latitude, longitude, place_label, time_zone, utc_offset_minutes, created_at, updated_at`;

function toProfile(r: Row): BirthProfile {
  return {
    id: r.id,
    name: r.name,
    relation: r.relation,
    gender: r.gender ?? null,
    date: r.birth_date,
    time: r.birth_time,
    timeAccuracy: r.time_accuracy,
    timeWindowMinutes: r.time_window_minutes,
    latitude: Number(r.latitude),
    longitude: Number(r.longitude),
    placeLabel: r.place_label,
    timeZone: r.time_zone,
    utcOffsetMinutes: r.utc_offset_minutes,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}

export interface ProfileInput {
  name: string;
  relation: Relation;
  gender: Gender | null;
  date: string;
  time: string | null;
  timeAccuracy: TimeAccuracy;
  timeWindowMinutes: number | null;
  latitude: number;
  longitude: number;
  placeLabel: string | null;
  timeZone: string | null;
  utcOffsetMinutes: number | null;
  consentConfirmed: boolean;
}

export async function listProfiles(ownerId: string): Promise<BirthProfile[]> {
  const { rows } = await pool.query<Row>(
    `SELECT ${COLS} FROM jyotish_profiles WHERE owner_user_id = $1 ORDER BY (relation = 'self') DESC, created_at ASC`,
    [ownerId],
  );
  return rows.map(toProfile);
}

export async function getProfile(ownerId: string, id: string): Promise<BirthProfile | null> {
  const { rows } = await pool.query<Row>(`SELECT ${COLS} FROM jyotish_profiles WHERE owner_user_id = $1 AND id = $2`, [ownerId, id]);
  return rows[0] ? toProfile(rows[0]) : null;
}

export async function countProfiles(ownerId: string): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(`SELECT count(*)::text AS n FROM jyotish_profiles WHERE owner_user_id = $1`, [ownerId]);
  return Number(rows[0]?.n ?? 0);
}

export type CreateResult = { ok: true; profile: BirthProfile } | { ok: false; reason: "self_exists" };

export async function createProfile(ownerId: string, p: ProfileInput): Promise<CreateResult> {
  try {
    const { rows } = await pool.query<Row>(
      `INSERT INTO jyotish_profiles (owner_user_id, name, relation, birth_date, birth_time, time_accuracy, time_window_minutes,
         latitude, longitude, place_label, time_zone, utc_offset_minutes, consent_confirmed_at, gender)
       VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9, $10, $11, $12, CASE WHEN $13::boolean THEN now() ELSE NULL END, $14)
       RETURNING ${COLS}`,
      [ownerId, p.name, p.relation, p.date, p.time, p.timeAccuracy, p.timeWindowMinutes, p.latitude, p.longitude, p.placeLabel, p.timeZone, p.utcOffsetMinutes, p.consentConfirmed, p.gender],
    );
    return { ok: true, profile: toProfile(rows[0]) };
  } catch (e: any) {
    if (e?.code === "23505") return { ok: false, reason: "self_exists" };
    throw e;
  }
}

export async function updateProfile(ownerId: string, id: string, p: ProfileInput): Promise<CreateResult | null> {
  try {
    const { rows } = await pool.query<Row>(
      `UPDATE jyotish_profiles SET name = $3, relation = $4, birth_date = $5::date, birth_time = $6, time_accuracy = $7,
         time_window_minutes = $8, latitude = $9, longitude = $10, place_label = $11, time_zone = $12, utc_offset_minutes = $13, gender = COALESCE($15, gender),
         consent_confirmed_at = CASE WHEN $4 = 'self' THEN NULL WHEN $14::boolean THEN COALESCE(consent_confirmed_at, now()) ELSE consent_confirmed_at END,
         updated_at = now()
       WHERE owner_user_id = $1 AND id = $2
       RETURNING ${COLS}`,
      [ownerId, id, p.name, p.relation, p.date, p.time, p.timeAccuracy, p.timeWindowMinutes, p.latitude, p.longitude, p.placeLabel, p.timeZone, p.utcOffsetMinutes, p.consentConfirmed, p.gender],
    );
    return rows[0] ? { ok: true, profile: toProfile(rows[0]) } : null;
  } catch (e: any) {
    if (e?.code === "23505") return { ok: false, reason: "self_exists" };
    // 23514 = the consent check: someone else's details without permission.
    if (e?.code === "23514") throw Object.assign(new Error("consent_required"), { code: "consent_required" });
    throw e;
  }
}

/** Removes the profile for good. Returns false if it wasn't the owner's. */
export async function deleteProfile(ownerId: string, id: string): Promise<boolean> {
  const r = await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id = $1 AND id = $2`, [ownerId, id]);
  return (r.rowCount ?? 0) > 0;
}

export function chartForProfile(p: BirthProfile, nodeType: NodeType): BirthChart | null {
  const r = buildChart({
    date: p.date,
    time: p.time ?? undefined,
    timeAccuracy: p.timeAccuracy,
    timeWindowMinutes: p.timeWindowMinutes ?? undefined,
    latitude: p.latitude,
    longitude: p.longitude,
    timeZone: p.timeZone ?? undefined,
    utcOffsetMinutes: p.utcOffsetMinutes ?? undefined,
    nodeType,
  });
  return r.ok ? r.chart : null;
}
