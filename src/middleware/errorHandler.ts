// -----------------------------------------------------------------------------
// Centralized HTTP error handler.
//
// Must be registered LAST, after all routes. Catches:
//  - Errors thrown/passed via next(err) from any route or middleware
//  - Body-parser errors (e.g. malformed JSON, oversized body from
//    express.json({ limit }) in httpSecurity.ts)
//  - Anything else that would otherwise crash the process or leak a raw
//    stack trace to the client.
// -----------------------------------------------------------------------------

import type { NextFunction, Request, Response } from "express";
import { logError } from "../logger.js";
import type { StandardError } from "../types/error.types.js";

interface HttpErrorLike {
  status?: number;
  statusCode?: number;
  type?: string;
  message?: string;
}

export function notFoundHandler(req: Request, res: Response): void {
  const body: StandardError = { code: "NOT_FOUND", message: "Not found.", requestId: req.requestId };
  res.status(404).json({ success: false, error: body });
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function centralizedErrorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const httpErr = err as HttpErrorLike;

  // express.json() body-parser errors surface with a `type` like
  // "entity.too.large" or "entity.parse.failed".
  if (httpErr?.type === "entity.too.large") {
    const body: StandardError = { code: "PAYLOAD_TOO_LARGE", message: "Request body too large.", requestId: req.requestId };
    res.status(413).json({ success: false, error: body });
    return;
  }
  if (httpErr?.type === "entity.parse.failed") {
    const body: StandardError = { code: "VALIDATION_ERROR", message: "Malformed JSON body.", requestId: req.requestId };
    res.status(400).json({ success: false, error: body });
    return;
  }

  logError("Unhandled error in HTTP request", {
    requestId: req.requestId,
    path: req.path,
    message: err instanceof Error ? err.message : String(err),
  });

  const status = typeof httpErr?.status === "number" ? httpErr.status : typeof httpErr?.statusCode === "number" ? httpErr.statusCode : 500;
  const body: StandardError = {
    code: "INTERNAL_ERROR",
    message: "An unexpected error occurred.",
    requestId: req.requestId,
  };
  res.status(status >= 400 && status < 600 ? status : 500).json({ success: false, error: body });
}
