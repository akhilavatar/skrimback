// -----------------------------------------------------------------------------
// src/metrics/instrumentation.ts
//
// Signaling Phase 5: a small timing helper wrapped around Redis call
// sites in src/redis/roomState.ts (this service's highest-volume Redis
// usage — every join/leave/broadcast/relay touches it). Deliberately NOT
// a monkey-patch of ioredis's internal dispatch method: `pg`'s Pool.query
// (see src/db/pool.ts) is a single, stable, PUBLIC method every call site
// already goes through, safe to wrap once; ioredis has no equivalent
// single public chokepoint for "every command" without reaching into
// internals that could silently break across ioredis versions. Wrapping
// at these specific, well-chosen call sites instead is exactly what this
// phase's own instruction asked for — "wire in at the natural points" —
// and covers the overwhelming majority of this service's actual Redis
// command volume.
// -----------------------------------------------------------------------------

import { redisCommandLatencySeconds } from "./definitions.js";

export async function timeRedisCommand<T>(command: string, fn: () => Promise<T>): Promise<T> {
  const endTimer = redisCommandLatencySeconds.startTimer({ command });
  try {
    return await fn();
  } finally {
    endTimer();
  }
}
