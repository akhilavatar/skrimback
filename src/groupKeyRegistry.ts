// -----------------------------------------------------------------------------
// src/groupKeyRegistry.ts
//
// Encryption Phase E3: Group End-to-End Encryption (Signal Sender Keys) —
// server-side distribution metadata ONLY. This module never sees
// plaintext Sender Key material or plaintext group message content:
// `encryptedBlob` in every distribution row is already-encrypted
// ciphertext (encrypted client-side via a 1:1 Double Ratchet session —
// Encryption Phase E2 — before it ever reaches this server), and this
// module treats it as opaque bytes end-to-end — stored, relayed, never
// decoded or interpreted. Actual Sender Key generation, encryption,
// distribution-decryption, and message encryption/decryption all happen
// client-side (see skrimchat-app's src/lib/e2e/senderKeys.ts).
//
// Auth: every route here requires a REAL verified Cognito JWT
// (src/middleware/requireJwtAuth.ts), unlike src/keyRegistry.ts's routes
// (Phase E1), which still use the placeholder `X-Session-Token`-presence
// check — that distinction is intentional and explicitly requested for
// this phase, not an oversight; keyRegistry.ts's existing routes and auth
// are UNCHANGED.
//
// Routes:
//   POST /groups/:groupId/sender-keys — the caller's device distributes
//     its current-epoch Sender Key to one or more (recipientUserId,
//     recipientDeviceId) pairs, each already encrypted for that specific
//     recipient. Auto-provisions the group_sessions row and the caller's
//     own group_members row (role 'member') on first use — there's no
//     separate "create group" endpoint in this phase's scope.
//   GET /groups/:groupId/sender-keys?deviceId=... — returns (and
//     CONSUMES — deletes in the same transaction) this device's pending
//     distributions, so a distribution is only ever returned once, mirroring
//     the one-time-prekey consumption pattern from Phase E1.
//   POST /groups/:groupId/rekey — records a new epoch + rotation-history
//     entry. Actual new-key generation and re-distribution happens
//     client-side (see senderKeys.ts's rekeyGroup) — this endpoint is
//     purely the server-side epoch counter/audit log.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { pool } from "./db/pool.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import {
  groupIdParamSchema,
  postSenderKeysSchema,
  getSenderKeysQuerySchema,
  postRekeySchema,
} from "./validators/groupKeySchemas.js";

// -----------------------------------------------------------------------------
// Rate limiter — same shared Redis-backed TokenBucketRateLimiter class as
// keyRegistry.ts (Phase 6c), own keyPrefix so its Redis keys stay separate.
// -----------------------------------------------------------------------------

const httpRateLimiter = new TokenBucketRateLimiter("http-groupkeyregistry");

function getClientKey(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    return forwarded.split(",")[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded.length > 0) {
    return forwarded[0];
  }
  return req.socket.remoteAddress || "anonymous";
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

// -----------------------------------------------------------------------------
// Storage
// -----------------------------------------------------------------------------

async function ensureGroupSession(groupId: string): Promise<void> {
  await pool.query(`INSERT INTO group_sessions (group_id, current_epoch) VALUES ($1, 0) ON CONFLICT (group_id) DO NOTHING`, [
    groupId,
  ]);
}

async function ensureGroupMember(groupId: string, userId: string, deviceId: string): Promise<void> {
  await pool.query(
    `INSERT INTO group_members (group_id, user_id, device_id, role)
     VALUES ($1, $2, $3, 'member')
     ON CONFLICT (group_id, user_id, device_id) DO NOTHING`,
    [groupId, userId, deviceId],
  );
}

interface DistributionRow {
  id: number;
  epoch: number;
  sender_user_id: string;
  sender_device_id: string;
  encrypted_sender_key_blob: string;
  distributed_at: string;
}

async function storeDistributions(params: {
  groupId: string;
  epoch: number;
  senderUserId: string;
  senderDeviceId: string;
  distributions: Array<{ recipientUserId: string; recipientDeviceId: string; encryptedBlob: string }>;
}): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const d of params.distributions) {
      await client.query(
        `INSERT INTO sender_key_distributions
           (group_id, epoch, sender_user_id, sender_device_id, recipient_user_id, recipient_device_id, encrypted_sender_key_blob)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          params.groupId,
          params.epoch,
          params.senderUserId,
          params.senderDeviceId,
          d.recipientUserId,
          d.recipientDeviceId,
          d.encryptedBlob,
        ],
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/** Returns and DELETES (in one transaction) every pending distribution addressed to (groupId, recipientUserId, recipientDeviceId) — "pending" means "not yet fetched." */
async function consumePendingDistributions(
  groupId: string,
  recipientUserId: string,
  recipientDeviceId: string,
): Promise<DistributionRow[]> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query<DistributionRow>(
      `SELECT id, epoch, sender_user_id, sender_device_id, encrypted_sender_key_blob, distributed_at
       FROM sender_key_distributions
       WHERE group_id = $1 AND recipient_user_id = $2 AND recipient_device_id = $3
       ORDER BY distributed_at ASC
       FOR UPDATE`,
      [groupId, recipientUserId, recipientDeviceId],
    );

    if (result.rows.length > 0) {
      await client.query(`DELETE FROM sender_key_distributions WHERE id = ANY($1::bigint[])`, [
        result.rows.map((row) => row.id),
      ]);
    }

    await client.query("COMMIT");
    return result.rows;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function isGroupMember(groupId: string, userId: string): Promise<boolean> {
  const result = await pool.query(
    "SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2 AND left_at IS NULL",
    [groupId, userId],
  );
  return (result.rowCount ?? 0) > 0;
}

async function recordRekey(groupId: string, reason: string): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO group_sessions (group_id, current_epoch) VALUES ($1, 0) ON CONFLICT (group_id) DO NOTHING`,
      [groupId],
    );

    const updated = await client.query<{ current_epoch: number }>(
      `UPDATE group_sessions SET current_epoch = current_epoch + 1, rekey_reason = $2 WHERE group_id = $1 RETURNING current_epoch`,
      [groupId, reason],
    );
    const newEpoch = updated.rows[0].current_epoch;

    await client.query(`INSERT INTO group_key_rotation_history (group_id, epoch, reason) VALUES ($1, $2, $3)`, [
      groupId,
      newEpoch,
      reason,
    ]);

    await client.query("COMMIT");
    return newEpoch;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// -----------------------------------------------------------------------------
// Routes
// -----------------------------------------------------------------------------

const groupKeyRegistryRouter = Router();

groupKeyRegistryRouter.post(
  "/groups/:groupId/sender-keys",
  rateLimiterMiddleware,
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const groupIdResult = groupIdParamSchema.safeParse(req.params.groupId);
    if (!groupIdResult.success) {
      sendValidationError(res, "Invalid groupId");
      return;
    }

    const parsed = postSenderKeysSchema.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      logWarn("groups/sender-keys POST validation failed", { reason: issue?.message });
      res.status(400).json({
        success: false,
        error: issue ? `${issue.path.join(".") || "body"}: ${issue.message}` : "Invalid request body",
      });
      return;
    }

    const groupId = groupIdResult.data;
    const { deviceId, epoch, distributions } = parsed.data;
    // Identity comes ONLY from the verified JWT — never a client-supplied
    // userId field (there isn't one in this schema; senderUserId is
    // always req.authUser.userId).
    const senderUserId = req.authUser!.userId;

    (async () => {
      await ensureGroupSession(groupId);
      await ensureGroupMember(groupId, senderUserId, deviceId);
      await storeDistributions({ groupId, epoch, senderUserId, senderDeviceId: deviceId, distributions });

      logInfo("Sender Key distribution stored", {
        groupId,
        senderUserId,
        deviceId,
        epoch,
        recipientCount: distributions.length,
      });
      res.json({ success: true, stored: distributions.length });
    })().catch(next);
  },
);

groupKeyRegistryRouter.get(
  "/groups/:groupId/sender-keys",
  rateLimiterMiddleware,
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const groupIdResult = groupIdParamSchema.safeParse(req.params.groupId);
    if (!groupIdResult.success) {
      sendValidationError(res, "Invalid groupId");
      return;
    }

    const parsed = getSenderKeysQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      res.status(400).json({
        success: false,
        error: issue ? `${issue.path.join(".") || "query"}: ${issue.message}` : "Invalid query parameters",
      });
      return;
    }

    const groupId = groupIdResult.data;
    const { deviceId } = parsed.data;
    const recipientUserId = req.authUser!.userId;

    consumePendingDistributions(groupId, recipientUserId, deviceId)
      .then((rows) => {
        res.json({
          success: true,
          distributions: rows.map((row) => ({
            senderUserId: row.sender_user_id,
            senderDeviceId: row.sender_device_id,
            epoch: row.epoch,
            encryptedBlob: row.encrypted_sender_key_blob,
            distributedAt: row.distributed_at,
          })),
        });
      })
      .catch(next);
  },
);

groupKeyRegistryRouter.post(
  "/groups/:groupId/rekey",
  rateLimiterMiddleware,
  requireJwtAuth,
  (req: Request, res: Response, next: NextFunction) => {
    const groupIdResult = groupIdParamSchema.safeParse(req.params.groupId);
    if (!groupIdResult.success) {
      sendValidationError(res, "Invalid groupId");
      return;
    }

    const parsed = postRekeySchema.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      res.status(400).json({
        success: false,
        error: issue ? `${issue.path.join(".") || "body"}: ${issue.message}` : "Invalid request body",
      });
      return;
    }

    const groupId = groupIdResult.data;
    const { reason } = parsed.data;
    const userId = req.authUser!.userId;

    (async () => {
      // A rekey should only be triggerable by an existing member — but a
      // brand-new group (never had a sender-keys POST yet) has no
      // group_sessions/group_members rows at all. `recordRekey` itself
      // auto-provisions group_sessions (mirroring the sender-keys route),
      // so the membership check below only applies once the group
      // actually has members; a rekey for a genuinely nonexistent/empty
      // group is allowed through (there's nothing to authorize against
      // yet) rather than being a confusing dead end.
      const hasAnyMembers = await pool.query("SELECT 1 FROM group_members WHERE group_id = $1 LIMIT 1", [groupId]);
      if ((hasAnyMembers.rowCount ?? 0) > 0) {
        const isMember = await isGroupMember(groupId, userId);
        if (!isMember) {
          logWarn("Rejected rekey: not a group member", { groupId, userId });
          res.status(403).json({ success: false, error: `Not a member of group '${groupId}'.` });
          return;
        }
      }

      const newEpoch = await recordRekey(groupId, reason);
      logInfo("Group rekey recorded", { groupId, userId, reason, newEpoch });
      logAudit("group_rekeyed", { groupId, actorUserId: userId, reason, newEpoch }, true);
      res.json({ success: true, epoch: newEpoch });
    })().catch(next);
  },
);

export { groupKeyRegistryRouter };
