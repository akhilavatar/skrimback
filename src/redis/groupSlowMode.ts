// -----------------------------------------------------------------------------
// Improvements round 4 (CON-I34): slow mode for groups. A member's clock
// starts with their message; further messages wait until `seconds` pass.
// One big-group message is split by the sender into several frames sent
// together, so frames within BURST_MS of the first count as that same message.
// -----------------------------------------------------------------------------

import { redis } from "./client.js";

export const SLOW_MODE_BURST_MS = 2000;

const key = (conversationId: string, userId: string) => `group:${conversationId}:slow:${userId}`;

/** Pure rule, so it can be tested without Redis. */
export function slowModeDecision(windowStart: number | null, now: number, seconds: number): { allow: true; startNew: boolean } | { allow: false; retryAfterSeconds: number } {
  if (seconds <= 0 || windowStart === null) return { allow: true, startNew: seconds > 0 };
  const elapsed = now - windowStart;
  if (elapsed < 0 || elapsed >= seconds * 1000) return { allow: true, startNew: true };
  if (elapsed < SLOW_MODE_BURST_MS) return { allow: true, startNew: false };
  return { allow: false, retryAfterSeconds: Math.max(1, Math.ceil((seconds * 1000 - elapsed) / 1000)) };
}

/** Returns 0 when the message may go, or the seconds left to wait. Fails open if Redis is down. */
export async function checkSlowMode(conversationId: string, userId: string, seconds: number, now = Date.now()): Promise<number> {
  if (seconds <= 0) return 0;
  try {
    const raw = await redis.get(key(conversationId, userId));
    const decision = slowModeDecision(raw === null ? null : Number(raw), now, seconds);
    if (!decision.allow) return decision.retryAfterSeconds;
    if (decision.startNew) await redis.set(key(conversationId, userId), String(now), "PX", seconds * 1000);
    return 0;
  } catch {
    return 0;
  }
}
