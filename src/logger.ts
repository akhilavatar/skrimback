// -----------------------------------------------------------------------------
// Minimal structured logger.
//
// Deliberately not using winston/pino here: this service only needs
// leveled, structured (JSON-line) log output to stdout/stderr, which is
// simple enough to implement in a few lines without pulling in an external
// dependency and its transport/config surface. If log volume or the need
// for things like log rotation, multiple transports, or sampling grows,
// swapping this module for pino (fast, ndjson-native) would be the natural
// upgrade — every call site here goes through logInfo/logWarn/logError, so
// that swap would be localized to this file.
//
// -----------------------------------------------------------------------------
// Signaling Phase 5 additions:
// -----------------------------------------------------------------------------
//   - LOG_LEVEL filtering (config.logLevel) — a line below the configured
//     threshold is never written at all (not even redacted/serialized),
//     so a noisy `logDebug` call site has zero cost in production unless
//     explicitly turned on.
//   - Every line now also carries `serviceInstance` (src/instanceId.ts)
//     and, when available, `requestId`/`traceId` — read automatically
//     from src/logContext.ts's AsyncLocalStorage rather than requiring
//     every call site to pass them explicitly. See that file's doc
//     comment for how the context gets populated (one
//     `runWithLogContext` call per HTTP request, in
//     src/middleware/requestContext.ts).
//   - `logAudit`: a distinct, always-emitted (regardless of LOG_LEVEL —
//     audit trail entries are compliance/security-relevant, not
//     diagnostic noise to be filtered) log stream for security/permission-
//     relevant events, tagged `logType: "audit"` so it's trivially
//     filterable in any log aggregation tool. See this repo's README for
//     the full list of what's audited and which events also have a
//     durable DB record (E1's `device_audit_logs`) vs. log-only.
// -----------------------------------------------------------------------------

import { redact } from "./utils/redact.js";
import { getLogContext } from "./logContext.js";
import { INSTANCE_ID } from "./instanceId.js";
import { config } from "./config.js";

type LogLevel = "debug" | "info" | "warn" | "error";

interface LogMeta {
  [key: string]: unknown;
}

const LEVEL_SEVERITY: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

function isLevelEnabled(level: LogLevel): boolean {
  return LEVEL_SEVERITY[level] >= LEVEL_SEVERITY[config.logLevel];
}

function writeLog(
  level: LogLevel,
  message: string,
  meta?: LogMeta,
  extraFields?: Record<string, unknown>,
  bypassLevelFilter = false,
): void {
  if (!bypassLevelFilter && !isLevelEnabled(level)) return;

  // Phase 1 (security): every meta object is redacted before it's
  // serialized, so a call site that (accidentally or otherwise) passes a
  // JWT, SDP body, ICE candidate, or key-registry secret never ends up in
  // log output. See utils/redact.ts for the exact key list.
  const context = getLogContext();

  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    serviceInstance: INSTANCE_ID,
    ...(context?.requestId ? { requestId: context.requestId } : {}),
    ...(context?.traceId ? { traceId: context.traceId } : {}),
    ...extraFields,
    ...(meta !== undefined ? { meta: redact(meta) } : {}),
  };

  const line = JSON.stringify(entry);

  if (level === "error") {
    console.error(line);
  } else {
    console.log(line);
  }
}

export function logDebug(message: string, meta?: LogMeta): void {
  writeLog("debug", message, meta);
}

export function logInfo(message: string, meta?: LogMeta): void {
  writeLog("info", message, meta);
}

export function logWarn(message: string, meta?: LogMeta): void {
  writeLog("warn", message, meta);
}

export function logError(message: string, meta?: LogMeta): void {
  writeLog("error", message, meta);
}

/**
 * Signaling Phase 5: audit trail for security/permission-relevant
 * events — device registration/revocation, room/stream creation,
 * permission/role changes, rekey events, admin actions (host transfer,
 * participant removal). Distinct from `logInfo` in two ways: it's tagged
 * `logType: "audit"` for filtering, and it's NEVER suppressed by
 * LOG_LEVEL (audit entries are a compliance/security record, not
 * diagnostic verbosity to be dialed down in production).
 *
 * `hasDurableRecord` documents whether this event ALSO has a durable
 * Postgres row elsewhere (e.g. Encryption Phase E1's
 * `device_audit_logs`, Phase 3b/4's `key_rotation_history`/
 * `group_key_rotation_history`) — for events without one, this log line
 * IS the only record, which is fine per this phase's own scope note, but
 * worth being explicit about at each call site rather than leaving it
 * ambiguous.
 */
export function logAudit(action: string, meta: LogMeta & { actorUserId?: string }, hasDurableRecord: boolean): void {
  writeLog("info", `AUDIT: ${action}`, meta, { logType: "audit", action, hasDurableRecord }, true);
}
