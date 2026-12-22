// -----------------------------------------------------------------------------
// src/services/creatorGames/creatorGamesService.ts
//
// Creator round 4: creator-made games — make a game, upload a version (a
// zip with index.html), list your games. Every account can do this (every
// account is a creator). A version goes public only after review (round 6);
// until then nobody but the owner can see the game.
// -----------------------------------------------------------------------------

import { randomUUID } from "node:crypto";
import { pool } from "../../db/pool.js";
import { config } from "../../config.js";
import { readZip, ZipRejectedError } from "./zipReader.js";
import { contentTypeFor, deleteGameFiles, playUrlFor, putGameFile, versionPrefix } from "./gameFiles.js";
import { createNotification } from "../notificationsService.js";

export const GAME_CATEGORIES = ["casual", "puzzle", "action", "arcade", "racing", "sports", "strategy", "word", "quiz", "adventure", "kids", "other"] as const;
export type GameCategory = (typeof GAME_CATEGORIES)[number];
export type GameStatus = "draft" | "in_review" | "live" | "rejected" | "hidden";
export type VersionStatus = "in_review" | "approved" | "rejected" | "superseded";

export interface GameRow {
  game_id: string;
  owner_user_id: string;
  title: string;
  description: string;
  category: string;
  orientation: string;
  cover_url: string | null;
  status: GameStatus;
  live_version_id: string | null;
  review_note: string | null;
  plays_count: number;
  likes_count: number;
  reports_count: number;
  published_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface VersionRow {
  version_id: string;
  game_id: string;
  version_number: number;
  storage_prefix: string;
  entry_file: string;
  file_count: number;
  total_bytes: string | number;
  status: VersionStatus;
  review_note: string | null;
  reviewed_at: Date | null;
  created_at: Date;
}

export interface ClientVersion {
  versionId: string;
  versionNumber: number;
  status: VersionStatus;
  fileCount: number;
  totalBytes: number;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
  /** Owner (and reviewers) can open any version to test it. */
  playUrl: string;
}

export interface ClientGame {
  gameId: string;
  ownerUserId: string;
  title: string;
  description: string;
  category: string;
  orientation: string;
  coverUrl: string | null;
  status: GameStatus;
  reviewNote: string | null;
  plays: number;
  likes: number;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Present when the game is live: the address its live version opens from. */
  playUrl: string | null;
  isOwner: boolean;
  /** Creator round 8 — owner only: how many open reports the game has (never who). */
  reports?: number;
  /** Owner only: every version, newest first. */
  versions?: ClientVersion[];
}

export function toClientVersion(v: VersionRow): ClientVersion {
  return {
    versionId: v.version_id,
    versionNumber: v.version_number,
    status: v.status,
    fileCount: v.file_count,
    totalBytes: Number(v.total_bytes),
    reviewNote: v.review_note,
    reviewedAt: v.reviewed_at ? new Date(v.reviewed_at).toISOString() : null,
    createdAt: new Date(v.created_at).toISOString(),
    playUrl: playUrlFor(v.storage_prefix, v.entry_file),
  };
}

export function toClientGame(g: GameRow, viewerUserId: string, liveVersion: VersionRow | null, versions?: VersionRow[]): ClientGame {
  const isOwner = g.owner_user_id === viewerUserId;
  return {
    gameId: g.game_id,
    ownerUserId: g.owner_user_id,
    title: g.title,
    description: g.description,
    category: g.category,
    orientation: g.orientation,
    coverUrl: g.cover_url,
    status: g.status,
    reviewNote: isOwner ? g.review_note : null,
    plays: g.plays_count,
    likes: g.likes_count,
    publishedAt: g.published_at ? new Date(g.published_at).toISOString() : null,
    createdAt: new Date(g.created_at).toISOString(),
    updatedAt: new Date(g.updated_at).toISOString(),
    playUrl: g.status === "live" && liveVersion ? playUrlFor(liveVersion.storage_prefix, liveVersion.entry_file) : null,
    isOwner,
    ...(isOwner ? { reports: g.reports_count } : {}),
    ...(isOwner && versions ? { versions: versions.map(toClientVersion) } : {}),
  };
}

export type GameOutcome<T> = { outcome: "ok"; value: T } | { outcome: "not_found" } | { outcome: "invalid"; reason: string } | { outcome: "limit"; reason: string };

export interface CreateGameInput { title: string; description?: string; category?: GameCategory; orientation?: "any" | "portrait" | "landscape"; coverUrl?: string | null }
export type UpdateGameInput = Partial<CreateGameInput>;

async function getVersion(versionId: string | null): Promise<VersionRow | null> {
  if (!versionId) return null;
  const r = await pool.query<VersionRow>(`SELECT * FROM creator_game_versions WHERE version_id = $1`, [versionId]);
  return r.rows[0] ?? null;
}

async function listVersions(gameId: string): Promise<VersionRow[]> {
  const r = await pool.query<VersionRow>(`SELECT * FROM creator_game_versions WHERE game_id = $1 ORDER BY version_number DESC`, [gameId]);
  return r.rows;
}

export async function getGameRow(gameId: string): Promise<GameRow | null> {
  const r = await pool.query<GameRow>(`SELECT * FROM creator_games WHERE game_id = $1`, [gameId]);
  return r.rows[0] ?? null;
}

export async function createGame(ownerUserId: string, input: CreateGameInput): Promise<GameOutcome<ClientGame>> {
  const count = await pool.query<{ n: string }>(`SELECT count(*) AS n FROM creator_games WHERE owner_user_id = $1`, [ownerUserId]);
  if (Number(count.rows[0].n) >= config.creatorGames.maxGamesPerUser) {
    return { outcome: "limit", reason: `You can have up to ${config.creatorGames.maxGamesPerUser} games. Delete one to make another.` };
  }
  const r = await pool.query<GameRow>(
    `INSERT INTO creator_games (owner_user_id, title, description, category, orientation, cover_url)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [ownerUserId, input.title, input.description ?? "", input.category ?? "casual", input.orientation ?? "any", input.coverUrl ?? null],
  );
  return { outcome: "ok", value: toClientGame(r.rows[0], ownerUserId, null, []) };
}

export async function updateGame(ownerUserId: string, gameId: string, patch: UpdateGameInput): Promise<GameOutcome<ClientGame>> {
  const r = await pool.query<GameRow>(
    `UPDATE creator_games SET
        title = COALESCE($3, title),
        description = COALESCE($4, description),
        category = COALESCE($5, category),
        orientation = COALESCE($6, orientation),
        cover_url = CASE WHEN $7::boolean THEN $8 ELSE cover_url END,
        updated_at = now()
      WHERE game_id = $1 AND owner_user_id = $2 RETURNING *`,
    [gameId, ownerUserId, patch.title ?? null, patch.description ?? null, patch.category ?? null, patch.orientation ?? null, patch.coverUrl !== undefined, patch.coverUrl ?? null],
  );
  const g = r.rows[0];
  if (!g) return { outcome: "not_found" };
  return { outcome: "ok", value: toClientGame(g, ownerUserId, await getVersion(g.live_version_id), await listVersions(gameId)) };
}

export async function deleteGame(ownerUserId: string, gameId: string): Promise<GameOutcome<null>> {
  const r = await pool.query(`DELETE FROM creator_games WHERE game_id = $1 AND owner_user_id = $2 RETURNING game_id`, [gameId, ownerUserId]);
  if (r.rowCount === 0) return { outcome: "not_found" };
  await deleteGameFiles(`creator-games/${gameId}/`);
  return { outcome: "ok", value: null };
}

export async function listMyGames(ownerUserId: string): Promise<ClientGame[]> {
  const games = await pool.query<GameRow>(`SELECT * FROM creator_games WHERE owner_user_id = $1 ORDER BY updated_at DESC`, [ownerUserId]);
  const out: ClientGame[] = [];
  for (const g of games.rows) {
    const versions = await listVersions(g.game_id);
    out.push(toClientGame(g, ownerUserId, versions.find((v) => v.version_id === g.live_version_id) ?? null, versions));
  }
  return out;
}

/** The owner sees their game in any state; everyone else only a live one. */
export async function getGameForViewer(viewerUserId: string, gameId: string): Promise<ClientGame | null> {
  const g = await getGameRow(gameId);
  if (!g) return null;
  const isOwner = g.owner_user_id === viewerUserId;
  if (!isOwner && g.status !== "live") return null;
  const live = await getVersion(g.live_version_id);
  return toClientGame(g, viewerUserId, live, isOwner ? await listVersions(gameId) : undefined);
}

/**
 * Upload a new version from a zip. Checks every file, stores them, and
 * sends the version for review. An older version still waiting for review
 * is replaced (and its files removed). A live game stays live on its
 * current version until the new one is approved.
 */
export async function uploadVersion(ownerUserId: string, gameId: string, zip: Buffer): Promise<GameOutcome<ClientVersion>> {
  const g = await getGameRow(gameId);
  if (!g || g.owner_user_id !== ownerUserId) return { outcome: "not_found" };
  if (zip.length === 0) return { outcome: "invalid", reason: "Choose a zip file with your game." };
  if (zip.length > config.creatorGames.maxZipBytes) {
    return { outcome: "invalid", reason: `The zip can be up to ${Math.floor(config.creatorGames.maxZipBytes / (1024 * 1024))} MB.` };
  }

  let files;
  try {
    files = readZip(zip, { maxFiles: config.creatorGames.maxFiles, maxUnzippedBytes: config.creatorGames.maxUnzippedBytes });
  } catch (err) {
    if (err instanceof ZipRejectedError) return { outcome: "invalid", reason: err.message };
    throw err;
  }
  if (files.length === 0) return { outcome: "invalid", reason: "The zip is empty." };
  if (!files.some((f) => f.path === "index.html")) {
    return { outcome: "invalid", reason: "Put an index.html at the top of the zip. That's the page the game starts from." };
  }
  const bad = files.find((f) => contentTypeFor(f.path) === null);
  if (bad) return { outcome: "invalid", reason: `This kind of file isn't allowed in a game: ${bad.path.slice(0, 80)}` };

  const versionId = randomUUID();
  const prefix = versionPrefix(gameId, versionId);
  const totalBytes = files.reduce((n, f) => n + f.data.length, 0);
  try {
    for (const f of files) await putGameFile(prefix + f.path, f.data, contentTypeFor(f.path)!);
  } catch (err) {
    await deleteGameFiles(prefix);
    throw err;
  }

  const client = await pool.connect();
  let version: VersionRow;
  let replacedPrefixes: string[] = [];
  try {
    await client.query("BEGIN");
    // Lock the game row so two uploads can't take the same version number.
    await client.query(`SELECT game_id FROM creator_games WHERE game_id = $1 FOR UPDATE`, [gameId]);
    const old = await client.query<{ storage_prefix: string }>(
      `UPDATE creator_game_versions SET status = 'superseded' WHERE game_id = $1 AND status = 'in_review' RETURNING storage_prefix`,
      [gameId],
    );
    replacedPrefixes = old.rows.map((r) => r.storage_prefix);
    const next = await client.query<{ n: number }>(`SELECT COALESCE(MAX(version_number), 0) + 1 AS n FROM creator_game_versions WHERE game_id = $1`, [gameId]);
    const ins = await client.query<VersionRow>(
      `INSERT INTO creator_game_versions (version_id, game_id, version_number, storage_prefix, entry_file, file_count, total_bytes, status)
       VALUES ($1, $2, $3, $4, 'index.html', $5, $6, 'in_review') RETURNING *`,
      [versionId, gameId, next.rows[0].n, prefix, files.length, totalBytes],
    );
    version = ins.rows[0];
    await client.query(
      `UPDATE creator_games SET status = CASE WHEN status = 'live' THEN 'live' ELSE 'in_review' END, review_note = NULL, updated_at = now() WHERE game_id = $1`,
      [gameId],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    await deleteGameFiles(prefix);
    throw err;
  } finally {
    client.release();
  }
  for (const p of replacedPrefixes) await deleteGameFiles(p);
  return { outcome: "ok", value: toClientVersion(version) };
}

// -----------------------------------------------------------------------------
// Creator round 5: plays and scores.
//
// A play is counted when someone other than the owner opens a live game
// (at most once per person per game every PLAY_COUNT_WINDOW_MINUTES, so
// reloading doesn't pad the number). The game itself reports scores
// through the Skrim games script (postMessage to the app), so scores can't
// be trusted: they only feed that game's own leaderboard and never earn
// coins or Pulse Score.
// -----------------------------------------------------------------------------

const PLAY_COUNT_WINDOW_MINUTES = 30;
export const MAX_REPORTED_SCORE = 1_000_000_000;

export interface PlayStart { playId: string; counted: boolean; testMode: boolean }

/** Opening a game: live for everyone, any state for its owner (test mode, never counted). */
export async function startPlay(userId: string, gameId: string): Promise<GameOutcome<PlayStart>> {
  const g = await getGameRow(gameId);
  if (!g) return { outcome: "not_found" };
  const isOwner = g.owner_user_id === userId;
  if (!isOwner && g.status !== "live") return { outcome: "not_found" };
  const recent = await pool.query(
    `SELECT 1 FROM creator_game_plays WHERE game_id = $1 AND user_id = $2 AND started_at > now() - make_interval(mins => $3) LIMIT 1`,
    [gameId, userId, PLAY_COUNT_WINDOW_MINUTES],
  );
  const ins = await pool.query<{ play_id: string }>(`INSERT INTO creator_game_plays (game_id, user_id) VALUES ($1, $2) RETURNING play_id`, [gameId, userId]);
  const counted = !isOwner && g.status === "live" && recent.rowCount === 0;
  if (counted) await pool.query(`UPDATE creator_games SET plays_count = plays_count + 1 WHERE game_id = $1`, [gameId]);
  return { outcome: "ok", value: { playId: ins.rows[0].play_id, counted, testMode: g.status !== "live" } };
}

export interface PlayEnd { bestScore: number | null; newBest: boolean }

/** Ending a play, with the score the game reported (if any). One end per play. */
export async function endPlay(userId: string, playId: string, score: number | null): Promise<GameOutcome<PlayEnd>> {
  const r = await pool.query<{ game_id: string }>(
    `UPDATE creator_game_plays SET ended_at = now(), score = $3
      WHERE play_id = $1 AND user_id = $2 AND ended_at IS NULL RETURNING game_id`,
    [playId, userId, score],
  );
  const play = r.rows[0];
  if (!play) return { outcome: "not_found" };
  const g = await getGameRow(play.game_id);
  // Scores count only on a live game, and never the owner's own.
  if (score === null || !g || g.status !== "live" || g.owner_user_id === userId) {
    return { outcome: "ok", value: { bestScore: null, newBest: false } };
  }
  const before = await pool.query<{ best_score: number }>(`SELECT best_score FROM creator_game_scores WHERE game_id = $1 AND user_id = $2`, [play.game_id, userId]);
  const up = await pool.query<{ best_score: number }>(
    `INSERT INTO creator_game_scores (game_id, user_id, best_score) VALUES ($1, $2, $3)
     ON CONFLICT (game_id, user_id) DO UPDATE SET
       best_score = GREATEST(creator_game_scores.best_score, EXCLUDED.best_score),
       updated_at = CASE WHEN EXCLUDED.best_score > creator_game_scores.best_score THEN now() ELSE creator_game_scores.updated_at END
     RETURNING best_score`,
    [play.game_id, userId, score],
  );
  const best = up.rows[0].best_score;
  const prev = before.rows[0]?.best_score;
  return { outcome: "ok", value: { bestScore: best, newBest: prev === undefined || best > prev } };
}

// -----------------------------------------------------------------------------
// Creator round 6: review and reports.
//
// Reviewers are CREATOR_GAMES_REVIEWER_USER_IDS, or ADMIN_USER_IDS when that
// is empty. A version goes public only when a reviewer approves it. Anyone
// can report a live game (once each); after CREATOR_GAMES_HIDE_AFTER_REPORTS
// reports it is hidden until a reviewer checks it. The owner is told about
// every decision in Signal.
// -----------------------------------------------------------------------------


export const REPORT_REASONS = ["not_working", "scary_or_violent", "sexual", "hate_or_bullying", "scam_or_ads", "copied", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export function isGameReviewer(userId: string): boolean {
  const list = config.creatorGames.reviewerUserIds.length > 0 ? config.creatorGames.reviewerUserIds : config.adminUserIds;
  return list.includes(userId);
}

async function tellOwner(game: GameRow, decision: "approved" | "rejected" | "hidden" | "unhidden", note: string | null): Promise<void> {
  await createNotification({
    recipientUserId: game.owner_user_id,
    actorUserId: null,
    type: "creator_game_review",
    metadata: { gameId: game.game_id, title: game.title, decision, note },
  }).catch(() => null);
}

export interface ReviewQueueItem {
  game: ClientGame;
  version: ClientVersion;
}
export interface ReportedGameItem {
  game: ClientGame;
  reports: number;
}

export async function listReviewQueue(reviewerUserId: string): Promise<{ waiting: ReviewQueueItem[]; reported: ReportedGameItem[] }> {
  const waiting = await pool.query<VersionRow & { g_owner: string }>(
    `SELECT v.* FROM creator_game_versions v JOIN creator_games g ON g.game_id = v.game_id
      WHERE v.status = 'in_review' ORDER BY v.created_at ASC LIMIT 100`,
  );
  const items: ReviewQueueItem[] = [];
  for (const v of waiting.rows) {
    const g = await getGameRow(v.game_id);
    if (!g) continue;
    items.push({ game: toClientGame(g, reviewerUserId, await getVersion(g.live_version_id)), version: toClientVersion(v) });
  }
  const reported = await pool.query<GameRow>(
    `SELECT * FROM creator_games WHERE reports_count > 0 AND status IN ('live','hidden') ORDER BY reports_count DESC, updated_at DESC LIMIT 100`,
  );
  const rep: ReportedGameItem[] = [];
  for (const g of reported.rows) {
    rep.push({ game: toClientGame(g, reviewerUserId, await getVersion(g.live_version_id)), reports: g.reports_count });
  }
  return { waiting: items, reported: rep };
}

export async function approveVersion(reviewerUserId: string, versionId: string, note: string | null): Promise<GameOutcome<ClientGame>> {
  const client = await pool.connect();
  let game: GameRow | undefined;
  try {
    await client.query("BEGIN");
    const v = await client.query<VersionRow>(
      `UPDATE creator_game_versions SET status = 'approved', review_note = $2, reviewed_by = $3, reviewed_at = now()
        WHERE version_id = $1 AND status = 'in_review' RETURNING *`,
      [versionId, note, reviewerUserId],
    );
    if (!v.rows[0]) { await client.query("ROLLBACK"); return { outcome: "not_found" }; }
    const g = await client.query<GameRow>(
      `UPDATE creator_games SET status = 'live', live_version_id = $2, review_note = NULL,
          published_at = COALESCE(published_at, now()), updated_at = now()
        WHERE game_id = $1 RETURNING *`,
      [v.rows[0].game_id, versionId],
    );
    game = g.rows[0];
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  if (!game) return { outcome: "not_found" };
  await tellOwner(game, "approved", note);
  return { outcome: "ok", value: toClientGame(game, reviewerUserId, await getVersion(game.live_version_id)) };
}

export async function rejectVersion(reviewerUserId: string, versionId: string, note: string): Promise<GameOutcome<ClientGame>> {
  const v = await pool.query<VersionRow>(
    `UPDATE creator_game_versions SET status = 'rejected', review_note = $2, reviewed_by = $3, reviewed_at = now()
      WHERE version_id = $1 AND status = 'in_review' RETURNING *`,
    [versionId, note, reviewerUserId],
  );
  if (!v.rows[0]) return { outcome: "not_found" };
  // A game that's already live stays live on its approved version.
  const g = await pool.query<GameRow>(
    `UPDATE creator_games SET status = CASE WHEN status = 'live' THEN 'live' WHEN status = 'hidden' THEN 'hidden' ELSE 'rejected' END,
        review_note = $2, updated_at = now()
      WHERE game_id = $1 RETURNING *`,
    [v.rows[0].game_id, note],
  );
  const game = g.rows[0];
  await tellOwner(game, "rejected", note);
  return { outcome: "ok", value: toClientGame(game, reviewerUserId, await getVersion(game.live_version_id)) };
}

export async function hideGame(reviewerUserId: string, gameId: string, note: string): Promise<GameOutcome<ClientGame>> {
  const g = await pool.query<GameRow>(
    `UPDATE creator_games SET status = 'hidden', review_note = $2, updated_at = now() WHERE game_id = $1 AND status <> 'hidden' RETURNING *`,
    [gameId, note],
  );
  const game = g.rows[0];
  if (!game) return { outcome: "not_found" };
  await tellOwner(game, "hidden", note);
  return { outcome: "ok", value: toClientGame(game, reviewerUserId, await getVersion(game.live_version_id)) };
}

/** Puts a hidden game back (live if it has an approved version) and clears its reports. */
export async function unhideGame(reviewerUserId: string, gameId: string): Promise<GameOutcome<ClientGame>> {
  const g = await pool.query<GameRow>(
    `UPDATE creator_games SET status = CASE WHEN live_version_id IS NOT NULL THEN 'live'
          WHEN EXISTS (SELECT 1 FROM creator_game_versions v WHERE v.game_id = creator_games.game_id AND v.status = 'in_review') THEN 'in_review'
          ELSE 'draft' END,
        review_note = NULL, reports_count = 0, updated_at = now()
      WHERE game_id = $1 AND (status = 'hidden' OR reports_count > 0) RETURNING *`,
    [gameId],
  );
  const game = g.rows[0];
  if (!game) return { outcome: "not_found" };
  await pool.query(`DELETE FROM creator_game_reports WHERE game_id = $1`, [gameId]);
  await tellOwner(game, "unhidden", null);
  return { outcome: "ok", value: toClientGame(game, reviewerUserId, await getVersion(game.live_version_id)) };
}

export interface GameReport { reason: ReportReason; details: string | null; createdAt: string }

/** Reasons only, for reviewers — never who reported. */
export async function listGameReports(gameId: string): Promise<GameReport[]> {
  const r = await pool.query<{ reason: ReportReason; details: string | null; created_at: Date }>(
    `SELECT reason, details, created_at FROM creator_game_reports WHERE game_id = $1 ORDER BY created_at DESC LIMIT 200`,
    [gameId],
  );
  return r.rows.map((x) => ({ reason: x.reason, details: x.details, createdAt: new Date(x.created_at).toISOString() }));
}

export type ReportOutcome = { outcome: "reported"; hidden: boolean } | { outcome: "already_reported" } | { outcome: "own_game" } | { outcome: "not_found" };

export async function reportGame(userId: string, gameId: string, reason: ReportReason, details: string | null): Promise<ReportOutcome> {
  const g = await getGameRow(gameId);
  if (!g || g.status !== "live") return { outcome: "not_found" };
  if (g.owner_user_id === userId) return { outcome: "own_game" };
  const ins = await pool.query(
    `INSERT INTO creator_game_reports (game_id, reporter_user_id, reason, details) VALUES ($1, $2, $3, $4)
     ON CONFLICT (game_id, reporter_user_id) DO NOTHING RETURNING report_id`,
    [gameId, userId, reason, details],
  );
  if (ins.rowCount === 0) return { outcome: "already_reported" };
  const up = await pool.query<GameRow>(
    `UPDATE creator_games SET reports_count = reports_count + 1,
        status = CASE WHEN status = 'live' AND reports_count + 1 >= $2 THEN 'hidden' ELSE status END,
        review_note = CASE WHEN status = 'live' AND reports_count + 1 >= $2 THEN 'Hidden after reports. It will be checked again.' ELSE review_note END,
        updated_at = now()
      WHERE game_id = $1 RETURNING *`,
    [gameId, config.creatorGames.hideAfterReports],
  );
  const after = up.rows[0];
  const hidden = after.status === "hidden" && g.status === "live";
  if (hidden) await tellOwner(after, "hidden", after.review_note);
  return { outcome: "reported", hidden };
}

// -----------------------------------------------------------------------------
// Creator round 7: creator games in Discover — the list, who made each
// game, likes, and each game's own leaderboard. Only live games show, and
// never games from someone you've blocked (or who blocked you).
// -----------------------------------------------------------------------------

export interface CreatorInfo { username: string | null; displayName: string | null; avatarUrl: string | null }
export interface DiscoverGame extends ClientGame { creator: CreatorInfo; likedByMe: boolean }

const NOT_BLOCKED_SQL = `NOT EXISTS (
  SELECT 1 FROM blocked_users b
   WHERE (b.blocker_id = $1 AND b.blocked_id = g.owner_user_id) OR (b.blocker_id = g.owner_user_id AND b.blocked_id = $1))`;

type ListRow = GameRow & { username: string | null; display_name: string | null; avatar_url: string | null; liked: boolean; v_prefix: string | null; v_entry: string | null };

function toDiscoverGame(r: ListRow, viewerUserId: string): DiscoverGame {
  const live = r.v_prefix ? ({ storage_prefix: r.v_prefix, entry_file: r.v_entry ?? "index.html" } as VersionRow) : null;
  return {
    ...toClientGame(r, viewerUserId, live),
    creator: { username: r.username, displayName: r.display_name, avatarUrl: r.avatar_url },
    likedByMe: r.liked === true,
  };
}

export interface ListLiveGamesInput { sort: "popular" | "new"; category?: string; q?: string; limit: number; offset: number }

export async function listLiveGames(viewerUserId: string, input: ListLiveGamesInput): Promise<DiscoverGame[]> {
  const params: unknown[] = [viewerUserId];
  const where = [`g.status = 'live'`, `g.live_version_id IS NOT NULL`, NOT_BLOCKED_SQL];
  if (input.category) { params.push(input.category); where.push(`g.category = $${params.length}`); }
  if (input.q) { params.push(`%${input.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`); where.push(`(g.title ILIKE $${params.length} OR g.description ILIKE $${params.length})`); }
  params.push(input.limit, input.offset);
  const order = input.sort === "new" ? "g.published_at DESC NULLS LAST" : "(g.likes_count * 5 + g.plays_count) DESC, g.published_at DESC NULLS LAST";
  const r = await pool.query<ListRow>(
    `SELECT g.*, u.username, u.display_name, u.avatar_url, v.storage_prefix AS v_prefix, v.entry_file AS v_entry,
            EXISTS (SELECT 1 FROM creator_game_likes l WHERE l.game_id = g.game_id AND l.user_id = $1) AS liked
       FROM creator_games g
       JOIN creator_game_versions v ON v.version_id = g.live_version_id
       LEFT JOIN users u ON u.user_id = g.owner_user_id
      WHERE ${where.join(" AND ")}
      ORDER BY ${order}
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return r.rows.map((row) => toDiscoverGame(row, viewerUserId));
}

/** A game's page: like getGameForViewer, plus who made it and your like; blocked either way → not found. */
export async function getGamePage(viewerUserId: string, gameId: string): Promise<DiscoverGame | null> {
  const base = await getGameForViewer(viewerUserId, gameId);
  if (!base) return null;
  const r = await pool.query<{ username: string | null; display_name: string | null; avatar_url: string | null; liked: boolean; blocked: boolean }>(
    `SELECT u.username, u.display_name, u.avatar_url,
            EXISTS (SELECT 1 FROM creator_game_likes l WHERE l.game_id = $2 AND l.user_id = $1) AS liked,
            EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = $1 AND b.blocked_id = $3) OR (b.blocker_id = $3 AND b.blocked_id = $1)) AS blocked
       FROM (SELECT 1) one LEFT JOIN users u ON u.user_id = $3`,
    [viewerUserId, gameId, base.ownerUserId],
  );
  const row = r.rows[0];
  if (!base.isOwner && row?.blocked) return null;
  return {
    ...base,
    creator: { username: row?.username ?? null, displayName: row?.display_name ?? null, avatarUrl: row?.avatar_url ?? null },
    likedByMe: row?.liked === true,
  };
}

export async function setGameLike(userId: string, gameId: string, liked: boolean): Promise<GameOutcome<{ likes: number; likedByMe: boolean }>> {
  const g = await getGameRow(gameId);
  if (!g || g.status !== "live") return { outcome: "not_found" };
  if (liked) {
    const ins = await pool.query(`INSERT INTO creator_game_likes (game_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING game_id`, [gameId, userId]);
    if ((ins.rowCount ?? 0) > 0) await pool.query(`UPDATE creator_games SET likes_count = likes_count + 1 WHERE game_id = $1`, [gameId]);
  } else {
    const del = await pool.query(`DELETE FROM creator_game_likes WHERE game_id = $1 AND user_id = $2 RETURNING game_id`, [gameId, userId]);
    if ((del.rowCount ?? 0) > 0) await pool.query(`UPDATE creator_games SET likes_count = GREATEST(0, likes_count - 1) WHERE game_id = $1`, [gameId]);
  }
  const after = await pool.query<{ likes_count: number }>(`SELECT likes_count FROM creator_games WHERE game_id = $1`, [gameId]);
  return { outcome: "ok", value: { likes: after.rows[0]?.likes_count ?? 0, likedByMe: liked } };
}

export interface LeaderboardEntry { rank: number; username: string | null; displayName: string | null; avatarUrl: string | null; score: number; isMe: boolean }
export interface GameLeaderboard { entries: LeaderboardEntry[]; me: { rank: number; score: number } | null }

/** Top scores on a live game (as the game reported them — unverified, no coins). */
export async function getGameLeaderboard(viewerUserId: string, gameId: string, limit: number): Promise<GameOutcome<GameLeaderboard>> {
  const g = await getGameRow(gameId);
  if (!g || (g.status !== "live" && g.owner_user_id !== viewerUserId)) return { outcome: "not_found" };
  const top = await pool.query<{ user_id: string; best_score: number; username: string | null; display_name: string | null; avatar_url: string | null; rank: string }>(
    `SELECT s.user_id, s.best_score, u.username, u.display_name, u.avatar_url,
            RANK() OVER (ORDER BY s.best_score DESC) AS rank
       FROM creator_game_scores s LEFT JOIN users u ON u.user_id = s.user_id
      WHERE s.game_id = $1
      ORDER BY s.best_score DESC, s.updated_at ASC
      LIMIT $2`,
    [gameId, limit],
  );
  const mine = await pool.query<{ best_score: number; rank: string }>(
    `SELECT best_score, (SELECT count(*) + 1 FROM creator_game_scores o WHERE o.game_id = $1 AND o.best_score > s.best_score) AS rank
       FROM creator_game_scores s WHERE s.game_id = $1 AND s.user_id = $2`,
    [gameId, viewerUserId],
  );
  return {
    outcome: "ok",
    value: {
      entries: top.rows.map((r) => ({
        rank: Number(r.rank), username: r.username, displayName: r.display_name, avatarUrl: r.avatar_url, score: r.best_score, isMe: r.user_id === viewerUserId,
      })),
      me: mine.rows[0] ? { rank: Number(mine.rows[0].rank), score: mine.rows[0].best_score } : null,
    },
  };
}
