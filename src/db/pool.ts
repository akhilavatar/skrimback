// -----------------------------------------------------------------------------
// Postgres connection pool (Phase 6b).
//
// Single shared `pg` Pool for the process, built from `config.databaseUrl`
// (env: DATABASE_URL — see config.ts). Every other module that needs
// Postgres should import `pool` from here rather than constructing its own
// client/pool, so connection lifecycle and SSL behavior stay centralized.
//
// DATABASE_URL is a SECRET: it is never hardcoded, never logged, and in
// production must be injected into the ECS task's environment from AWS
// Secrets Manager / SSM Parameter Store (see README.md). This module only
// ever reads it via `config`, never directly from `process.env`.
//
// SSL: enabled automatically when NODE_ENV=production (config.databaseSsl).
// `rejectUnauthorized: false` is used because RDS's default certificate
// chain is frequently not present in minimal container base images; the
// connection is still encrypted in transit. If full chain verification is
// required, supply the RDS CA bundle via PGSSLROOTCERT and tighten this.
// -----------------------------------------------------------------------------

import { Pool } from "pg";
import { config } from "../config.js";
import { logError, logInfo } from "../logger.js";
import { postgresQueryLatencySeconds } from "../metrics/definitions.js";

// Signaling Phase 6 (performance pass): `pg`'s own default (`max: 10`,
// undocumented at the call site) is a reasonable ceiling for a low-traffic
// dev service but clearly undersized for this app's actual profile — a
// WebSocket signaling server whose HTTP surface (streamRegistry.ts/
// keyRegistry.ts/groupKeyRegistry.ts) and WS message handlers
// (server.ts) both issue Postgres queries concurrently, often many at
// once during a connection/join burst. Made explicit and configurable
// (rather than silently inherited from the library) so it's visible here
// and tunable per-environment without a code change; the default below
// (20) is a conservative bump from `pg`'s own default, not an arbitrary
// large number — right-sized for a single ECS task instance, with actual
// production tuning expected to follow real connection-count metrics
// (skrimchat_postgres_query_latency_seconds — see README's "Signaling
// Phase 6" section) rather than a guess.
export const pool = new Pool({
  connectionString: config.databaseUrl,
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : false,
  max: config.databasePoolMax,
  idleTimeoutMillis: config.databasePoolIdleTimeoutMs,
  connectionTimeoutMillis: config.databasePoolConnectionTimeoutMs,
});

// -----------------------------------------------------------------------------
// Signaling Phase 5: latency instrumentation. Wraps the ONE public method
// every call site in this codebase already uses (`pool.query`, always
// promise-style — never the callback overload, checked before adding
// this) rather than touching any of those call sites individually. The
// "operation" label is the first two whitespace-separated tokens of the
// query text (e.g. "SELECT FROM", "INSERT INTO", "UPDATE rooms") — bounded
// cardinality, unlike the raw SQL text (which would create a distinct
// timeseries per slightly-different query and per literal value if ever
// inlined instead of parameterized).
// -----------------------------------------------------------------------------

function operationLabelFor(queryTextOrConfig: unknown): string {
  const text =
    typeof queryTextOrConfig === "string"
      ? queryTextOrConfig
      : typeof queryTextOrConfig === "object" && queryTextOrConfig !== null && "text" in queryTextOrConfig
        ? String((queryTextOrConfig as { text: unknown }).text)
        : "unknown";
  const tokens = text.trim().split(/\s+/).slice(0, 2);
  return tokens.join(" ").toUpperCase() || "unknown";
}

const originalQuery = pool.query.bind(pool);
type AnyQueryFn = (...args: unknown[]) => unknown;
const instrumentedQuery: AnyQueryFn = (...args: unknown[]) => {
  const operation = operationLabelFor(args[0]);
  const endTimer = postgresQueryLatencySeconds.startTimer({ operation });
  const result: unknown = (originalQuery as AnyQueryFn)(...args);
  if (result instanceof Promise) {
    // `.finally()` returns a NEW promise, derived from (but distinct from)
    // `result` — when `result` rejects, that rejection propagates to this
    // derived promise too. `result` itself (returned below, unmodified) is
    // what every real caller awaits/catches, so ITS rejection is always
    // handled by them. But this derived promise is never awaited by
    // anyone, so a rejected query left it as a second, separate unhandled
    // rejection — which Node treats as fatal (crashes the whole process)
    // regardless of whether the caller correctly caught `result`. Found via
    // the ad hoc room-join fix's concurrency test: the host-claim race's
    // deliberate unique-violation catch (authorizationService.ts) crashed
    // the process on every lost race, even though that catch block was
    // working exactly as designed. The no-op .catch() here only silences
    // tracking on the unused derived promise; it does not affect `result`.
    result.finally(() => endTimer()).catch(() => {});
  } else {
    endTimer();
  }
  return result;
};
// `pg`'s Pool.query has several overloaded call signatures (text-only,
// text+values, config object, plus callback variants); this wrapper
// forwards args verbatim and only observes timing, so it's behaviorally
// identical to the original for every promise-style call site in this
// codebase (confirmed above, no callback-style usage exists) even though
// TypeScript can't express that generically across every overload —
// hence the cast here rather than fighting the overload set.
pool.query = instrumentedQuery as typeof pool.query;

pool.on("error", (err) => {
  // Errors on idle clients in the pool (e.g. connection dropped by the
  // server) surface here rather than throwing/crashing the process.
  logError("Unexpected Postgres pool error on idle client", { error: err.message });
});

// -----------------------------------------------------------------------------
// Signaling Phase 6: read-replica READINESS ONLY — no replica exists yet.
// `readPool` targets `config.databaseReadUrl` when an operator actually
// sets `DATABASE_READ_URL`; falls back to the exact same `pool` (this
// process's own primary-DB pool) when unset, which is precisely today's
// current, unchanged behavior. Nothing in this codebase imports/uses
// `readPool` yet — it's exported for a FUTURE phase to route read-only
// queries (e.g. streamRegistry.ts's discovery listing) through once a
// real replica is provisioned, without needing another round of plumbing
// then. Using it today, with no replica configured, is a correct no-op:
// every query still goes to the same primary database.
// -----------------------------------------------------------------------------

export const readPool: Pool = config.databaseReadUrl
  ? new Pool({
      connectionString: config.databaseReadUrl,
      ssl: config.databaseSsl ? { rejectUnauthorized: false } : false,
      max: config.databasePoolMax,
      idleTimeoutMillis: config.databasePoolIdleTimeoutMs,
      connectionTimeoutMillis: config.databasePoolConnectionTimeoutMs,
    })
  : pool;

/**
 * Lightweight connectivity check for readiness probes. Resolves true/false,
 * never throws.
 */
export async function isDatabaseReachable(): Promise<boolean> {
  try {
    await pool.query("SELECT 1");
    return true;
  } catch (err) {
    logError("Postgres readiness check failed", { error: err instanceof Error ? err.message : String(err) });
    return false;
  }
}

export async function closePool(): Promise<void> {
  await pool.end();
  // Only close readPool separately if it's actually a DIFFERENT Pool
  // instance (i.e. DATABASE_READ_URL is set) — when it's just an alias
  // for `pool` (today's default, no replica configured), calling `.end()`
  // on it again would throw ("Called end on pool more than once").
  if (readPool !== pool) {
    await readPool.end();
  }
  logInfo("Postgres pool closed");
}
