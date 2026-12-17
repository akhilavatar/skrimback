// -----------------------------------------------------------------------------
// src/streamRegistry.ts
//
// Signaling Phase 4: stream lifecycle, discovery, and multi-host
// management REST routes. A "live stream" IS a room (`rooms.room_type` =
// 'public_stream' | 'private_stream' | 'community_stream') — this file
// extends the EXISTING `rooms` table rather than creating a parallel
// "streams" concept (see migration 1731800000000_4-stream-lifecycle's
// doc comment for the full reasoning, including why `stream_hosts` is a
// separate concept from Phase 3b's `room_members.role`).
//
// Auth: every route here requires a REAL verified Cognito JWT
// (src/middleware/requireJwtAuth.ts), same pattern as
// src/groupKeyRegistry.ts (Encryption Phase E3) — NOT keyRegistry.ts's
// placeholder `X-Session-Token` check.
//
// Routes:
//   POST   /streams                        — create (scheduled or immediate)
//   POST   /streams/:id/start               — 'scheduled' -> 'live'
//   POST   /streams/:id/pause               — 'live' -> 'paused'
//   POST   /streams/:id/resume              — 'paused' -> 'live'
//   POST   /streams/:id/end                 — 'live'|'paused' -> 'ended'
//   GET    /streams                         — discovery (category/visibility/status filter, pagination, simple trending)
//   POST   /streams/:id/co-hosts/invite      — primary_host only
//   POST   /streams/:id/co-hosts/accept      — the invited user only
//   POST   /streams/:id/host-transfer        — primary_host only
//   DELETE /streams/:id/hosts/:userId        — primary_host only, can't remove yourself (transfer first)
//
// Viewer count on pause/resume: `pause` broadcasts a paused
// (`count: 0, paused: true`) viewer-count update
// (src/services/viewerCountBroadcaster.ts's `broadcastPausedViewerCount`);
// `resume`/`start` broadcast the REAL current count via the same
// `broadcastViewerCount` the WS layer already uses — this file does not
// reimplement that broadcast, only calls it.
// -----------------------------------------------------------------------------

import { randomUUID } from "node:crypto";
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { activeStreams, authorizationFailuresTotal, validationErrorsTotal } from "./metrics/definitions.js";
import { pool } from "./db/pool.js";
import { countRoleInRoom, broadcastToRoom } from "./redis/roomState.js";
import { broadcastViewerCount, broadcastPausedViewerCount } from "./services/viewerCountBroadcaster.js";
import { canManageStreamHosts, isAcceptedStreamHost } from "./services/streamAuthorizationService.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import {
  streamIdParamSchema,
  createStreamSchema,
  listStreamsQuerySchema,
  inviteCoHostSchema,
  hostTransferSchema,
  hostUserIdParamSchema,
} from "./validators/streamSchemas.js";
import { STREAM_ROOM_TYPES, WORLD_VOICE_ROOM_ID_PREFIX } from "./types/room.types.js";
import { PAIR_ROOM_PREFIXES } from "./services/pairRoomId.js";
import { clientIpFrom } from "./http/clientIp.js";

// -----------------------------------------------------------------------------
// Rate limiter — same shared Redis-backed TokenBucketRateLimiter class used
// throughout this repo, own keyPrefix so its Redis keys stay separate.
// -----------------------------------------------------------------------------

const httpRateLimiter = new TokenBucketRateLimiter("http-streamregistry");

function getClientKey(req: Request): string {
  // Medium round 11 (TRM-B11): the proxy-added entry, not a client-written one.
  return clientIpFrom(req);
}

function rateLimiterMiddleware(req: Request, res: Response, next: NextFunction): void {
  const clientKey = getClientKey(req);
  httpRateLimiter
    .consume(clientKey, { max: config.rateLimitMaxRequests, windowMs: config.rateLimitWindowMs })
    .then((allowed) => {
      if (!allowed) {
        logWarn("Rate limit exceeded", { clientKey, path: req.path });
        res.status(429).json({
          success: false,
          error: `Too many requests. Rate limit is ${config.rateLimitMaxRequests} requests per ${config.rateLimitWindowMs / 1000} seconds.`,
        });
        return;
      }
      next();
    })
    .catch(next);
}

function respondValidationError(res: Response, issue: { path: (string | number)[]; message: string } | undefined): void {
  validationErrorsTotal.inc({ surface: "http", type: "streams" });
  res.status(400).json({
    success: false,
    error: issue ? `${issue.path.join(".") || "body"}: ${issue.message}` : "Invalid request",
  });
}

// -----------------------------------------------------------------------------
// Storage
// -----------------------------------------------------------------------------

interface StreamRow {
  room_id: string;
  created_by: string;
  created_at: string;
  room_type: string;
  status: string;
  scheduled_at: string | null;
  started_at: string | null;
  ended_at: string | null;
  category: string | null;
  visibility: string;
  min_age: number | null;
  metadata: Record<string, unknown>;
}

async function createStream(params: {
  roomId: string;
  createdBy: string;
  roomType: string;
  visibility: string;
  category?: string;
  minAge?: number;
  scheduledAt?: string;
  title?: string;
}): Promise<StreamRow> {
  const isScheduled = Boolean(params.scheduledAt);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const metadata = params.title ? { title: params.title } : {};
    const result = await client.query<StreamRow>(
      `INSERT INTO rooms (room_id, created_by, room_type, metadata, status, scheduled_at, started_at, category, visibility, min_age)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [
        params.roomId,
        params.createdBy,
        params.roomType,
        JSON.stringify(metadata),
        isScheduled ? "scheduled" : "live",
        params.scheduledAt ?? null,
        isScheduled ? null : new Date(),
        params.category ?? null,
        params.visibility,
        params.minAge ?? null,
      ],
    );

    // Creating your own stream makes you its primary_host, auto-accepted
    // (no invite/accept round trip needed for your own stream).
    await client.query(
      `INSERT INTO stream_hosts (room_id, user_id, role, accepted_at) VALUES ($1, $2, 'primary_host', now())`,
      [params.roomId, params.createdBy],
    );
    await client.query(`INSERT INTO stream_chat_settings (room_id) VALUES ($1)`, [params.roomId]);

    // Creator is also a room_members 'host' — so Phase 3b's existing
    // lock/mute/remove authorization (room_members.role) works for them
    // too, per the migration's documented convention.
    await client.query(
      `INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES ($1, $2, 'host', now())
       ON CONFLICT (room_id, user_id) DO NOTHING`,
      [params.roomId, params.createdBy],
    );

    await client.query("COMMIT");
    return result.rows[0];
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function getStream(roomId: string): Promise<StreamRow | undefined> {
  const result = await pool.query<StreamRow>("SELECT * FROM rooms WHERE room_id = $1", [roomId]);
  return result.rows[0];
}

/** @returns the updated row, or `undefined` if the transition was invalid (wrong current status, or room doesn't exist/isn't a stream). */
async function transitionStreamStatus(
  roomId: string,
  fromStatuses: string[],
  toStatus: string,
  options: { setsStarted?: boolean; setsEnded?: boolean } = {},
): Promise<StreamRow | undefined> {
  const setClauses = ["status = $2"];
  const values: unknown[] = [roomId, toStatus];
  if (options.setsStarted) {
    setClauses.push(`started_at = now()`);
  }
  if (options.setsEnded) {
    setClauses.push(`ended_at = now()`);
  }

  const result = await pool.query<StreamRow>(
    `UPDATE rooms SET ${setClauses.join(", ")} WHERE room_id = $1 AND status = ANY($3::text[]) RETURNING *`,
    [...values, fromStatuses],
  );
  return result.rows[0];
}

async function listStreams(query: {
  category?: string;
  status?: string;
  page: number;
  pageSize: number;
  callerUserId: string;
  authorizedCreatorIds: string[];
}): Promise<{ streams: StreamRow[]; total: number }> {
  const conditions: string[] = [
    `(visibility = 'public' OR created_by = $1 OR (visibility IN ('followers_only', 'subscribers', 'community') AND created_by = ANY($2::text[])))`,
    `(visibility != 'private_invite' OR created_by = $1)`,
  ];
  const values: unknown[] = [query.callerUserId, query.authorizedCreatorIds];

  // Ad hoc call rooms (authorizationService.ts's canJoinRoom
  // auto-provisioning) are `rooms` rows too, but must never surface in
  // stream discovery — restrict explicitly to real stream room types
  // rather than relying on visibility/status defaults to keep them out.
  values.push([...STREAM_ROOM_TYPES]);
  conditions.push(`room_type = ANY($${values.length}::text[])`);

  if (query.category) {
    values.push(query.category);
    conditions.push(`category = $${values.length}`);
  }
  if (query.status) {
    values.push(query.status);
    conditions.push(`status = $${values.length}`);
  }

  const whereClause = conditions.join(" AND ");
  const offset = (query.page - 1) * query.pageSize;

  const countResult = await pool.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM rooms WHERE ${whereClause}`, values);
  const total = Number(countResult.rows[0]?.count ?? 0);

  const pageValues = [...values, query.pageSize, offset];
  const result = await pool.query<StreamRow>(
    `SELECT * FROM rooms WHERE ${whereClause} ORDER BY created_at DESC LIMIT $${pageValues.length - 1} OFFSET $${pageValues.length}`,
    pageValues,
  );

  return { streams: result.rows, total };
}

/**
 * Simplest possible "trending": current live viewer count (Redis —
 * src/redis/roomState.ts's countRoleInRoom), no real trending algorithm.
 * Fetches a capped candidate set from Postgres first (status='live' plus
 * the caller's other filters), looks up each one's live viewer count, sorts
 * descending, then paginates in-memory — simple and correct for the
 * "don't build a real trending algorithm" scope, at the cost of not being
 * a true DB-level paginated query (acceptable given the capped candidate
 * set size below).
 */
const TRENDING_CANDIDATE_CAP = 200;

async function listTrendingStreams(query: {
  category?: string;
  page: number;
  pageSize: number;
  callerUserId: string;
  authorizedCreatorIds: string[];
}): Promise<{ streams: StreamRow[]; total: number }> {
  const conditions: string[] = [
    `status = 'live'`,
    `(visibility = 'public' OR created_by = $1 OR (visibility IN ('followers_only', 'subscribers', 'community') AND created_by = ANY($2::text[])))`,
    `(visibility != 'private_invite' OR created_by = $1)`,
  ];
  const values: unknown[] = [query.callerUserId, query.authorizedCreatorIds];

  // See listStreams above: ad hoc call rooms must never surface here either.
  values.push([...STREAM_ROOM_TYPES]);
  conditions.push(`room_type = ANY($${values.length}::text[])`);

  if (query.category) {
    values.push(query.category);
    conditions.push(`category = $${values.length}`);
  }

  const whereClause = conditions.join(" AND ");
  const result = await pool.query<StreamRow>(
    `SELECT * FROM rooms WHERE ${whereClause} ORDER BY created_at DESC LIMIT ${TRENDING_CANDIDATE_CAP}`,
    values,
  );

  const withCounts = await Promise.all(
    result.rows.map(async (row) => ({ row, viewerCount: await countRoleInRoom(row.room_id, "viewer") })),
  );
  withCounts.sort((a, b) => b.viewerCount - a.viewerCount);

  const total = withCounts.length;
  const offset = (query.page - 1) * query.pageSize;
  const page = withCounts.slice(offset, offset + query.pageSize).map((entry) => entry.row);

  return { streams: page, total };
}

/**
 * Round 12 (JRN-B53): the live list showed the raw room id as each card's
 * title when a stream had none. Each stream now carries its host's public
 * name so the app can show that instead.
 *
 * Improvement round 5 (CALL-I04): richer live cards also need the host's
 * photo and how many people are watching right now (0 for streams that
 * aren't live yet).
 */
async function attachHostNames(
  streams: StreamRow[],
): Promise<Array<StreamRow & { host_name: string | null; host_avatar: string | null; viewer_count: number }>> {
  const hostIds = [...new Set(streams.map((s) => s.created_by))];
  if (hostIds.length === 0) return [];
  const result = await pool.query<{ user_id: string; display_name: string | null; username: string | null; avatar_url: string | null }>(
    `SELECT user_id, display_name, username, avatar_url FROM users WHERE user_id = ANY($1::text[])`,
    [hostIds],
  );
  const names = new Map(result.rows.map((r) => [r.user_id, r.display_name || r.username || null]));
  const avatars = new Map(result.rows.map((r) => [r.user_id, r.avatar_url || null]));
  const counts = await Promise.all(
    streams.map((s) => (s.status === "live" ? countRoleInRoom(s.room_id, "viewer").catch(() => 0) : Promise.resolve(0))),
  );
  return streams.map((s, i) => ({
    ...s,
    host_name: names.get(s.created_by) ?? null,
    host_avatar: avatars.get(s.created_by) ?? null,
    viewer_count: counts[i] ?? 0,
  }));
}

async function inviteCoHost(roomId: string, userId: string): Promise<void> {
  await pool.query(
    `INSERT INTO stream_hosts (room_id, user_id, role, invited_at, accepted_at)
     VALUES ($1, $2, 'co_host', now(), NULL)
     ON CONFLICT (room_id, user_id) DO UPDATE SET
       invited_at = now(),
       accepted_at = CASE WHEN stream_hosts.role = 'primary_host' THEN stream_hosts.accepted_at ELSE NULL END`,
    [roomId, userId],
  );
}

/** @returns true if an invite existed and was accepted. */
async function acceptCoHostInvite(roomId: string, userId: string): Promise<boolean> {
  const result = await pool.query(
    `UPDATE stream_hosts SET accepted_at = now() WHERE room_id = $1 AND user_id = $2 AND role = 'co_host' AND accepted_at IS NULL`,
    [roomId, userId],
  );
  return (result.rowCount ?? 0) > 0;
}

/** @returns { ok: true } on success, or { ok: false, reason } if the new primary isn't an accepted co-host. */
async function transferPrimaryHost(
  roomId: string,
  currentPrimaryUserId: string,
  newPrimaryUserId: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const target = await client.query(
      `SELECT 1 FROM stream_hosts WHERE room_id = $1 AND user_id = $2 AND role = 'co_host' AND accepted_at IS NOT NULL FOR UPDATE`,
      [roomId, newPrimaryUserId],
    );
    if ((target.rowCount ?? 0) === 0) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "newPrimaryHostUserId must be an accepted co-host of this stream" };
    }

    await client.query(`UPDATE stream_hosts SET role = 'co_host' WHERE room_id = $1 AND user_id = $2`, [
      roomId,
      currentPrimaryUserId,
    ]);
    await client.query(`UPDATE stream_hosts SET role = 'primary_host' WHERE room_id = $1 AND user_id = $2`, [
      roomId,
      newPrimaryUserId,
    ]);

    await client.query("COMMIT");
    return { ok: true };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/** @returns true if a co-host row was found and removed. Never removes a primary_host (transfer first). */
async function removeCoHost(roomId: string, userId: string): Promise<boolean> {
  const result = await pool.query(`DELETE FROM stream_hosts WHERE room_id = $1 AND user_id = $2 AND role = 'co_host'`, [
    roomId,
    userId,
  ]);
  return (result.rowCount ?? 0) > 0;
}

// -----------------------------------------------------------------------------
// Routes
// -----------------------------------------------------------------------------

/**
 * Fix round 2 (CALL-B12): room id shapes that belong to other parts of the
 * app. A stream can never be created with one of these ids.
 */
const RESERVED_ROOM_ID_PREFIXES = [...PAIR_ROOM_PREFIXES, "gconv-", "veil-", WORLD_VOICE_ROOM_ID_PREFIX];

function isReservedRoomId(roomId: string): boolean {
  if (roomId === config.globalSignalingRoomId) return true;
  return RESERVED_ROOM_ID_PREFIXES.some((prefix) => roomId.startsWith(prefix));
}

const streamRegistryRouter = Router();

streamRegistryRouter.post("/streams", rateLimiterMiddleware, requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = createStreamSchema.safeParse(req.body);
  if (!parsed.success) {
    logWarn("streams POST validation failed", { reason: parsed.error.issues[0]?.message });
    respondValidationError(res, parsed.error.issues[0]);
    return;
  }

  const { roomId, title, category, visibility, roomType, scheduledAt, minAge } = parsed.data;
  const createdBy = req.authUser!.userId;
  // Fix round 2 (CALL-B12): a stream may not take a room id that belongs to
  // something else — a 1:1 chat or call, a group, a Veil chat, a World
  // voice room or the app-wide room. Before this, creating a stream with,
  // say, someone's 1:1 chat id would make that chat's room a stream owned
  // by a stranger.
  if (roomId !== undefined && isReservedRoomId(roomId)) {
    logWarn("streams POST rejected reserved roomId", { createdBy });
    res.status(400).json({ success: false, error: "That room id is reserved. Leave roomId out to get one made for you." });
    return;
  }
  // Fix round 2 (CALL-B11): the generated id no longer carries the
  // creator's account id or a guessable timestamp.
  const resolvedRoomId = roomId ?? `stream-${randomUUID()}`;

  (async () => {
    const existing = await getStream(resolvedRoomId);
    if (existing) {
      res.status(409).json({ success: false, error: `A room with id '${resolvedRoomId}' already exists.` });
      return;
    }

    const stream = await createStream({
      roomId: resolvedRoomId,
      createdBy,
      roomType,
      visibility,
      category,
      minAge,
      scheduledAt,
      title,
    });

    logInfo("Stream created", { roomId: resolvedRoomId, createdBy, status: stream.status, roomType });
    logAudit("stream_created", { roomId: resolvedRoomId, actorUserId: createdBy, roomType, visibility }, false);
    res.status(201).json({ success: true, stream });
  })().catch(next);
});

function makeLifecycleHandler(action: "start" | "pause" | "resume" | "end") {
  const CONFIG: Record<typeof action, { from: string[]; to: string; setsStarted?: boolean; setsEnded?: boolean }> = {
    start: { from: ["scheduled"], to: "live", setsStarted: true },
    pause: { from: ["live"], to: "paused" },
    resume: { from: ["paused"], to: "live" },
    end: { from: ["live", "paused"], to: "ended", setsEnded: true },
  };

  return (req: Request, res: Response, next: NextFunction): void => {
    const paramResult = streamIdParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      respondValidationError(res, paramResult.error.issues[0]);
      return;
    }
    const { id: roomId } = paramResult.data;
    const callerUserId = req.authUser!.userId;

    (async () => {
      const stream = await getStream(roomId);
      if (!stream) {
        res.status(404).json({ success: false, error: `Stream '${roomId}' not found.` });
        return;
      }

      if (!(await isAcceptedStreamHost(roomId, callerUserId))) {
        logWarn(`Rejected stream ${action}: not an accepted host`, { roomId, callerUserId });
        authorizationFailuresTotal.inc({ action: "stream_lifecycle" });
        res.status(403).json({ success: false, error: "Only an accepted stream host/co-host can perform this action." });
        return;
      }

      const { from, to, setsStarted, setsEnded } = CONFIG[action];
      const updated = await transitionStreamStatus(roomId, from, to, { setsStarted, setsEnded });
      if (!updated) {
        res.status(409).json({
          success: false,
          error: `Cannot ${action} a stream with current status '${stream.status}' (requires one of: ${from.join(", ")}).`,
        });
        return;
      }

      logInfo(`Stream ${action}`, { roomId, callerUserId, newStatus: to });
      logAudit(
        `stream_${action}`,
        { roomId, actorUserId: callerUserId, fromStatus: stream.status, toStatus: to },
        false,
      );

      // Signaling Phase 5: activeStreams tracks rooms.status='live' (see
      // metrics/definitions.ts) — start/resume enter that state, pause/end
      // leave it.
      if (action === "start" || action === "resume") {
        activeStreams.inc();
      } else if (action === "pause" || action === "end") {
        activeStreams.dec();
      }

      // Viewer count on pause/resume/start: see this file's module doc
      // comment. `end` doesn't need a viewer-count broadcast of its own —
      // clients leaving/being disconnected already triggers the normal
      // leave-driven broadcast.
      if (action === "pause") {
        broadcastPausedViewerCount(roomId);
      } else if (action === "resume" || action === "start") {
        broadcastViewerCount(roomId);
      }

      // Tell everyone watching (viewers, guests on stage, co-hosts) the
      // stream's new state right away. Without this, after the host ended a
      // stream the others still saw LIVE, "You're on stage" and the poll.
      await broadcastToRoom(roomId, { type: "stream-status", roomId, status: to }, callerUserId);

      res.json({ success: true, stream: updated });
    })().catch(next);
  };
}

streamRegistryRouter.post("/streams/:id/start", rateLimiterMiddleware, requireJwtAuth, makeLifecycleHandler("start"));
streamRegistryRouter.post("/streams/:id/pause", rateLimiterMiddleware, requireJwtAuth, makeLifecycleHandler("pause"));
streamRegistryRouter.post("/streams/:id/resume", rateLimiterMiddleware, requireJwtAuth, makeLifecycleHandler("resume"));
streamRegistryRouter.post("/streams/:id/end", rateLimiterMiddleware, requireJwtAuth, makeLifecycleHandler("end"));

streamRegistryRouter.get("/streams", rateLimiterMiddleware, requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = listStreamsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    respondValidationError(res, parsed.error.issues[0]);
    return;
  }

  const { category, status, sort, page, pageSize, authorizedCreatorIds } = parsed.data;
  const callerUserId = req.authUser!.userId;
  const authorizedList = authorizedCreatorIds
    ? authorizedCreatorIds
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  (async () => {
    const { streams, total } =
      sort === "trending" && status === "live"
        ? await listTrendingStreams({ category, page, pageSize, callerUserId, authorizedCreatorIds: authorizedList })
        : await listStreams({ category, status, page, pageSize, callerUserId, authorizedCreatorIds: authorizedList });

    res.json({ success: true, streams: await attachHostNames(streams), page, pageSize, total });
  })().catch(next);
});

streamRegistryRouter.post(
  "/streams/:id/co-hosts/invite",
  rateLimiterMiddleware,
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramResult = streamIdParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      respondValidationError(res, paramResult.error.issues[0]);
      return;
    }
    const parsed = inviteCoHostSchema.safeParse(req.body);
    if (!parsed.success) {
      respondValidationError(res, parsed.error.issues[0]);
      return;
    }

    const { id: roomId } = paramResult.data;
    const { userId: inviteeUserId } = parsed.data;
    const callerUserId = req.authUser!.userId;

    (async () => {
      if (!(await canManageStreamHosts(roomId, callerUserId))) {
        logWarn("Rejected co-host invite: not primary host", { roomId, callerUserId });
        authorizationFailuresTotal.inc({ action: "stream_cohost_invite" });
        res.status(403).json({ success: false, error: "Only the primary host can invite a co-host." });
        return;
      }
      if (inviteeUserId === callerUserId) {
        res.status(400).json({ success: false, error: "Cannot invite yourself as a co-host." });
        return;
      }

      await inviteCoHost(roomId, inviteeUserId);
      logInfo("Co-host invited", { roomId, invitedBy: callerUserId, inviteeUserId });
      logAudit("stream_cohost_invited", { roomId, actorUserId: callerUserId, inviteeUserId }, false);
      res.json({ success: true, message: `Invited '${inviteeUserId}' as a co-host.` });
    })().catch(next);
  },
);

streamRegistryRouter.post(
  "/streams/:id/co-hosts/accept",
  rateLimiterMiddleware,
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramResult = streamIdParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      respondValidationError(res, paramResult.error.issues[0]);
      return;
    }
    const { id: roomId } = paramResult.data;
    const callerUserId = req.authUser!.userId;

    (async () => {
      const accepted = await acceptCoHostInvite(roomId, callerUserId);
      if (!accepted) {
        res.status(404).json({ success: false, error: "No pending co-host invite found for you on this stream." });
        return;
      }

      // Mirror the creator convention (see createStream): an accepted
      // co-host also becomes a room_members 'moderator', so Phase 3b's
      // existing mute/remove authorization works for them too.
      await pool.query(
        `INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES ($1, $2, 'moderator', now())
         ON CONFLICT (room_id, user_id) DO NOTHING`,
        [roomId, callerUserId],
      );

      logInfo("Co-host invite accepted", { roomId, userId: callerUserId });
      logAudit("stream_cohost_accepted", { roomId, actorUserId: callerUserId }, false);
      res.json({ success: true, message: "Co-host invite accepted." });
    })().catch(next);
  },
);

streamRegistryRouter.post(
  "/streams/:id/host-transfer",
  rateLimiterMiddleware,
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramResult = streamIdParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      respondValidationError(res, paramResult.error.issues[0]);
      return;
    }
    const parsed = hostTransferSchema.safeParse(req.body);
    if (!parsed.success) {
      respondValidationError(res, parsed.error.issues[0]);
      return;
    }

    const { id: roomId } = paramResult.data;
    const { newPrimaryHostUserId } = parsed.data;
    const callerUserId = req.authUser!.userId;

    (async () => {
      if (!(await canManageStreamHosts(roomId, callerUserId))) {
        logWarn("Rejected host transfer: not primary host", { roomId, callerUserId });
        authorizationFailuresTotal.inc({ action: "stream_host_transfer" });
        res.status(403).json({ success: false, error: "Only the current primary host can transfer host." });
        return;
      }

      const result = await transferPrimaryHost(roomId, callerUserId, newPrimaryHostUserId);
      if (!result.ok) {
        res.status(409).json({ success: false, error: result.reason });
        return;
      }

      logInfo("Primary host transferred", { roomId, from: callerUserId, to: newPrimaryHostUserId });
      logAudit("stream_host_transferred", { roomId, actorUserId: callerUserId, newPrimaryHostUserId }, false);
      res.json({ success: true, message: `Primary host transferred to '${newPrimaryHostUserId}'.` });
    })().catch(next);
  },
);

streamRegistryRouter.delete(
  "/streams/:id/hosts/:userId",
  rateLimiterMiddleware,
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const paramResult = hostUserIdParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      respondValidationError(res, paramResult.error.issues[0]);
      return;
    }
    const { id: roomId, userId: targetUserId } = paramResult.data;
    const callerUserId = req.authUser!.userId;

    (async () => {
      if (!(await canManageStreamHosts(roomId, callerUserId))) {
        logWarn("Rejected host removal: not primary host", { roomId, callerUserId });
        authorizationFailuresTotal.inc({ action: "stream_cohost_remove" });
        res.status(403).json({ success: false, error: "Only the primary host can remove a co-host." });
        return;
      }
      if (targetUserId === callerUserId) {
        res.status(400).json({
          success: false,
          error: "Cannot remove yourself as primary host this way — use POST /streams/:id/host-transfer first.",
        });
        return;
      }

      const removed = await removeCoHost(roomId, targetUserId);
      if (!removed) {
        res.status(404).json({ success: false, error: `No co-host '${targetUserId}' found on this stream.` });
        return;
      }

      logInfo("Co-host removed", { roomId, removedBy: callerUserId, targetUserId });
      logAudit("stream_cohost_removed", { roomId, actorUserId: callerUserId, targetUserId }, false);
      res.json({ success: true, message: `Removed '${targetUserId}' as a co-host.` });
    })().catch(next);
  },
);

export { streamRegistryRouter };
