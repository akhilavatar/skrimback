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
import { autoCheckEnabled, checkGameVersion } from "./gameCheck.js";
import { isAdult } from "../truthdarePartyService.js";

/**
 * Kinds of creator game (Jan 2027): the same as Discover's Games filters
 * (Indian, Classic, Social, Couples, Puzzle). Older kinds were moved by
 * migration 1747900000000: puzzle, word and quiz to puzzle, the rest to classic.
 */
export const GAME_CATEGORIES = ["indian", "classic", "social", "puzzle", "couples"] as const;
export const DEFAULT_GAME_CATEGORY = "classic";
export type GameCategory = (typeof GAME_CATEGORIES)[number];

// Couples games round 1: how many people a game is for (creator_games.two_player).
export const TWO_PLAYER_MODES = ["none", "same_phone", "online", "both"] as const;
export type TwoPlayerMode = (typeof TWO_PLAYER_MODES)[number];

/**
 * Couples games (round 1). category = 'couples' puts a game in the Couples
 * tab under Games, and only there (Discover's general list leaves them out).
 * Only accounts that are 18+ by their date of birth see or open them (the
 * same check as Truth or Dare's Couples pack). Every version waits for a
 * reviewer while CREATOR_GAMES_COUPLES_ALWAYS_REVIEW is on (the default).
 */
export const COUPLES_CATEGORY = "couples";
export const COUPLES_REVIEW_NOTE = "Couples games are always checked by a reviewer before they go live.";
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
  /** Couples round 1 (older rows before the migration read as undefined → "none"). */
  two_player?: TwoPlayerMode;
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
  /** Round 9: what the automatic check found (null when it was off). */
  check_result?: "clean" | "unsure" | null;
  check_note?: string | null;
  /** Round 10: cover.png / cover.jpg at the top of the zip (null = none). */
  cover_file?: string | null;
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
  /** Round 9: "clean" went live automatically; "unsure" waits for a reviewer, and checkNote says why. */
  checkResult: "clean" | "unsure" | null;
  checkNote: string | null;
  /** Round 10: this version's cover picture, from cover.png / cover.jpg in its zip. */
  coverUrl: string | null;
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
  /** Couples round 1: none · same_phone · online · both. */
  twoPlayer: TwoPlayerMode;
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
    checkResult: v.check_result ?? null,
    checkNote: v.check_note ?? null,
    coverUrl: v.cover_file ? playUrlFor(v.storage_prefix, v.cover_file) : null,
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
    // Round 10: the picture comes from cover.png / cover.jpg in the live
    // version's zip, which the automatic check has seen. The old cover_url
    // web link isn't shown (it would load an unchecked outside picture).
    coverUrl: liveVersion?.cover_file ? playUrlFor(liveVersion.storage_prefix, liveVersion.cover_file) : null,
    status: g.status,
    twoPlayer: g.two_player ?? "none",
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

export interface CreateGameInput { title: string; description?: string; category?: GameCategory; orientation?: "any" | "portrait" | "landscape"; coverUrl?: string | null; twoPlayer?: TwoPlayerMode }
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

/** Couples round 1: a Couples game is only for 18+ accounts (its owner and reviewers can always open it). */
export async function canSeeCouplesGame(viewerUserId: string, g: Pick<GameRow, "category" | "owner_user_id">): Promise<boolean> {
  if (g.category !== COUPLES_CATEGORY) return true;
  if (g.owner_user_id === viewerUserId || isGameReviewer(viewerUserId)) return true;
  return isAdult(viewerUserId);
}

// Round 9: a creator whose games were removed after reports several times
// can't add games for a while.
export async function uploadPauseUntil(ownerUserId: string): Promise<Date | null> {
  const r = await pool.query<{ n: string; last: Date | null }>(
    `SELECT count(*) AS n, max(removed_at) AS last FROM creator_game_removals WHERE owner_user_id = $1`,
    [ownerUserId],
  );
  const n = Number(r.rows[0]?.n ?? 0);
  const last = r.rows[0]?.last;
  if (n < config.creatorGames.strikesForPause || !last) return null;
  const until = new Date(new Date(last).getTime() + config.creatorGames.pauseDays * 24 * 60 * 60 * 1000);
  return until.getTime() > Date.now() ? until : null;
}

function pauseReason(until: Date): string {
  const day = until.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
  return `You can't add games until ${day}, because ${config.creatorGames.strikesForPause} or more of your games were removed after player reports.`;
}

export async function createGame(ownerUserId: string, input: CreateGameInput): Promise<GameOutcome<ClientGame>> {
  const pausedUntil = await uploadPauseUntil(ownerUserId);
  if (pausedUntil) return { outcome: "limit", reason: pauseReason(pausedUntil) };
  const count = await pool.query<{ n: string }>(`SELECT count(*) AS n FROM creator_games WHERE owner_user_id = $1`, [ownerUserId]);
  if (Number(count.rows[0].n) >= config.creatorGames.maxGamesPerUser) {
    return { outcome: "limit", reason: `You can have up to ${config.creatorGames.maxGamesPerUser} games. Delete one to make another.` };
  }
  const r = await pool.query<GameRow>(
    `INSERT INTO creator_games (owner_user_id, title, description, category, orientation, cover_url, two_player)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [ownerUserId, input.title, input.description ?? "", input.category ?? DEFAULT_GAME_CATEGORY, input.orientation ?? "any", input.coverUrl ?? null, input.twoPlayer ?? "none"],
  );
  return { outcome: "ok", value: toClientGame(r.rows[0], ownerUserId, null, []) };
}

export async function updateGame(ownerUserId: string, gameId: string, patch: UpdateGameInput): Promise<GameOutcome<ClientGame>> {
  // Couples round 1: a game people can already play can't move into Couples,
  // because Couples games are checked by a reviewer before they go live.
  if (patch.category === COUPLES_CATEGORY) {
    const current = await getGameRow(gameId);
    if (!current || current.owner_user_id !== ownerUserId) return { outcome: "not_found" };
    if (current.category !== COUPLES_CATEGORY && (current.status === "live" || current.status === "hidden" || current.live_version_id)) {
      return { outcome: "invalid", reason: "A game that's already live can't move into Couples. Make a new Couples game, so a reviewer can check it first." };
    }
  }
  const r = await pool.query<GameRow>(
    `UPDATE creator_games SET
        title = COALESCE($3, title),
        description = COALESCE($4, description),
        category = COALESCE($5, category),
        orientation = COALESCE($6, orientation),
        cover_url = CASE WHEN $7::boolean THEN $8 ELSE cover_url END,
        two_player = COALESCE($9, two_player),
        updated_at = now()
      WHERE game_id = $1 AND owner_user_id = $2 RETURNING *`,
    [gameId, ownerUserId, patch.title ?? null, patch.description ?? null, patch.category ?? null, patch.orientation ?? null, patch.coverUrl !== undefined, patch.coverUrl ?? null, patch.twoPlayer ?? null],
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
  if (!isOwner && !(await canSeeCouplesGame(viewerUserId, g))) return null;
  const live = await getVersion(g.live_version_id);
  return toClientGame(g, viewerUserId, live, isOwner ? await listVersions(gameId) : undefined);
}

/**
 * Upload a new version from a zip. Checks every file, then (round 9) runs
 * the automatic check: a blocked version is refused and nothing is stored;
 * a clean one goes live at once; anything the check can't judge waits for a
 * reviewer. With CREATOR_GAMES_AUTO_CHECK=off every version waits for a
 * reviewer. An older version still waiting for review is replaced (and its
 * files removed). A live game stays live on its current version until the
 * new one is approved.
 */
/** Round 10: the cover picture's file name, at the top of the zip. */
export const COVER_FILE_NAMES = ["cover.png", "cover.jpg", "cover.jpeg"];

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

  const pausedUntil = await uploadPauseUntil(ownerUserId);
  if (pausedUntil) return { outcome: "limit", reason: pauseReason(pausedUntil) };

  // Round 9: the automatic check, before anything is stored.
  let checkResult: "clean" | "unsure" | null = null;
  let checkNote: string | null = null;
  if (autoCheckEnabled()) {
    const check = await checkGameVersion(g.title, g.description, files);
    if (check.result === "blocked") return { outcome: "invalid", reason: check.note };
    checkResult = check.result;
    checkNote = check.note;
  }
  // Couples round 1: a Couples game never goes live on the automatic check alone.
  if (g.category === COUPLES_CATEGORY && config.creatorGames.couplesAlwaysReview) {
    if (checkResult === "clean" || checkResult === null) {
      checkResult = checkResult === null ? null : "unsure";
      checkNote = COUPLES_REVIEW_NOTE;
    } else if (checkNote && !checkNote.includes(COUPLES_REVIEW_NOTE)) {
      checkNote = `${checkNote} ${COUPLES_REVIEW_NOTE}`;
    }
  }
  const goLive = checkResult === "clean";
  // Round 10: a cover picture at the top of the zip becomes the game's picture.
  const coverFile = files.find((f) => COVER_FILE_NAMES.includes(f.path.toLowerCase()))?.path ?? null;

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
      `INSERT INTO creator_game_versions (version_id, game_id, version_number, storage_prefix, entry_file, file_count, total_bytes, status,
          check_result, check_note, review_note, reviewed_by, reviewed_at, cover_file)
       VALUES ($1, $2, $3, $4, 'index.html', $5, $6, $7, $8, $9, $10, $11, CASE WHEN $7 = 'approved' THEN now() ELSE NULL END, $12) RETURNING *`,
      [versionId, gameId, next.rows[0].n, prefix, files.length, totalBytes, goLive ? "approved" : "in_review",
        checkResult, checkNote, goLive ? "Checked automatically." : null, goLive ? "auto-check" : null, coverFile],
    );
    version = ins.rows[0];
    if (goLive) {
      // A hidden game stays hidden: a reviewer took it down.
      await client.query(
        `UPDATE creator_games SET status = CASE WHEN status = 'hidden' THEN 'hidden' ELSE 'live' END,
            live_version_id = CASE WHEN status = 'hidden' THEN live_version_id ELSE $2 END,
            review_note = NULL, published_at = CASE WHEN status = 'hidden' THEN published_at ELSE COALESCE(published_at, now()) END,
            updated_at = now()
          WHERE game_id = $1`,
        [gameId, versionId],
      );
    } else {
      await client.query(
        `UPDATE creator_games SET status = CASE WHEN status IN ('live','hidden') THEN status ELSE 'in_review' END, review_note = NULL, updated_at = now() WHERE game_id = $1`,
        [gameId],
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    await deleteGameFiles(prefix);
    throw err;
  } finally {
    client.release();
  }
  for (const p of replacedPrefixes) await deleteGameFiles(p);
  if (goLive) {
    const game = await getGameRow(gameId);
    if (game && game.status === "live") await tellOwner(game, "approved", "Checked automatically.");
  }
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
  if (!isOwner && !(await canSeeCouplesGame(userId, g))) return { outcome: "not_found" };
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
// is empty. Since round 9 a reviewer only decides the versions the automatic
// check couldn't judge. Anyone can report a live game (once each); round 9
// removes a game automatically once enough counted reports come in (see
// reportGame). The owner is told about every decision in Signal.
// -----------------------------------------------------------------------------


export const REPORT_REASONS = ["not_working", "scary_or_violent", "sexual", "hate_or_bullying", "scam_or_ads", "copied", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export function isGameReviewer(userId: string): boolean {
  const list = config.creatorGames.reviewerUserIds.length > 0 ? config.creatorGames.reviewerUserIds : config.adminUserIds;
  return list.includes(userId);
}

async function tellOwner(game: GameRow, decision: "approved" | "rejected" | "hidden" | "unhidden" | "removed", note: string | null): Promise<void> {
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

export type ReportOutcome = { outcome: "reported"; removed: boolean } | { outcome: "already_reported" } | { outcome: "own_game" } | { outcome: "not_found" };

/** Plain words for a report reason, for the creator's message. */
export const REPORT_REASON_WORDS: Record<ReportReason, string> = {
  not_working: "it doesn't work",
  scary_or_violent: "scary or violent content",
  sexual: "sexual content",
  hate_or_bullying: "hate or bullying",
  scam_or_ads: "scams or too many ads",
  copied: "copied from someone else",
  other: "other problems",
};

/**
 * Round 9: a report counts toward removal only when the reporter played the
 * game and their account is at least CREATOR_GAMES_REPORTER_MIN_ACCOUNT_DAYS
 * old, so a group of new accounts can't take a good game down. Every report
 * is kept (and shown to reviewers and the owner's count) either way.
 *
 * The game is removed — deleted with its files, no appeal — when its counted
 * reports reach CREATOR_GAMES_REMOVE_MIN_REPORTS (10) and are at least
 * CREATOR_GAMES_REMOVE_MIN_PLAYER_PERCENT (5%) of the people who played it,
 * or when its counted sexual-content reports reach
 * CREATOR_GAMES_REMOVE_SEXUAL_REPORTS (5). A short record stays in
 * creator_game_removals.
 */
export async function reportGame(userId: string, gameId: string, reason: ReportReason, details: string | null): Promise<ReportOutcome> {
  const g = await getGameRow(gameId);
  if (!g || g.status !== "live") return { outcome: "not_found" };
  if (g.owner_user_id === userId) return { outcome: "own_game" };
  const cg = config.creatorGames;
  const countsQ = await pool.query<{ played: boolean; old_enough: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM creator_game_plays WHERE game_id = $1 AND user_id = $2) AS played,
            ($3::int = 0 OR EXISTS (SELECT 1 FROM users WHERE user_id = $2 AND created_at <= now() - make_interval(days => $3::int))) AS old_enough`,
    [gameId, userId, cg.reporterMinAccountDays],
  );
  const counted = countsQ.rows[0].played && countsQ.rows[0].old_enough;
  const ins = await pool.query(
    `INSERT INTO creator_game_reports (game_id, reporter_user_id, reason, details, counted) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (game_id, reporter_user_id) DO NOTHING RETURNING report_id`,
    [gameId, userId, reason, details, counted],
  );
  if (ins.rowCount === 0) return { outcome: "already_reported" };
  await pool.query(`UPDATE creator_games SET reports_count = reports_count + 1, updated_at = now() WHERE game_id = $1`, [gameId]);
  if (!counted) return { outcome: "reported", removed: false };
  return { outcome: "reported", removed: await removeIfReportedEnough(gameId) };
}

async function removeIfReportedEnough(gameId: string): Promise<boolean> {
  const cg = config.creatorGames;
  const client = await pool.connect();
  let removed: GameRow | null = null;
  let mainReason: ReportReason = "other";
  try {
    await client.query("BEGIN");
    const locked = await client.query<GameRow>(`SELECT * FROM creator_games WHERE game_id = $1 AND status = 'live' FOR UPDATE`, [gameId]);
    const game = locked.rows[0];
    if (!game) { await client.query("ROLLBACK"); return false; }
    const stats = await client.query<{ counted: string; sexual: string; players: string }>(
      `SELECT (SELECT count(*) FROM creator_game_reports WHERE game_id = $1 AND counted) AS counted,
              (SELECT count(*) FROM creator_game_reports WHERE game_id = $1 AND counted AND reason = 'sexual') AS sexual,
              (SELECT count(DISTINCT user_id) FROM creator_game_plays WHERE game_id = $1 AND user_id <> $2) AS players`,
      [gameId, game.owner_user_id],
    );
    const countedN = Number(stats.rows[0].counted);
    const sexualN = Number(stats.rows[0].sexual);
    const players = Number(stats.rows[0].players);
    const byShare = countedN >= cg.removeMinReports && countedN * 100 >= cg.removeMinPlayerPercent * players;
    const bySexual = sexualN >= cg.removeSexualReports;
    if (!byShare && !bySexual) { await client.query("ROLLBACK"); return false; }

    const byReason = await client.query<{ reason: ReportReason; n: string }>(
      `SELECT reason, count(*) AS n FROM creator_game_reports WHERE game_id = $1 AND counted GROUP BY reason ORDER BY count(*) DESC, reason`,
      [gameId],
    );
    const reportCounts: Record<string, number> = {};
    for (const r of byReason.rows) reportCounts[r.reason] = Number(r.n);
    mainReason = bySexual ? "sexual" : (byReason.rows[0]?.reason ?? "other");
    await client.query(
      `INSERT INTO creator_game_removals (game_id, owner_user_id, title, reason, report_counts, counted_reports, players)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
      [gameId, game.owner_user_id, game.title, mainReason, JSON.stringify(reportCounts), countedN, players],
    );
    await client.query(`DELETE FROM creator_games WHERE game_id = $1`, [gameId]);
    await client.query("COMMIT");
    removed = game;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  await deleteGameFiles(`creator-games/${gameId}/`);
  await tellOwner(removed!, "removed", `Your game was removed after player reports, mostly for ${REPORT_REASON_WORDS[mainReason]}.`);
  return true;
}

export interface RemovedGameItem {
  gameId: string;
  title: string;
  ownerUserId: string;
  ownerUsername: string | null;
  reason: ReportReason;
  reportCounts: Record<string, number>;
  countedReports: number;
  players: number;
  removedAt: string;
}

/** Reviewers only: the newest games removed after reports. */
export async function listRemovedGames(limit = 100): Promise<RemovedGameItem[]> {
  const r = await pool.query<{
    game_id: string; title: string; owner_user_id: string; username: string | null; reason: ReportReason;
    report_counts: Record<string, number>; counted_reports: number; players: number; removed_at: Date;
  }>(
    `SELECT r.game_id, r.title, r.owner_user_id, u.username, r.reason, r.report_counts, r.counted_reports, r.players, r.removed_at
       FROM creator_game_removals r LEFT JOIN users u ON u.user_id = r.owner_user_id
      ORDER BY r.removed_at DESC LIMIT $1`,
    [limit],
  );
  return r.rows.map((x) => ({
    gameId: x.game_id,
    title: x.title,
    ownerUserId: x.owner_user_id,
    ownerUsername: x.username,
    reason: x.reason,
    reportCounts: x.report_counts ?? {},
    countedReports: x.counted_reports,
    players: x.players,
    removedAt: new Date(x.removed_at).toISOString(),
  }));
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

type ListRow = GameRow & { username: string | null; display_name: string | null; avatar_url: string | null; liked: boolean; v_prefix: string | null; v_entry: string | null; v_cover: string | null };

function toDiscoverGame(r: ListRow, viewerUserId: string): DiscoverGame {
  const live = r.v_prefix ? ({ storage_prefix: r.v_prefix, entry_file: r.v_entry ?? "index.html", cover_file: r.v_cover } as VersionRow) : null;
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
  // Couples round 1: Couples games only show in the Couples tab, and only to 18+ accounts.
  if (input.category === COUPLES_CATEGORY && !(await isAdult(viewerUserId))) return [];
  if (!input.category) where.push(`g.category <> '${COUPLES_CATEGORY}'`);
  if (input.category) { params.push(input.category); where.push(`g.category = $${params.length}`); }
  if (input.q) { params.push(`%${input.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`); where.push(`(g.title ILIKE $${params.length} OR g.description ILIKE $${params.length})`); }
  params.push(input.limit, input.offset);
  const order = input.sort === "new" ? "g.published_at DESC NULLS LAST" : "(g.likes_count * 5 + g.plays_count) DESC, g.published_at DESC NULLS LAST";
  const r = await pool.query<ListRow>(
    `SELECT g.*, u.username, u.display_name, u.avatar_url, v.storage_prefix AS v_prefix, v.entry_file AS v_entry, v.cover_file AS v_cover,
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
