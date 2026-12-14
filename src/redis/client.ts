// -----------------------------------------------------------------------------
// Redis clients (Phase 6c).
//
// Two connections are needed, per ioredis's own requirement: a client that
// is in SUBSCRIBE mode can't issue any other command, so pub/sub needs a
// dedicated connection separate from the one used for ordinary commands
// (room membership hashes, seq keys, rate-limit buckets, PUBLISH itself).
//
//   - `redis`    — general-purpose commands (GET/SET/HSET/EVAL/PUBLISH/...).
//   - `redisSub` — dedicated subscriber connection (SUBSCRIBE/UNSUBSCRIBE +
//                  the "message" event). Never used for anything else.
//
// REDIS_URL is a SECRET in production (may embed an AUTH password) — it is
// never hardcoded, and at the ECS level must be injected into the task's
// environment from AWS Secrets Manager / SSM Parameter Store (see
// README.md). This module only ever reads it via `config`, never directly
// from `process.env`.
//
// TLS: enabled when NODE_ENV=production (config.redisTls) via the `tls`
// option. If REDIS_URL itself uses the `rediss://` scheme, ioredis already
// negotiates TLS from the URL and this option is redundant but harmless.
//
// Fault tolerance (Signaling Phase 2): both clients use an explicit,
// capped exponential-backoff `retryStrategy` (ioredis calls this after
// every dropped connection, with an increasing attempt counter, until it
// returns `null`/gives up — we never give up, so a prolonged Redis outage
// is retried indefinitely rather than leaving the client permanently
// disconnected). Every retry attempt, and every `reconnecting`/`ready`
// transition, is logged so a Redis outage is visible in the logs as it
// happens and as it recovers.
//
// INTENTIONAL DEGRADATION WHEN REDIS IS DOWN: this process does NOT crash
// or exit when Redis is unreachable, and existing WebSocket connections
// are NOT closed. What happens instead:
//   - `isRedisReachable()` starts failing, so `GET /ready` reports
//     `not_ready` — ECS/the ALB should stop routing NEW traffic to this
//     instance, without killing already-open WebSocket connections
//     (that's what distinguishes `/ready` from `/live`).
//   - Any in-flight room-join or relay operation that needs Redis (which
//     is effectively all of them — see src/redis/roomState.ts) will have
//     its Redis call reject once `maxRetriesPerRequest` is exhausted for
//     that command; every call site in this codebase awaits those calls
//     inside a try/catch or a `.catch` chain that logs and returns a
//     clean `{ type: "error", ... }` frame to the client (see
//     handleSocketMessage in server.ts), rather than hanging indefinitely
//     or throwing an uncaught exception.
//   - Once Redis recovers, the `retryStrategy` below reconnects
//     automatically (no restart needed) and normal operation resumes.
// -----------------------------------------------------------------------------

import { Redis, Cluster, type RedisOptions } from "ioredis";
import { config } from "../config.js";
import { logError, logInfo, logWarn } from "../logger.js";

/**
 * Unique id for this process/instance. Used to tag Redis pub/sub messages
 * with their origin, so an instance can recognize (and skip re-delivering)
 * its own published messages when they arrive back via subscription — see
 * src/redis/roomState.ts.
 *
 * Signaling Phase 5: now defined in src/instanceId.ts (re-exported here
 * unchanged) so src/logger.ts can also use it without a circular import.
 */
export { INSTANCE_ID } from "../instanceId.js";

/** Cap so a long-running outage doesn't back off to absurdly long waits. */
const MAX_RETRY_DELAY_MS = 20_000;
const BASE_RETRY_DELAY_MS = 500;

/**
 * Builds an ioredis `retryStrategy` for one of the two connections below.
 * Exponential backoff (base 500ms, doubling), capped at
 * MAX_RETRY_DELAY_MS, logged at warn level on every attempt — and never
 * gives up (always returns a delay, never `null`), since a signaling
 * server should keep trying to recover a dropped Redis connection for as
 * long as the process is running rather than settling into a permanently
 * broken state.
 */
function createRetryStrategy(connectionLabel: string) {
  return (attempt: number): number => {
    const delay = Math.min(BASE_RETRY_DELAY_MS * 2 ** Math.min(attempt, 6), MAX_RETRY_DELAY_MS);
    logWarn("Redis connection retry scheduled", { connection: connectionLabel, attempt, delayMs: delay });
    return delay;
  };
}

const baseOptions: RedisOptions = {
  maxRetriesPerRequest: 3,
  enableReadyCheck: true,
  retryStrategy: createRetryStrategy("command"),
  ...(config.redisTls ? { tls: {} } : {}),
};

// -----------------------------------------------------------------------------
// Signaling Phase 6: Redis Cluster/Sentinel READINESS ONLY — gated by
// REDIS_CLUSTER_MODE (default false), which is a no-op today since no
// cluster runs anywhere this app is deployed. When false (the default),
// `createClient` constructs the EXACT SAME single-node `new Redis(...)`
// this module always has — zero behavior change for every current
// deployment. When true, it constructs an ioredis `Cluster` client
// instead, pointed at REDIS_CLUSTER_NODES (comma-separated `host:port`
// pairs) — ioredis's `Cluster` implements the same command surface
// (GET/SET/HSET/PUBLISH/pipeline/etc.) as plain `Redis`, so every
// existing call site in this codebase (roomState.ts, presence.ts,
// connectionRegistry.ts, ...) works unchanged against either. Sentinel
// mode (a separate ioredis constructor option, `sentinels`) isn't wired
// in here specifically — a real deployment would choose EITHER Cluster
// OR Sentinel based on the actual Redis topology provisioned, not both;
// this readiness pass covers Cluster as the more common managed-Redis
// (e.g. ElastiCache Cluster Mode) shape, with Sentinel as a follow-up if
// the actual infra choice turns out to be self-managed Sentinel instead.
// -----------------------------------------------------------------------------

function parseClusterNodes(nodes: string[]): Array<{ host: string; port: number }> {
  return nodes.map((node) => {
    const [host, portRaw] = node.split(":");
    const port = Number(portRaw);
    return { host, port: Number.isFinite(port) ? port : 6379 };
  });
}

function createClient(): Redis | Cluster {
  if (config.redisClusterMode) {
    return new Cluster(parseClusterNodes(config.redisClusterNodes), {
      redisOptions: { ...(config.redisTls ? { tls: {} } : {}) },
    });
  }
  return new Redis(config.redisUrl, baseOptions);
}

export const redis: Redis | Cluster = createClient();

// A dedicated duplicate connection for SUBSCRIBE/UNSUBSCRIBE + the
// "message" event, per the ioredis pub/sub requirement described above.
// `Redis.duplicate()` and `Cluster.duplicate()` have different override-
// argument shapes, so this branches on the same flag `createClient` did,
// rather than trying to call `.duplicate()` polymorphically — in the
// default (non-cluster) case this preserves the EXACT original behavior
// (a distinctly-labeled "subscriber" retryStrategy, so retry attempts for
// the two connections aren't ambiguous in the logs).
export const redisSub: Redis | Cluster = config.redisClusterMode
  ? (redis as Cluster).duplicate()
  : (redis as Redis).duplicate({ retryStrategy: createRetryStrategy("subscriber") });

redis.on("error", (err: Error) => {
  logError("Redis client error (command connection)", { error: err.message });
});

redisSub.on("error", (err: Error) => {
  logError("Redis client error (subscriber connection)", { error: err.message });
});

redis.on("reconnecting", () => {
  logWarn("Redis client reconnecting", { connection: "command" });
});

redis.on("ready", () => {
  logInfo("Redis client ready", { connection: "command" });
});

redisSub.on("reconnecting", () => {
  logWarn("Redis client reconnecting", { connection: "subscriber" });
});

redisSub.on("ready", () => {
  logInfo("Redis client ready", { connection: "subscriber" });
});

/**
 * Lightweight connectivity check for readiness probes. Resolves true/false,
 * never throws.
 */
export async function isRedisReachable(): Promise<boolean> {
  try {
    const pong = await redis.ping();
    return pong === "PONG";
  } catch (err) {
    logError("Redis readiness check failed", { error: err instanceof Error ? err.message : String(err) });
    return false;
  }
}

export async function closeRedis(): Promise<void> {
  await Promise.allSettled([redis.quit(), redisSub.quit()]);
  logInfo("Redis connections closed");
}

