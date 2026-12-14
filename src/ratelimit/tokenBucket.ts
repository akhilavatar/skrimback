// -----------------------------------------------------------------------------
// Generic continuously-refilling token bucket — Redis-backed (Phase 6c).
//
// Previously an in-memory Map, correct only within a single process. Now
// backed by Redis so the same bucket is shared and enforced correctly
// across every ECS instance running this service. The read-refill-consume
// -write sequence is executed as a single Lua script (EVAL), so it's
// atomic even under concurrent requests from different instances hitting
// the same key at the same time — a plain GET-then-SET pair would have a
// race window a Lua script doesn't.
//
// Used by: the WS per-message-type rate limiter (src/ratelimit/wsRateLimiter.ts),
// the WS connect-flood limiter (src/ws/authenticateUpgrade.ts), and the
// HTTP key-registry rate limiter (src/keyRegistry.ts) — each instantiates
// this class with its own `keyPrefix` so their Redis keys never collide
// even though the underlying algorithm is identical.
// -----------------------------------------------------------------------------

import { redis } from "../redis/client.js";

export interface RateLimitRule {
  max: number;
  windowMs: number;
}

const TOKEN_BUCKET_SCRIPT = `
local key = KEYS[1]
local max = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local now = tonumber(ARGV[3])

local data = redis.call("HMGET", key, "tokens", "lastRefill")
local tokens = tonumber(data[1])
local lastRefill = tonumber(data[2])

if tokens == nil then
  tokens = max
  lastRefill = now
else
  local elapsed = now - lastRefill
  if elapsed > 0 then
    local refill = (elapsed / windowMs) * max
    tokens = math.min(max, tokens + refill)
    lastRefill = now
  end
end

local allowed = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
end

redis.call("HMSET", key, "tokens", tostring(tokens), "lastRefill", tostring(lastRefill))
redis.call("PEXPIRE", key, math.max(1, math.floor(windowMs * 2)))

return allowed
`;

export class TokenBucketRateLimiter {
  constructor(private readonly keyPrefix: string) {}

  private redisKey(key: string): string {
    return `ratelimit:${this.keyPrefix}:${key}`;
  }

  /** @returns true if the request is allowed (and consumes a token), false if rate-limited. */
  async consume(key: string, rule: RateLimitRule): Promise<boolean> {
    const result = await redis.eval(TOKEN_BUCKET_SCRIPT, 1, this.redisKey(key), rule.max, rule.windowMs, Date.now());
    return result === 1;
  }

  /** Drop a key's bucket, e.g. on disconnect, to bound memory growth. */
  async clear(key: string): Promise<void> {
    await redis.del(this.redisKey(key));
  }
}
