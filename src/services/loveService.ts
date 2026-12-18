// -----------------------------------------------------------------------------
// src/services/loveService.ts — Orbit → Love mode.
//
// Safety rules (enforced here, on the server):
//   * 18+ only: a real date of birth must be on file and show 18 or older —
//     no DOB = no Love mode (unlike Orbit, which only blocks a known minor).
//   * Opt-in: a dating profile exists only after explicit consent, and is
//     seen only by other people who also turned Love mode on.
//   * Anonymous until a match: others see your first name, age, photos and
//     prompts by `public_id` only. Your real account is shown only after a
//     mutual match.
//   * App-wide blocks (blocked_users) apply both ways; Love's own block uses
//     the same table so a blocked person disappears everywhere.
//   * Only photos approved by moderation are ever shown to others.
//   * Compatibility answers are private: others see a score and plain
//     reasons, never your answers.
//   * Honest numbers: when there isn't enough information, the score is
//     `null` ("not enough info") — never a made-up or low number.
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";
import { logWarn } from "../logger.js";
import { createNotification } from "./notificationsService.js";
import { areBlockedEitherDirection } from "./privacyService.js";
import { createMatchConversation, oneToOneConversationId } from "./conversationsService.js";
import { deleteS3ObjectForMediaUrl } from "./s3Client.js";
import { moderateImage, isOwnLoveMedia, type ModerationResult } from "./loveModeration.js";
import { key as placeKey } from "./geoService.js";
import {
  COMPAT_QUESTIONS, COMPAT_QUESTION_BY_ID, COMPAT_WEIGHTS, VIBE_PICKS, PROMPT_BY_ID,
  EXPERIMENT_MIND, EXPERIMENT_SPARK, EXPERIMENT_GAME, type CompatDimension,
} from "./loveCatalog.js";

export const LOVE_MIN_AGE = 18;
export const LIKES_PER_DAY = 50;
export const MAX_PHOTOS = 6;
export const MAX_PROMPTS = 3;

export type Gender = "man" | "woman" | "nonbinary";
export type Distance = "nearby" | "city" | "india";
export type DiscoveryMode = "compatibility" | "vibe" | "both";
export type SafetyMode = "off" | "women_only" | "verified_only" | "liked_only";

export interface LovePhoto { id: string; url: string; status: "pending" | "approved" | "rejected"; reason?: string }
export interface LoveVideo { url: string; frames: string[]; status: "pending" | "approved" | "rejected"; reason?: string }
export interface LovePrompt { promptId: string; answer: string }

interface ProfileRow {
  user_id: string;
  public_id: string;
  enabled: boolean;
  consented_at: string | null;
  paused: boolean;
  first_name: string;
  gender: Gender | null;
  interested_in: Gender[];
  intent: string | null;
  bio: string;
  interests: string[];
  prompts: LovePrompt[];
  photos: LovePhoto[];
  video: LoveVideo | null;
  vibe_picks: Record<string, "a" | "b">;
  age_min: number;
  age_max: number;
  distance: Distance;
  discovery_mode: DiscoveryMode;
  safety_mode: SafetyMode;
  // joined
  age?: number | null;
  location?: string | null;
  verified?: boolean | null;
  cell?: string | null;
}

// ---------------------------------------------------------------- eligibility

export interface Eligibility { hasDateOfBirth: boolean; age: number | null; eligible: boolean }

export async function getEligibility(userId: string): Promise<Eligibility> {
  const r = await pool.query<{ age: number | null }>(
    `SELECT CASE WHEN date_of_birth IS NULL THEN NULL ELSE EXTRACT(YEAR FROM age(current_date, date_of_birth))::int END AS age
     FROM users WHERE user_id = $1`,
    [userId],
  );
  const age = r.rows[0]?.age ?? null;
  return { hasDateOfBirth: age !== null, age, eligible: age !== null && age >= LOVE_MIN_AGE };
}

// ---------------------------------------------------------------- profile

const PROFILE_SELECT = `
  SELECT lp.*,
         CASE WHEN u.date_of_birth IS NULL THEN NULL ELSE EXTRACT(YEAR FROM age(current_date, u.date_of_birth))::int END AS age,
         u.location, COALESCE(op.verified, false) AS verified, pr.last_known_geohash_cell AS cell
  FROM love_profiles lp
  JOIN users u ON u.user_id = lp.user_id
  LEFT JOIN orbit_profiles op ON op.user_id = lp.user_id
  LEFT JOIN orbit_presence pr ON pr.user_id = lp.user_id`;

async function loadProfile(userId: string): Promise<ProfileRow | undefined> {
  const r = await pool.query<ProfileRow>(`${PROFILE_SELECT} WHERE lp.user_id = $1`, [userId]);
  return r.rows[0];
}

async function loadProfileByPublicId(publicId: string): Promise<ProfileRow | undefined> {
  const r = await pool.query<ProfileRow>(`${PROFILE_SELECT} WHERE lp.public_id = $1`, [publicId]);
  return r.rows[0];
}

function cityOf(location: string | null | undefined): string {
  return (location || "").split(",")[0].trim();
}

function approvedPhotos(p: ProfileRow): LovePhoto[] {
  return (p.photos || []).filter((x) => x.status === "approved");
}

/** What's still missing before you can browse / be seen. */
export function missingSteps(p: ProfileRow | undefined): string[] {
  if (!p) return ["consent"];
  const out: string[] = [];
  if (!p.enabled || !p.consented_at) out.push("consent");
  if (!p.first_name.trim()) out.push("name");
  if (!p.gender) out.push("gender");
  if (!p.interested_in?.length) out.push("interested_in");
  if (approvedPhotos(p).length === 0) out.push("photo");
  return out;
}

export interface MyLoveProfile {
  publicId: string;
  enabled: boolean;
  paused: boolean;
  consentedAt: string | null;
  firstName: string;
  gender: Gender | null;
  interestedIn: Gender[];
  intent: string | null;
  bio: string;
  interests: string[];
  prompts: LovePrompt[];
  photos: LovePhoto[];
  video: { url: string; status: string; reason?: string } | null;
  vibePicks: Record<string, "a" | "b">;
  ageMin: number;
  ageMax: number;
  distance: Distance;
  discoveryMode: DiscoveryMode;
  safetyMode: SafetyMode;
  answers: { questionId: string; answer: string; importance: number }[];
  missing: string[];
  city: string;
  verified: boolean;
  hasOrbitPresence: boolean;
}

export async function getMyProfile(userId: string): Promise<MyLoveProfile | null> {
  let p = await loadProfile(userId);
  if (!p) return null;
  p = await retryPendingModeration(p);
  const answers = await pool.query<{ question_id: string; answer: string; importance: number }>(
    `SELECT question_id, answer, importance FROM love_answers WHERE user_id = $1`,
    [userId],
  );
  return {
    publicId: p.public_id,
    enabled: p.enabled,
    paused: p.paused,
    consentedAt: p.consented_at,
    firstName: p.first_name,
    gender: p.gender,
    interestedIn: p.interested_in || [],
    intent: p.intent,
    bio: p.bio,
    interests: p.interests || [],
    prompts: p.prompts || [],
    photos: p.photos || [],
    video: p.video ? { url: p.video.url, status: p.video.status, reason: p.video.reason } : null,
    vibePicks: p.vibe_picks || {},
    ageMin: p.age_min,
    ageMax: p.age_max,
    distance: p.distance,
    discoveryMode: p.discovery_mode,
    safetyMode: p.safety_mode,
    answers: answers.rows.map((a) => ({ questionId: a.question_id, answer: a.answer, importance: a.importance })),
    missing: missingSteps(p),
    city: cityOf(p.location),
    verified: !!p.verified,
    hasOrbitPresence: !!p.cell,
  };
}

/** Turn Love mode on (explicit consent). Prefills from your Orbit profile the first time. */
export async function enableLove(userId: string): Promise<void> {
  const orbit = await pool.query<{ nickname: string; interests: string[]; bio: string | null; gender: string }>(
    `SELECT nickname, interests, bio, gender FROM orbit_profiles WHERE user_id = $1`,
    [userId],
  );
  const o = orbit.rows[0];
  const user = await pool.query<{ display_name: string | null }>(`SELECT display_name FROM users WHERE user_id = $1`, [userId]);
  const firstName = ((user.rows[0]?.display_name || o?.nickname || "").trim().split(/\s+/)[0] || "").slice(0, 30);
  const gender = o?.gender === "male" ? "man" : o?.gender === "female" ? "woman" : null;
  await pool.query(
    `INSERT INTO love_profiles (user_id, enabled, consented_at, first_name, gender, interests, bio)
     VALUES ($1, true, now(), $2, $3, $4, $5)
     ON CONFLICT (user_id) DO UPDATE SET enabled = true, paused = false,
       consented_at = COALESCE(love_profiles.consented_at, now()), updated_at = now()`,
    [userId, firstName, gender, (o?.interests || []).slice(0, 12), (o?.bio || "").slice(0, 300)],
  );
}

export interface UpdateLoveProfileInput {
  firstName?: string;
  gender?: Gender;
  interestedIn?: Gender[];
  intent?: string | null;
  bio?: string;
  interests?: string[];
  prompts?: LovePrompt[];
  ageMin?: number;
  ageMax?: number;
  distance?: Distance;
  discoveryMode?: DiscoveryMode;
  safetyMode?: SafetyMode;
  paused?: boolean;
}

export async function updateMyProfile(userId: string, input: UpdateLoveProfileInput): Promise<boolean> {
  const sets: string[] = [];
  const params: unknown[] = [userId];
  const add = (col: string, v: unknown, cast = "") => { params.push(v); sets.push(`${col} = $${params.length}${cast}`); };
  if (input.firstName !== undefined) add("first_name", input.firstName.trim().slice(0, 30));
  if (input.gender !== undefined) add("gender", input.gender);
  if (input.interestedIn !== undefined) add("interested_in", [...new Set(input.interestedIn)]);
  if (input.intent !== undefined) add("intent", input.intent);
  if (input.bio !== undefined) add("bio", input.bio.trim().slice(0, 500));
  if (input.interests !== undefined) add("interests", [...new Set(input.interests.map((s) => s.trim()).filter(Boolean))].slice(0, 12));
  if (input.prompts !== undefined) add("prompts", JSON.stringify(input.prompts.filter((p) => PROMPT_BY_ID.has(p.promptId) && p.answer.trim()).slice(0, MAX_PROMPTS).map((p) => ({ promptId: p.promptId, answer: p.answer.trim().slice(0, 200) }))), "::jsonb");
  if (input.ageMin !== undefined) add("age_min", Math.max(LOVE_MIN_AGE, input.ageMin));
  if (input.ageMax !== undefined) add("age_max", Math.min(99, input.ageMax));
  if (input.distance !== undefined) add("distance", input.distance);
  if (input.discoveryMode !== undefined) add("discovery_mode", input.discoveryMode);
  if (input.safetyMode !== undefined) add("safety_mode", input.safetyMode);
  if (input.paused !== undefined) add("paused", input.paused);
  if (!sets.length) return true;
  const r = await pool.query(`UPDATE love_profiles SET ${sets.join(", ")}, updated_at = now() WHERE user_id = $1`, params);
  return (r.rowCount ?? 0) > 0;
}

// ---------------------------------------------------------------- photos & video

async function retryPendingModeration(p: ProfileRow): Promise<ProfileRow> {
  const pending = (p.photos || []).filter((x) => x.status === "pending");
  const videoPending = p.video?.status === "pending";
  if (!pending.length && !videoPending) return p;
  let photos = p.photos;
  for (const ph of pending) {
    const res = await moderateImage(ph.url);
    photos = photos.map((x) => (x.id === ph.id ? applyResult(x, res) : x));
  }
  let video = p.video;
  if (video && videoPending) video = await moderateVideo(video.url, video.frames);
  await pool.query(`UPDATE love_profiles SET photos = $2::jsonb, video = $3::jsonb, updated_at = now() WHERE user_id = $1`, [p.user_id, JSON.stringify(photos), video ? JSON.stringify(video) : null]);
  return { ...p, photos, video };
}

function applyResult<T extends { status: string; reason?: string }>(item: T, res: ModerationResult): T {
  const next = { ...item, status: res.status } as T;
  if (res.status === "approved") delete (next as any).reason;
  else (next as any).reason = res.reason;
  return next;
}

export async function addPhoto(userId: string, url: string): Promise<{ outcome: "ok"; photo: LovePhoto } | { outcome: "too_many" } | { outcome: "no_profile" } | { outcome: "not_yours" }> {
  const p = await loadProfile(userId);
  if (!p) return { outcome: "no_profile" };
  if (!isOwnLoveMedia(url, p.public_id)) return { outcome: "not_yours" };
  if ((p.photos || []).filter((x) => x.status !== "rejected").length >= MAX_PHOTOS) return { outcome: "too_many" };
  const res = await moderateImage(url);
  const photo = applyResult({ id: cryptoId(), url, status: "pending" as LovePhoto["status"] }, res) as LovePhoto;
  const photos = [...(p.photos || []).filter((x) => x.status !== "rejected"), photo];
  await pool.query(`UPDATE love_profiles SET photos = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(photos)]);
  if (photo.status === "rejected") await deleteS3ObjectForMediaUrl(url).catch(() => {});
  return { outcome: "ok", photo };
}

export async function removePhoto(userId: string, photoId: string): Promise<boolean> {
  const p = await loadProfile(userId);
  const ph = p?.photos?.find((x) => x.id === photoId);
  if (!p || !ph) return false;
  await pool.query(`UPDATE love_profiles SET photos = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(p.photos.filter((x) => x.id !== photoId))]);
  await deleteS3ObjectForMediaUrl(ph.url).catch(() => {});
  return true;
}

export async function reorderPhotos(userId: string, orderedIds: string[]): Promise<boolean> {
  const p = await loadProfile(userId);
  if (!p) return false;
  const byId = new Map(p.photos.map((x) => [x.id, x]));
  const next = [...orderedIds.map((id) => byId.get(id)).filter(Boolean), ...p.photos.filter((x) => !orderedIds.includes(x.id))] as LovePhoto[];
  await pool.query(`UPDATE love_profiles SET photos = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(next)]);
  return true;
}

/** A short video is approved only when every captured frame passes the photo check. */
async function moderateVideo(url: string, frames: string[]): Promise<LoveVideo> {
  let video: LoveVideo = { url, frames, status: "approved" };
  for (const f of frames) {
    const res = await moderateImage(f);
    if (res.status !== "approved") {
      video = applyResult(video, res);
      if (res.status === "rejected") break;
    }
  }
  return video;
}

export async function setVideo(userId: string, url: string, frames: string[]): Promise<LoveVideo | null | "not_yours"> {
  const p = await loadProfile(userId);
  if (!p) return null;
  if (![url, ...frames].every((u) => isOwnLoveMedia(u, p.public_id))) return "not_yours";
  const video = await moderateVideo(url, frames);
  if (p.video) await deleteVideoFiles(p.video);
  await pool.query(`UPDATE love_profiles SET video = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(video)]);
  if (video.status === "rejected") await deleteVideoFiles(video);
  for (const f of frames) if (video.status === "approved") await deleteS3ObjectForMediaUrl(f).catch(() => {});
  return video;
}

async function deleteVideoFiles(v: LoveVideo): Promise<void> {
  for (const u of [v.url, ...(v.frames || [])]) await deleteS3ObjectForMediaUrl(u).catch(() => {});
}

export async function removeVideo(userId: string): Promise<void> {
  const p = await loadProfile(userId);
  if (p?.video) await deleteVideoFiles(p.video);
  await pool.query(`UPDATE love_profiles SET video = NULL, updated_at = now() WHERE user_id = $1`, [userId]);
}

function cryptoId(): string {
  return globalThis.crypto.randomUUID();
}

// ---------------------------------------------------------------- answers & picks

/** Low round 7 (ORB-B26): names the first unknown question or answer, or null when all are known. */
export function findUnknownAnswer(answers: { questionId: string; answer: string | null }[]): string | null {
  for (const a of answers) {
    const q = COMPAT_QUESTION_BY_ID.get(a.questionId);
    if (!q) return `Unknown question: ${a.questionId.slice(0, 40)}`;
    if (a.answer !== null && a.answer !== "" && !q.options.some((o) => o.id === a.answer)) return `Unknown answer for ${a.questionId}`;
  }
  return null;
}

/** Low round 7 (ORB-B26): names the first unknown Vibe Check pick, or null. */
export function findUnknownVibePick(picks: Record<string, unknown>): string | null {
  for (const k of Object.keys(picks)) {
    if (!VIBE_PICKS.some((x) => x.id === k)) return `Unknown pick: ${k.slice(0, 40)}`;
  }
  return null;
}

export async function saveAnswers(userId: string, answers: { questionId: string; answer: string | null; importance?: number }[]): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const a of answers) {
      const q = COMPAT_QUESTION_BY_ID.get(a.questionId);
      if (!q) continue;
      if (a.answer === null || a.answer === "") {
        await client.query(`DELETE FROM love_answers WHERE user_id = $1 AND question_id = $2`, [userId, a.questionId]);
        continue;
      }
      if (!q.options.some((o) => o.id === a.answer)) continue;
      await client.query(
        `INSERT INTO love_answers (user_id, question_id, answer, importance) VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, question_id) DO UPDATE SET answer = EXCLUDED.answer, importance = EXCLUDED.importance, updated_at = now()`,
        [userId, a.questionId, a.answer, Math.min(3, Math.max(1, a.importance ?? 2))],
      );
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export async function saveVibePicks(userId: string, picks: Record<string, "a" | "b" | null>): Promise<void> {
  const p = await loadProfile(userId);
  if (!p) return;
  const next = { ...(p.vibe_picks || {}) } as Record<string, "a" | "b">;
  for (const [k, v] of Object.entries(picks)) {
    if (!VIBE_PICKS.some((x) => x.id === k)) continue;
    if (v === null) delete next[k];
    else if (v === "a" || v === "b") next[k] = v;
  }
  await pool.query(`UPDATE love_profiles SET vibe_picks = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(next)]);
}

// ---------------------------------------------------------------- scoring

type Answers = Map<string, { answer: string; importance: number }>;

async function loadAnswers(userIds: string[]): Promise<Map<string, Answers>> {
  const out = new Map<string, Answers>();
  if (!userIds.length) return out;
  const r = await pool.query<{ user_id: string; question_id: string; answer: string; importance: number }>(
    `SELECT user_id, question_id, answer, importance FROM love_answers WHERE user_id = ANY($1)`,
    [userIds],
  );
  for (const row of r.rows) {
    if (!out.has(row.user_id)) out.set(row.user_id, new Map());
    out.get(row.user_id)!.set(row.question_id, { answer: row.answer, importance: row.importance });
  }
  return out;
}

export interface CompatResult { score: number | null; reasons: string[]; differences: string[]; sharedCount: number }

/** Minimum shared answered questions before showing a Compatibility score. */
export const MIN_SHARED_ANSWERS = 4;

export function computeCompatibility(mine: Answers, theirs: Answers, myInterests: string[], theirInterests: string[]): CompatResult {
  const perDim = new Map<string, { sum: number; weight: number }>();
  const reasons: { text: string; w: number }[] = [];
  const differences: { text: string; w: number }[] = [];
  let shared = 0;
  for (const q of COMPAT_QUESTIONS) {
    const a = mine.get(q.id);
    const b = theirs.get(q.id);
    if (!a || !b) continue;
    shared++;
    const ia = q.options.findIndex((o) => o.id === a.answer);
    const ib = q.options.findIndex((o) => o.id === b.answer);
    if (ia < 0 || ib < 0) continue;
    let sim = ia === ib ? 1 : 0;
    if (!sim && q.ordinal) sim = Math.abs(ia - ib) === 1 ? 0.5 : 0;
    const w = (a.importance + b.importance) / 2;
    const d = perDim.get(q.dimension) || { sum: 0, weight: 0 };
    d.sum += sim * w;
    d.weight += w;
    perDim.set(q.dimension, d);
    if (sim === 1 && q.options[ia].reason) reasons.push({ text: q.options[ia].reason!, w });
    if (sim === 0 && w >= 2) differences.push({ text: q.topic, w });
  }
  const mi = new Set(myInterests.map((s) => s.toLowerCase()));
  const sharedInterests = theirInterests.filter((s) => mi.has(s.toLowerCase()));
  if (mi.size && theirInterests.length) {
    const union = new Set([...mi, ...theirInterests.map((s) => s.toLowerCase())]).size;
    perDim.set("interests", { sum: sharedInterests.length / union, weight: 1 });
    if (sharedInterests.length) reasons.push({ text: `You both like ${sharedInterests.slice(0, 3).join(", ")}`, w: 1.5 });
  }
  if (shared < MIN_SHARED_ANSWERS) {
    return { score: null, reasons: [], differences: [], sharedCount: shared };
  }
  let total = 0;
  let weightSum = 0;
  for (const [dim, d] of perDim) {
    if (!d.weight) continue;
    const w = COMPAT_WEIGHTS[dim as CompatDimension | "interests"];
    total += (d.sum / d.weight) * w;
    weightSum += w;
  }
  const score = weightSum ? Math.round((total / weightSum) * 100) : null;
  return {
    score,
    reasons: reasons.sort((x, y) => y.w - x.w).map((r) => r.text).slice(0, 4),
    differences: differences.sort((x, y) => y.w - x.w).map((r) => r.text).slice(0, 3),
    sharedCount: shared,
  };
}

export interface VibeResult { score: number | null; reasons: string[] }

/** Minimum shared Vibe Check picks before the picks count. */
export const MIN_SHARED_PICKS = 5;

/**
 * Vibe Check (Chemistry) — only from things people chose to do: their
 * "this or that" picks, liking each other's photos/prompts/video, and
 * actually chatting after a match. Never photos, looks, speed or activity.
 */
export function computeVibe(input: {
  myPicks: Record<string, string>;
  theirPicks: Record<string, string>;
  iLiked: { kind: string; comment: string | null } | null;
  theyLiked: { kind: string; comment: string | null } | null;
  matched: boolean;
  chatting: boolean;
}): VibeResult {
  const reasons: string[] = [];
  let score = 0;
  let max = 0;
  let signals = 0;
  const both = Object.keys(input.myPicks).filter((k) => input.theirPicks[k]);
  if (both.length >= MIN_SHARED_PICKS) {
    signals++;
    const same = both.filter((k) => input.myPicks[k] === input.theirPicks[k]);
    score += (same.length / both.length) * 40;
    max += 40;
    const examples = same.slice(0, 2).map((k) => {
      const p = VIBE_PICKS.find((x) => x.id === k)!;
      return (input.myPicks[k] === "a" ? p.a : p.b).replace(/[^\p{L}\p{N} ]/gu, "").trim();
    });
    if (same.length >= Math.ceil(both.length / 2)) reasons.push(`Same picks on ${same.length} of ${both.length} Vibe Checks${examples.length ? ` (${examples.join(", ")})` : ""}`);
  }
  if (input.iLiked || input.theyLiked) {
    signals++;
    max += 40;
    const part = (l: { kind: string; comment: string | null } | null) => (l ? 15 + (l.kind !== "profile" ? 3 : 0) + (l.comment ? 2 : 0) : 0);
    score += part(input.iLiked) + part(input.theyLiked);
    if (input.matched) reasons.push("You liked each other");
    if (input.iLiked?.comment || input.theyLiked?.comment) reasons.push("You've reacted to each other's profile");
  }
  if (input.matched) {
    signals++;
    max += 20;
    if (input.chatting) {
      score += 20;
      reasons.push("You've started chatting");
    }
  }
  if (signals < 1 || max === 0 || (both.length < MIN_SHARED_PICKS && !input.iLiked && !input.theyLiked)) {
    return { score: null, reasons: [] };
  }
  return { score: Math.round((score / max) * 100), reasons: reasons.slice(0, 3) };
}

export interface Matrix { key: "perfect_balance" | "deep_connection" | "unexpected_spark" | "discovery_zone"; label: string; description: string }

export const HIGH = 70;

export function loveMatrix(compat: number | null, vibe: number | null): Matrix {
  const c = compat !== null && compat >= HIGH;
  const v = vibe !== null && vibe >= HIGH;
  if (c && v) return { key: "perfect_balance", label: "The Perfect Balance", description: "Strong alignment and a promising mutual spark." };
  if (c) return { key: "deep_connection", label: "The Deep Connection", description: "Shared values look promising — chemistry may grow or stay uncertain." };
  if (v) return { key: "unexpected_spark", label: "The Unexpected Spark", description: "There's interaction potential — take time to explore your differences." };
  return { key: "discovery_zone", label: "The Discovery Zone", description: "Not many signals yet — keep exploring." };
}

/** SoulSync: plain-language strengths, differences and unknowns (no AI). */
export function soulSync(c: CompatResult, v: VibeResult): { summary: string; strengths: string[]; differences: string[]; unknowns: string[] } {
  const strengths = [...c.reasons, ...v.reasons].slice(0, 5);
  const differences = c.differences.map((t) => `Different views on ${t}`);
  const unknowns: string[] = [];
  if (c.score === null) unknowns.push("Not enough Compatibility answers in common yet");
  if (v.score === null) unknowns.push("Not enough Vibe Check signals yet");
  let summary: string;
  if (c.score !== null && v.score !== null && c.score >= HIGH && v.score >= HIGH) summary = "Your values look aligned and your interactions show promising mutual interest. Take time to discover where this goes.";
  else if (c.score !== null && c.score >= HIGH) summary = "Your values and plans look aligned. Chemistry is something only the two of you can find out.";
  else if (v.score !== null && v.score >= HIGH) summary = "There's a fun spark in how you both pick and react. Talk about what matters most to each of you.";
  else if (unknowns.length) summary = "There isn't much to go on yet — answer a few more questions and Vibe Checks to see more.";
  else summary = "Some things line up and some don't. Real connection is for the two of you to discover.";
  return { summary, strengths, differences, unknowns };
}

// ---------------------------------------------------------------- cards

export interface LoveCard {
  publicId: string;
  firstName: string;
  age: number | null;
  gender: Gender | null;
  intent: string | null;
  bio: string;
  interests: string[];
  prompts: { promptId: string; question: string; answer: string }[];
  photos: { id: string; url: string }[];
  video: { url: string } | null;
  city: string;
  closeness: "nearby" | "city" | "india";
  verified: boolean;
  compatibility: CompatResult;
  vibe: VibeResult;
  matrix: Matrix;
  soulSync: ReturnType<typeof soulSync>;
}

async function pairSignals(me: string, others: string[]): Promise<{
  likes: Map<string, { kind: string; comment: string | null }>;
  matches: Map<string, { id: string; created_at: string }>;
  chatting: Set<string>;
}> {
  const likes = new Map<string, { kind: string; comment: string | null }>();
  const matches = new Map<string, { id: string; created_at: string }>();
  const chatting = new Set<string>();
  if (!others.length) return { likes, matches, chatting };
  const l = await pool.query<{ from_user_id: string; to_user_id: string; target_kind: string; comment: string | null }>(
    `SELECT from_user_id, to_user_id, target_kind, comment FROM love_likes
     WHERE (from_user_id = $1 AND to_user_id = ANY($2)) OR (to_user_id = $1 AND from_user_id = ANY($2))`,
    [me, others],
  );
  for (const r of l.rows) likes.set(`${r.from_user_id}>${r.to_user_id}`, { kind: r.target_kind, comment: r.comment });
  const m = await pool.query<{ id: string; user_a: string; user_b: string; created_at: string }>(
    `SELECT id, user_a, user_b, created_at FROM love_matches WHERE unmatched_at IS NULL AND ((user_a = $1 AND user_b = ANY($2)) OR (user_b = $1 AND user_a = ANY($2)))`,
    [me, others],
  );
  for (const r of m.rows) matches.set(r.user_a === me ? r.user_b : r.user_a, { id: r.id, created_at: r.created_at });
  if (matches.size) {
    const ids = [...matches.keys()].map((o) => oneToOneConversationId(me, o));
    const c = await pool.query<{ conversation_id: string; last_message_at: string | null }>(
      `SELECT conversation_id, last_message_at FROM conversations WHERE conversation_id = ANY($1)`,
      [ids],
    );
    for (const [other, mt] of matches) {
      const row = c.rows.find((x) => x.conversation_id === oneToOneConversationId(me, other));
      if (row?.last_message_at && new Date(row.last_message_at) > new Date(mt.created_at)) chatting.add(other);
    }
  }
  return { likes, matches, chatting };
}

async function toCards(me: ProfileRow, others: ProfileRow[]): Promise<LoveCard[]> {
  const ids = others.map((o) => o.user_id);
  const answers = await loadAnswers([me.user_id, ...ids]);
  const sig = await pairSignals(me.user_id, ids);
  const myAnswers = answers.get(me.user_id) || new Map();
  const myCity = placeKey(cityOf(me.location));
  return others.map((o) => {
    const compatibility = computeCompatibility(myAnswers, answers.get(o.user_id) || new Map(), me.interests || [], o.interests || []);
    const iLiked = sig.likes.get(`${me.user_id}>${o.user_id}`) || null;
    const theyLiked = sig.likes.get(`${o.user_id}>${me.user_id}`) || null;
    const vibe = computeVibe({
      myPicks: me.vibe_picks || {},
      theirPicks: o.vibe_picks || {},
      iLiked,
      theyLiked,
      matched: sig.matches.has(o.user_id),
      chatting: sig.chatting.has(o.user_id),
    });
    const sameCell = !!me.cell && !!o.cell && me.cell.slice(0, 5) === o.cell.slice(0, 5);
    const sameCity = !!myCity && placeKey(cityOf(o.location)) === myCity;
    return {
      publicId: o.public_id,
      firstName: o.first_name,
      age: o.age ?? null,
      gender: o.gender,
      intent: o.intent,
      bio: o.bio,
      interests: o.interests || [],
      prompts: (o.prompts || []).map((p) => ({ promptId: p.promptId, question: PROMPT_BY_ID.get(p.promptId)?.text || "", answer: p.answer })),
      photos: approvedPhotos(o).map((p) => ({ id: p.id, url: p.url })),
      video: o.video?.status === "approved" ? { url: o.video.url } : null,
      city: cityOf(o.location),
      closeness: sameCell ? "nearby" : sameCity ? "city" : "india",
      verified: !!o.verified,
      compatibility,
      vibe,
      matrix: loveMatrix(compatibility.score, vibe.score),
      soulSync: soulSync(compatibility, vibe),
    };
  });
}

// ---------------------------------------------------------------- discovery

export type DiscoverOutcome =
  | { outcome: "ok"; mode: DiscoveryMode; cards: LoveCard[] }
  | { outcome: "incomplete"; missing: string[] }
  | { outcome: "not_eligible" };

export async function discover(userId: string, modeOverride?: DiscoveryMode): Promise<DiscoverOutcome> {
  const el = await getEligibility(userId);
  if (!el.eligible) return { outcome: "not_eligible" };
  const me = await loadProfile(userId);
  const missing = missingSteps(me);
  if (!me || missing.length) return { outcome: "incomplete", missing };
  const myCity = placeKey(cityOf(me.location));
  const myCellPrefix = me.cell ? me.cell.slice(0, 5) : null;
  const params: unknown[] = [userId, me.age_min, me.age_max, el.age, me.interested_in, me.gender, !!me.verified, myCity, myCellPrefix];
  // $8/$9 are always referenced so Postgres sees every bound parameter.
  let distanceSql = "($8::text IS NULL OR TRUE) AND ($9::text IS NULL OR TRUE)";
  if (me.distance === "city") distanceSql = `(($8 <> '' AND regexp_replace(lower(split_part(u.location, ',', 1)), '[^a-z]', '', 'g') = $8) OR ($9::text IS NOT NULL AND left(pr.last_known_geohash_cell, 5) = $9))`;
  if (me.distance === "nearby") distanceSql = `($8::text IS NULL OR TRUE) AND ($9::text IS NOT NULL AND left(pr.last_known_geohash_cell, 5) = $9)`;
  const r = await pool.query<ProfileRow>(
    `${PROFILE_SELECT}
     WHERE lp.enabled AND NOT lp.paused AND lp.consented_at IS NOT NULL AND lp.user_id <> $1
       AND u.date_of_birth IS NOT NULL
       AND EXTRACT(YEAR FROM age(current_date, u.date_of_birth))::int BETWEEN GREATEST($2, ${LOVE_MIN_AGE}) AND $3
       AND $4::int BETWEEN lp.age_min AND lp.age_max
       AND lp.gender = ANY($5::text[]) AND $6 = ANY(lp.interested_in)
       AND jsonb_path_exists(lp.photos, '$[*] ? (@.status == "approved")')
       AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = $1 AND b.blocked_id = lp.user_id) OR (b.blocker_id = lp.user_id AND b.blocked_id = $1))
       AND NOT EXISTS (SELECT 1 FROM love_likes l WHERE l.from_user_id = $1 AND l.to_user_id = lp.user_id)
       AND NOT EXISTS (SELECT 1 FROM love_passes ps WHERE ps.from_user_id = $1 AND ps.to_user_id = lp.user_id)
       AND NOT EXISTS (SELECT 1 FROM love_matches m WHERE (m.user_a = $1 AND m.user_b = lp.user_id) OR (m.user_b = $1 AND m.user_a = lp.user_id))
       AND (lp.safety_mode <> 'women_only' OR $6 = 'woman')
       AND (lp.safety_mode <> 'verified_only' OR $7)
       AND (lp.safety_mode <> 'liked_only' OR EXISTS (SELECT 1 FROM love_likes l2 WHERE l2.from_user_id = lp.user_id AND l2.to_user_id = $1))
       AND ${distanceSql}
     ORDER BY lp.updated_at DESC
     LIMIT 300`,
    params,
  );
  const mode = modeOverride || me.discovery_mode;
  const cards = await toCards(me, r.rows);
  const rank = (c: LoveCard): number => {
    const comp = c.compatibility.score;
    const vib = c.vibe.score;
    const near = c.closeness === "nearby" ? 3 : c.closeness === "city" ? 1 : 0;
    if (mode === "compatibility") return (comp ?? -1) * 10 + near;
    if (mode === "vibe") return (vib ?? -1) * 10 + near;
    // Both together: average of the two, but a very low score on one side isn't hidden by the other.
    if (comp === null && vib === null) return -1000 + near;
    const c0 = comp ?? 50;
    const v0 = vib ?? 50;
    const dual = c0 * 0.5 + v0 * 0.5;
    return (Math.min(c0, v0) < 30 ? dual - 30 : dual) * 10 + near;
  };
  cards.sort((a, b) => rank(b) - rank(a));
  return { outcome: "ok", mode, cards: cards.slice(0, 30) };
}

/** Can `viewer` see `target` at all (same rules as discovery, minus "already liked/passed")? */
async function canSee(viewer: ProfileRow, target: ProfileRow): Promise<boolean> {
  if (!target.enabled || target.paused || !target.consented_at) return false;
  if (target.age == null || target.age < LOVE_MIN_AGE) return false;
  if (approvedPhotos(target).length === 0) return false;
  if (await areBlockedEitherDirection(viewer.user_id, target.user_id)) return false;
  if (target.safety_mode === "women_only" && viewer.gender !== "woman") return false;
  if (target.safety_mode === "verified_only" && !viewer.verified) return false;
  if (target.safety_mode === "liked_only") {
    const r = await pool.query(`SELECT 1 FROM love_likes WHERE from_user_id = $1 AND to_user_id = $2`, [target.user_id, viewer.user_id]);
    if (!r.rowCount) return false;
  }
  if (!viewer.gender || !target.interested_in.includes(viewer.gender)) return false;
  if (!target.gender || !viewer.interested_in.includes(target.gender)) return false;
  return true;
}

// ---------------------------------------------------------------- likes / passes / matches

export type LikeOutcome =
  | { outcome: "liked"; matched: false }
  | { outcome: "liked"; matched: true; matchId: string; conversationId: string }
  | { outcome: "not_found" }
  | { outcome: "not_eligible" }
  | { outcome: "incomplete"; missing: string[] }
  | { outcome: "limit" }
  | { outcome: "already" };

export async function like(userId: string, publicId: string, input: { targetKind?: "profile" | "photo" | "prompt" | "video"; targetRef?: string | null; comment?: string | null }): Promise<LikeOutcome> {
  const el = await getEligibility(userId);
  if (!el.eligible) return { outcome: "not_eligible" };
  const me = await loadProfile(userId);
  const missing = missingSteps(me);
  if (!me || missing.length) return { outcome: "incomplete", missing };
  const target = await loadProfileByPublicId(publicId);
  if (!target || target.user_id === userId || !(await canSee(me, target))) return { outcome: "not_found" };
  const today = await pool.query<{ n: string }>(`SELECT count(*) n FROM love_likes WHERE from_user_id = $1 AND created_at > now() - interval '24 hours'`, [userId]);
  if (Number(today.rows[0].n) >= LIKES_PER_DAY) return { outcome: "limit" };
  const ins = await pool.query(
    `INSERT INTO love_likes (from_user_id, to_user_id, target_kind, target_ref, comment) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (from_user_id, to_user_id) DO NOTHING`,
    [userId, target.user_id, input.targetKind || "profile", input.targetRef || null, input.comment?.trim().slice(0, 200) || null],
  );
  if (!ins.rowCount) return { outcome: "already" };
  await pool.query(`DELETE FROM love_passes WHERE from_user_id = $1 AND to_user_id = $2`, [userId, target.user_id]);
  const back = await pool.query(`SELECT 1 FROM love_likes WHERE from_user_id = $1 AND to_user_id = $2`, [target.user_id, userId]);
  if (!back.rowCount) {
    // Anonymous: no actor, so the Signal feed never reveals who liked you.
    await createNotification({ recipientUserId: target.user_id, actorUserId: null, type: "love_like", metadata: { withComment: !!input.comment } }).catch(() => {});
    return { outcome: "liked", matched: false };
  }
  const [a, b] = [userId, target.user_id].sort();
  const m = await pool.query<{ id: string }>(
    `INSERT INTO love_matches (user_a, user_b) VALUES ($1, $2)
     ON CONFLICT (user_a, user_b) DO UPDATE SET user_a = EXCLUDED.user_a,
       a_revealed_at = CASE WHEN love_matches.unmatched_at IS NOT NULL THEN NULL ELSE love_matches.a_revealed_at END,
       b_revealed_at = CASE WHEN love_matches.unmatched_at IS NOT NULL THEN NULL ELSE love_matches.b_revealed_at END
     RETURNING id`,
    [a, b],
  );
  const matchId = m.rows[0].id;
  const conversationId = await createMatchConversation(userId, target.user_id);
  for (const [to, from] of [[target.user_id, userId], [userId, target.user_id]]) {
    await createNotification({ recipientUserId: to, actorUserId: from, type: "love_match", contentType: "love_match", contentId: matchId, metadata: { matchId, conversationId } }).catch(() => {});
  }
  return { outcome: "liked", matched: true, matchId, conversationId };
}

export async function pass(userId: string, publicId: string): Promise<boolean> {
  const target = await loadProfileByPublicId(publicId);
  if (!target || target.user_id === userId) return false;
  await pool.query(`INSERT INTO love_passes (from_user_id, to_user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [userId, target.user_id]);
  return true;
}

export interface LikeView { card: LoveCard; kind: string; targetRef: string | null; comment: string | null; likedAt: string }

/** People who liked you (not yet matched or passed by you), and the people you liked. */
export async function listLikes(userId: string): Promise<{ incoming: LikeView[]; outgoing: LikeView[] } | null> {
  const me = await loadProfile(userId);
  if (!me) return null;
  const inc = await pool.query<{ from_user_id: string; target_kind: string; target_ref: string | null; comment: string | null; created_at: string }>(
    `SELECT l.* FROM love_likes l
     WHERE l.to_user_id = $1
       AND NOT EXISTS (SELECT 1 FROM love_likes back WHERE back.from_user_id = $1 AND back.to_user_id = l.from_user_id)
       AND NOT EXISTS (SELECT 1 FROM love_passes p WHERE p.from_user_id = $1 AND p.to_user_id = l.from_user_id)
     ORDER BY l.created_at DESC LIMIT 100`,
    [userId],
  );
  const out = await pool.query<{ to_user_id: string; target_kind: string; target_ref: string | null; comment: string | null; created_at: string }>(
    `SELECT l.* FROM love_likes l
     WHERE l.from_user_id = $1
       AND NOT EXISTS (SELECT 1 FROM love_likes back WHERE back.from_user_id = l.to_user_id AND back.to_user_id = $1)
     ORDER BY l.created_at DESC LIMIT 100`,
    [userId],
  );
  const build = async (rows: { other: string; kind: string; ref: string | null; comment: string | null; at: string }[]) => {
    const profiles = rows.length ? (await pool.query<ProfileRow>(`${PROFILE_SELECT} WHERE lp.user_id = ANY($1)`, [rows.map((r) => r.other)])).rows : [];
    const visible: ProfileRow[] = [];
    for (const p of profiles) if (await canSee(me, p)) visible.push(p);
    const cards = await toCards(me, visible);
    const byPublic = new Map(visible.map((p, i) => [p.user_id, cards[i]]));
    return rows.filter((r) => byPublic.has(r.other)).map((r) => ({ card: byPublic.get(r.other)!, kind: r.kind, targetRef: r.ref, comment: r.comment, likedAt: r.at }));
  };
  return {
    incoming: await build(inc.rows.map((r) => ({ other: r.from_user_id, kind: r.target_kind, ref: r.target_ref, comment: r.comment, at: r.created_at }))),
    outgoing: await build(out.rows.map((r) => ({ other: r.to_user_id, kind: r.target_kind, ref: r.target_ref, comment: r.comment, at: r.created_at }))),
  };
}

export interface MatchView {
  matchId: string;
  matchedAt: string;
  conversationId: string;
  card: LoveCard;
  /**
   * Improvements round 9 (ORB-I10): the account (name, @username, photo)
   * shows only once both people chose to show it. Until then these are null
   * and the app shows the Love first name.
   */
  person: { userId: string; username: string | null; displayName: string | null; avatarUrl: string | null };
  reveal: { me: boolean; them: boolean };
  experiment: { id: string; status: string; invitedByMe: boolean } | null;
}

export async function listMatches(userId: string): Promise<MatchView[]> {
  const me = await loadProfile(userId);
  if (!me) return [];
  const m = await pool.query<{ id: string; user_a: string; user_b: string; created_at: string; a_revealed_at: string | null; b_revealed_at: string | null }>(
    `SELECT id, user_a, user_b, created_at, a_revealed_at, b_revealed_at FROM love_matches m
     WHERE m.unmatched_at IS NULL AND (m.user_a = $1 OR m.user_b = $1)
       AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = m.user_a AND b.blocked_id = m.user_b) OR (b.blocker_id = m.user_b AND b.blocked_id = m.user_a))
     ORDER BY created_at DESC`,
    [userId],
  );
  if (!m.rows.length) return [];
  const others = m.rows.map((r) => (r.user_a === userId ? r.user_b : r.user_a));
  const profiles = (await pool.query<ProfileRow>(`${PROFILE_SELECT} WHERE lp.user_id = ANY($1)`, [others])).rows;
  const cards = await toCards(me, profiles);
  const cardBy = new Map(profiles.map((p, i) => [p.user_id, cards[i]]));
  const users = await pool.query<{ user_id: string; username: string | null; display_name: string | null; avatar_url: string | null }>(
    `SELECT user_id, username, display_name, avatar_url FROM users WHERE user_id = ANY($1)`,
    [others],
  );
  const userBy = new Map(users.rows.map((u) => [u.user_id, u]));
  const exps = await pool.query<{ id: string; match_id: string; status: string; invited_by: string }>(
    `SELECT DISTINCT ON (match_id) id, match_id, status, invited_by FROM love_experiments WHERE match_id = ANY($1) ORDER BY match_id, created_at DESC`,
    [m.rows.map((r) => r.id)],
  );
  const expBy = new Map(exps.rows.map((e) => [e.match_id, e]));
  return m.rows
    .map((r) => {
      const other = r.user_a === userId ? r.user_b : r.user_a;
      const card = cardBy.get(other);
      if (!card) return null;
      const u = userBy.get(other);
      const e = expBy.get(r.id);
      const iAmA = r.user_a === userId;
      const reveal = { me: !!(iAmA ? r.a_revealed_at : r.b_revealed_at), them: !!(iAmA ? r.b_revealed_at : r.a_revealed_at) };
      const shown = reveal.me && reveal.them;
      return {
        matchId: r.id,
        matchedAt: r.created_at,
        conversationId: oneToOneConversationId(userId, other),
        card,
        person: {
          userId: other,
          username: shown ? u?.username ?? null : null,
          displayName: shown ? u?.display_name ?? null : null,
          avatarUrl: shown ? u?.avatar_url ?? null : null,
        },
        reveal,
        experiment: e ? { id: e.id, status: e.status, invitedByMe: e.invited_by === userId } : null,
      } as MatchView;
    })
    .filter((x): x is MatchView => !!x);
}

async function matchFor(userId: string, matchId: string): Promise<{ id: string; other: string; created_at: string } | null> {
  const r = await pool.query<{ id: string; user_a: string; user_b: string; created_at: string }>(
    `SELECT id, user_a, user_b, created_at FROM love_matches WHERE id = $1 AND unmatched_at IS NULL AND (user_a = $2 OR user_b = $2)`,
    [matchId, userId],
  );
  const row = r.rows[0];
  if (!row) return null;
  return { id: row.id, other: row.user_a === userId ? row.user_b : row.user_a, created_at: row.created_at };
}

/** ORB-I10: you choose to show your account to this match. Both must choose before either sees the other's. */
export async function revealToMatch(userId: string, matchId: string): Promise<boolean> {
  const r = await pool.query(
    `UPDATE love_matches
        SET a_revealed_at = CASE WHEN user_a = $2 THEN COALESCE(a_revealed_at, now()) ELSE a_revealed_at END,
            b_revealed_at = CASE WHEN user_b = $2 THEN COALESCE(b_revealed_at, now()) ELSE b_revealed_at END
      WHERE id = $1 AND unmatched_at IS NULL AND (user_a = $2 OR user_b = $2)`,
    [matchId, userId],
  );
  return (r.rowCount ?? 0) > 0;
}

/** Unmatch: the match ends for both; the chat made by the match is removed unless you already followed each other. */
export async function unmatch(userId: string, matchId: string): Promise<boolean> {
  const m = await matchFor(userId, matchId);
  if (!m) return false;
  await pool.query(`UPDATE love_matches SET unmatched_at = now(), unmatched_by = $2 WHERE id = $1`, [matchId, userId]);
  await pool.query(`UPDATE love_experiments SET status = 'ended', updated_at = now() WHERE match_id = $1 AND status IN ('invited', 'active', 'revealed')`, [matchId]);
  const mutual = await pool.query(
    `SELECT 1 FROM follows f1 JOIN follows f2 ON f2.follower_id = f1.followee_id AND f2.followee_id = f1.follower_id WHERE f1.follower_id = $1 AND f1.followee_id = $2`,
    [userId, m.other],
  );
  if (!mutual.rowCount) await pool.query(`DELETE FROM conversations WHERE conversation_id = $1`, [oneToOneConversationId(userId, m.other)]);
  return true;
}

export async function blockFromLove(userId: string, publicId: string): Promise<boolean> {
  const target = await loadProfileByPublicId(publicId);
  if (!target || target.user_id === userId) return false;
  await pool.query(`INSERT INTO blocked_users (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [userId, target.user_id]);
  const [a, b] = [userId, target.user_id].sort();
  const m = await pool.query<{ id: string }>(`SELECT id FROM love_matches WHERE user_a = $1 AND user_b = $2 AND unmatched_at IS NULL`, [a, b]);
  if (m.rows[0]) await unmatch(userId, m.rows[0].id);
  return true;
}

export async function reportFromLove(userId: string, publicId: string, reason: string, details: string | null, alsoBlock: boolean): Promise<boolean> {
  const target = await loadProfileByPublicId(publicId);
  if (!target || target.user_id === userId) return false;
  await pool.query(`INSERT INTO love_reports (reporter_user_id, reported_user_id, reason, details) VALUES ($1, $2, $3, $4)`, [userId, target.user_id, reason, details]);
  if (alsoBlock) await blockFromLove(userId, publicId);
  return true;
}

/** Delete everything you put into Love mode (reports you made are kept for safety). */
export async function deleteMyLoveData(userId: string): Promise<void> {
  const p = await loadProfile(userId);
  const matches = await pool.query<{ id: string }>(`SELECT id FROM love_matches WHERE (user_a = $1 OR user_b = $1) AND unmatched_at IS NULL`, [userId]);
  for (const m of matches.rows) await unmatch(userId, m.id);
  // Medium round 6 (ORB-B10): all-or-nothing, and the Love notifications go too.
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`DELETE FROM love_matches WHERE user_a = $1 OR user_b = $1`, [userId]);
    await client.query(`DELETE FROM love_likes WHERE from_user_id = $1 OR to_user_id = $1`, [userId]);
    await client.query(`DELETE FROM love_passes WHERE from_user_id = $1 OR to_user_id = $1`, [userId]);
    await client.query(`DELETE FROM love_answers WHERE user_id = $1`, [userId]);
    await client.query(`DELETE FROM love_profiles WHERE user_id = $1`, [userId]);
    await client.query(
      `DELETE FROM notifications WHERE type LIKE 'love\\_%' AND (recipient_user_id = $1 OR actor_user_id = $1)`,
      [userId],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  if (p) {
    const urls = [...(p.photos || []).map((ph) => ph.url), ...(p.video ? [p.video.url, ...(p.video.frames || [])] : [])];
    const failed: string[] = [];
    for (const u of urls) await deleteS3ObjectForMediaUrl(u).catch(() => { failed.push(u); });
    // Medium round 6 (ORB-B10): a file that couldn't be removed is logged so it can be cleaned up.
    if (failed.length) logWarn("Love data delete: some files could not be removed", { userId, count: failed.length });
  }
}

// ---------------------------------------------------------------- The Experiment

export interface ExperimentView {
  id: string;
  matchId: string;
  status: string;
  invitedByMe: boolean;
  steps: { mind: { me: boolean; them: boolean }; spark: { me: boolean; them: boolean }; game: { me: boolean; them: boolean } };
  myChoice: "continue" | "stop" | null;
  /** Only after both finished all three steps (status revealed/done). */
  reveal: null | {
    mind: { question: string; mine: string; theirs: string; same: boolean }[];
    mindAlignment: number;
    spark: { question: string; mine: string; theirs: string }[];
    game: { myCorrectGuesses: number; theirCorrectGuesses: number; total: number };
  };
  /** When finished: "both_continue" or "ended" (never says who chose what). */
  outcome: "both_continue" | "ended" | null;
}

type ExpRow = { id: string; match_id: string; invited_by: string; status: string; mind: Record<string, Record<string, string>>; spark: Record<string, Record<string, string>>; game: Record<string, { mine: Record<string, string>; guess: Record<string, string> }>; choices: Record<string, string> };

function expView(e: ExpRow, me: string, other: string): ExperimentView {
  const done = (o: object | undefined) => !!o && Object.keys(o).length > 0;
  const view: ExperimentView = {
    id: e.id,
    matchId: e.match_id,
    status: e.status,
    invitedByMe: e.invited_by === me,
    steps: {
      mind: { me: done(e.mind[me]), them: done(e.mind[other]) },
      spark: { me: done(e.spark[me]), them: done(e.spark[other]) },
      game: { me: done(e.game[me]), them: done(e.game[other]) },
    },
    myChoice: (e.choices[me] as "continue" | "stop") || null,
    reveal: null,
    outcome: e.status === "done" ? (e.choices[me] === "continue" && e.choices[other] === "continue" ? "both_continue" : "ended") : null,
  };
  if (e.status === "revealed" || e.status === "done") {
    const label = (qid: string, ans: string) => EXPERIMENT_MIND.find((q) => q.id === qid)?.options.find((o) => o.id === ans)?.label || "";
    const mind = EXPERIMENT_MIND.map((q) => ({ question: q.text, mine: label(q.id, e.mind[me]?.[q.id]), theirs: label(q.id, e.mind[other]?.[q.id]), same: e.mind[me]?.[q.id] === e.mind[other]?.[q.id] }));
    const g = (a: string, b: string) => EXPERIMENT_GAME.filter((p) => e.game[a]?.guess?.[p.id] && e.game[a].guess[p.id] === e.game[b]?.mine?.[p.id]).length;
    view.reveal = {
      mind,
      mindAlignment: Math.round((mind.filter((x) => x.same).length / mind.length) * 100),
      spark: EXPERIMENT_SPARK.map((q) => ({ question: q.text, mine: e.spark[me]?.[q.id] || "", theirs: e.spark[other]?.[q.id] || "" })),
      game: { myCorrectGuesses: g(me, other), theirCorrectGuesses: g(other, me), total: EXPERIMENT_GAME.length },
    };
  }
  return view;
}

async function loadExp(userId: string, expId: string): Promise<{ e: ExpRow; other: string } | null> {
  const r = await pool.query<ExpRow & { user_a: string; user_b: string; unmatched_at: string | null }>(
    `SELECT e.*, m.user_a, m.user_b, m.unmatched_at FROM love_experiments e JOIN love_matches m ON m.id = e.match_id
     WHERE e.id = $1 AND (m.user_a = $2 OR m.user_b = $2)`,
    [expId, userId],
  );
  const row = r.rows[0];
  if (!row) return null;
  return { e: row, other: row.user_a === userId ? row.user_b : row.user_a };
}

export async function inviteExperiment(userId: string, matchId: string): Promise<ExperimentView | "not_found" | "exists"> {
  const m = await matchFor(userId, matchId);
  if (!m) return "not_found";
  const existing = await pool.query(`SELECT 1 FROM love_experiments WHERE match_id = $1 AND status IN ('invited', 'active', 'revealed')`, [matchId]);
  if (existing.rowCount) return "exists";
  const r = await pool.query<ExpRow>(`INSERT INTO love_experiments (match_id, invited_by) VALUES ($1, $2) RETURNING *`, [matchId, userId]);
  await createNotification({ recipientUserId: m.other, actorUserId: userId, type: "love_experiment", contentType: "love_experiment", contentId: r.rows[0].id, metadata: { matchId, experimentId: r.rows[0].id } }).catch(() => {});
  return expView(r.rows[0], userId, m.other);
}

export async function respondExperiment(userId: string, expId: string, accept: boolean): Promise<ExperimentView | null> {
  const x = await loadExp(userId, expId);
  if (!x || x.e.invited_by === userId || x.e.status !== "invited") return null;
  const r = await pool.query<ExpRow>(`UPDATE love_experiments SET status = $2, updated_at = now() WHERE id = $1 RETURNING *`, [expId, accept ? "active" : "declined"]);
  return expView(r.rows[0], userId, x.other);
}

export async function getExperiment(userId: string, expId: string): Promise<ExperimentView | null> {
  const x = await loadExp(userId, expId);
  return x ? expView(x.e, userId, x.other) : null;
}

export async function submitExperimentStep(
  userId: string,
  expId: string,
  step: "mind" | "spark" | "game",
  data: Record<string, unknown>,
): Promise<ExperimentView | "not_found" | "not_active" | "invalid"> {
  const x = await loadExp(userId, expId);
  if (!x) return "not_found";
  if (x.e.status !== "active") return "not_active";
  let value: unknown;
  if (step === "mind") {
    const ans: Record<string, string> = {};
    for (const q of EXPERIMENT_MIND) {
      const a = (data as Record<string, string>)[q.id];
      if (!q.options.some((o) => o.id === a)) return "invalid";
      ans[q.id] = a;
    }
    value = ans;
  } else if (step === "spark") {
    const ans: Record<string, string> = {};
    for (const q of EXPERIMENT_SPARK) {
      const a = String((data as Record<string, string>)[q.id] || "").trim().slice(0, 140);
      if (!a) return "invalid";
      ans[q.id] = a;
    }
    value = ans;
  } else {
    const mine = (data.mine || {}) as Record<string, string>;
    const guess = (data.guess || {}) as Record<string, string>;
    for (const p of EXPERIMENT_GAME) {
      if (!["a", "b"].includes(mine[p.id]) || !["a", "b"].includes(guess[p.id])) return "invalid";
    }
    value = { mine: Object.fromEntries(EXPERIMENT_GAME.map((p) => [p.id, mine[p.id]])), guess: Object.fromEntries(EXPERIMENT_GAME.map((p) => [p.id, guess[p.id]])) };
  }
  const r = await pool.query<ExpRow>(
    `UPDATE love_experiments SET ${step} = jsonb_set(${step}, $2::text[], $3::jsonb), updated_at = now() WHERE id = $1 RETURNING *`,
    [expId, [userId], JSON.stringify(value)],
  );
  let e = r.rows[0];
  const all = (u: string) => [e.mind, e.spark, e.game].every((s) => s[u] && Object.keys(s[u]).length);
  if (all(userId) && all(x.other)) {
    e = (await pool.query<ExpRow>(`UPDATE love_experiments SET status = 'revealed', updated_at = now() WHERE id = $1 AND status = 'active' RETURNING *`, [expId])).rows[0] || e;
    if (e.status === "revealed") {
      for (const to of [userId, x.other]) {
        await createNotification({ recipientUserId: to, actorUserId: null, type: "love_experiment_reveal", contentType: "love_experiment", contentId: expId, metadata: { experimentId: expId } }).catch(() => {});
      }
    }
  }
  return expView(e, userId, x.other);
}

export async function chooseExperiment(userId: string, expId: string, choice: "continue" | "stop"): Promise<ExperimentView | null> {
  const x = await loadExp(userId, expId);
  if (!x || x.e.status !== "revealed") return null;
  let e = (await pool.query<ExpRow>(
    `UPDATE love_experiments SET choices = jsonb_set(choices, $2::text[], to_jsonb($3::text)), updated_at = now() WHERE id = $1 RETURNING *`,
    [expId, [userId], choice],
  )).rows[0];
  if (e.choices[userId] && e.choices[x.other]) {
    e = (await pool.query<ExpRow>(`UPDATE love_experiments SET status = 'done', updated_at = now() WHERE id = $1 RETURNING *`, [expId])).rows[0];
  }
  return expView(e, userId, x.other);
}
