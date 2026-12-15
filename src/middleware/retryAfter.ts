// -----------------------------------------------------------------------------
// SYS-B09: every "Too many requests" (429) answer carries a Retry-After
// header saying how many seconds to wait.
//
// Each request runs inside its own small store. When a TokenBucketRateLimiter
// turns a request away it notes how long until its next token frees up;
// when a route then answers 429, the header is filled from that note (or
// 60 seconds when no limiter left one). Routes don't have to change.
// -----------------------------------------------------------------------------

import { AsyncLocalStorage } from "node:async_hooks";
import type { NextFunction, Request, Response } from "express";

interface RetryStore {
  retryAfterMs: number;
}

const store = new AsyncLocalStorage<RetryStore>();

/** Called by the token bucket when it turns a request away. */
export function noteRateLimitWait(waitMs: number): void {
  const s = store.getStore();
  if (s && waitMs > s.retryAfterMs) s.retryAfterMs = waitMs;
}

export const DEFAULT_RETRY_AFTER_SECONDS = 60;

export function retryAfterHeader(req: Request, res: Response, next: NextFunction): void {
  const s: RetryStore = { retryAfterMs: 0 };
  const originalStatus = res.status.bind(res);
  res.status = ((code: number) => {
    if (code === 429 && !res.getHeader("Retry-After")) {
      const seconds = s.retryAfterMs > 0 ? Math.max(1, Math.ceil(s.retryAfterMs / 1000)) : DEFAULT_RETRY_AFTER_SECONDS;
      res.setHeader("Retry-After", String(seconds));
    }
    return originalStatus(code);
  }) as Response["status"];
  store.run(s, () => next());
}
