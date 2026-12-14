// -----------------------------------------------------------------------------
// Assigns a request id to every HTTP request (for log correlation across a
// single request's lifecycle) and logs a structured line per response with
// status/latency/IP/user-agent — without ever logging headers/body
// contents (which could include the X-Session-Token used by keyRegistry.ts).
//
// Signaling Phase 5 additions:
//   - traceId: accepts an inbound `X-Trace-Id` header (propagated from an
//     upstream service, e.g. an ALB or another microservice), generating
//     one if absent — same idea as requestId, but meant to survive ACROSS
//     service boundaries rather than being scoped to just this hop.
//   - Both requestId and traceId are pushed into
//     src/logContext.ts's AsyncLocalStorage for the lifetime of this
//     request, so src/logger.ts automatically attaches them to every log
//     line emitted anywhere during that request's handling — including
//     deep in Redis/Postgres call sites — without those call sites
//     needing the `Request` object at all.
//   - HTTP request metrics (skrimchat_http_requests_total,
//     skrimchat_http_request_duration_seconds) — recorded here since this
//     middleware already computes duration and has the route/status at
//     `res.on("finish")`, the natural single wiring point rather than a
//     second parallel middleware recomputing the same thing.
// -----------------------------------------------------------------------------

import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { logInfo, logWarn } from "../logger.js";
import { runWithLogContext } from "../logContext.js";
import { httpRequestsTotal, httpRequestDurationSeconds } from "../metrics/definitions.js";

declare module "express-serve-static-core" {
  interface Request {
    requestId: string;
    traceId: string;
  }
}

/** Express route pattern (e.g. "/streams/:id/pause") when matched, or a bounded fallback for unmatched/404 paths — avoids per-arbitrary-path label cardinality in metrics. */
function routeLabelFor(req: Request): string {
  return req.route?.path ? `${req.baseUrl}${req.route.path}` : "unmatched";
}

export function requestContext(req: Request, res: Response, next: NextFunction): void {
  req.requestId = randomUUID();
  req.traceId = req.header("X-Trace-Id") || randomUUID();
  res.setHeader("X-Request-Id", req.requestId);
  res.setHeader("X-Trace-Id", req.traceId);

  const startedAt = process.hrtime.bigint();

  res.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    const route = routeLabelFor(req);
    const status = String(res.statusCode);

    httpRequestsTotal.inc({ route, method: req.method, status });
    httpRequestDurationSeconds.observe({ route, method: req.method, status }, durationMs / 1000);

    const meta = {
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      statusCode: res.statusCode,
      durationMs: Math.round(durationMs),
      ip: req.ip,
      userAgent: req.get("user-agent"),
    };

    if (res.statusCode >= 500) {
      logWarn("HTTP request completed with server error", meta);
    } else {
      logInfo("HTTP request completed", meta);
    }
  });

  runWithLogContext({ requestId: req.requestId, traceId: req.traceId }, next);
}
