// -----------------------------------------------------------------------------
// src/logContext.ts
//
// Signaling Phase 5: propagates `requestId`/`traceId` to every log line
// emitted during a request's lifecycle — including deep in Redis/Postgres
// call sites that have no direct access to the originating `Request`
// object — without threading them through every function signature in
// the codebase. Uses Node's built-in `AsyncLocalStorage`, which correctly
// follows the actual async call chain (awaited promises, callbacks,
// timers spawned within the request) rather than requiring explicit
// pass-through.
//
// src/middleware/requestContext.ts (existing) calls `runWithLogContext`
// once per HTTP request; src/logger.ts reads `getLogContext()` on every
// log call and merges it in automatically. Nothing outside these two
// files needs to change to get requestId/traceId on its log lines.
// -----------------------------------------------------------------------------

import { AsyncLocalStorage } from "node:async_hooks";

export interface LogContext {
  requestId?: string;
  traceId?: string;
}

const storage = new AsyncLocalStorage<LogContext>();

export function runWithLogContext<T>(context: LogContext, fn: () => T): T {
  return storage.run(context, fn);
}

export function getLogContext(): LogContext | undefined {
  return storage.getStore();
}
