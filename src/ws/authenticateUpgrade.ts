// -----------------------------------------------------------------------------
// WebSocket upgrade-time authentication.
//
// Browsers' native WebSocket API can't set an Authorization header, so the
// JWT is passed as a `token` query-string parameter on the `/ws` upgrade
// request (e.g. `wss://host/ws?token=<jwt>`), which is the conventional
// approach for browser WS auth. The token is verified BEFORE the HTTP
// upgrade is accepted — an invalid/missing/expired token never reaches a
// WebSocket connection at all, it gets a plain HTTP 401 and the raw socket
// is destroyed.
//
// This module also applies IP-based "connect flood" rate limiting (abuse
// protection item: "Connection Flood Protection") — deliberately BEFORE
// JWT verification, so an attacker can't force us to do JWT-verification
// work an unbounded number of times per second from one source.
// -----------------------------------------------------------------------------

import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { config } from "../config.js";
import { AuthError, type AuthenticatedUser } from "../types/auth.types.js";
import type { JwtVerifier } from "../auth/jwtVerifier.js";
import { TokenBucketRateLimiter } from "../ratelimit/tokenBucket.js";
import { logWarn } from "../logger.js";
import { authFailuresTotal, rateLimitViolationsTotal } from "../metrics/definitions.js";

const connectFloodLimiter = new TokenBucketRateLimiter("ws-connect");
// Medium round 6 (ORB-B32): the tight limit is per user; the IP limit is
// only a loose flood guard, since many people can share one IP.
const connectIpLimiter = new TokenBucketRateLimiter("ws-connect-ip");

function getIp(request: IncomingMessage): string {
  const forwarded = request.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    return forwarded.split(",")[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded.length > 0) {
    return forwarded[0];
  }
  return request.socket.remoteAddress || "unknown";
}

function rejectUpgrade(socket: Duplex, status: number, statusText: string): void {
  // We're still at the raw-socket stage of the HTTP upgrade, before any
  // WebSocket framing exists, so a real HTTP response has to be written by
  // hand here rather than using res.status()/res.json().
  socket.write(`HTTP/1.1 ${status} ${statusText}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

export interface UpgradeAuthResult {
  ip: string;
  user: AuthenticatedUser;
}

/**
 * Runs connect-flood limiting + JWT verification for an incoming `/ws`
 * upgrade request. On failure, writes the appropriate HTTP response and
 * destroys the socket itself, and returns `null` (caller should stop).
 */
export async function authenticateUpgrade(
  request: IncomingMessage,
  socket: Duplex,
  jwtVerifier: JwtVerifier,
): Promise<UpgradeAuthResult | null> {
  const ip = getIp(request);

  if (!(await connectIpLimiter.consume(ip, config.wsRateLimits.connectIp))) {
    logWarn("Rejected WebSocket upgrade: connect rate limit exceeded", { ip, scope: "ip" });
    rateLimitViolationsTotal.inc({ surface: "ws", rule: "connect" });
    rejectUpgrade(socket, 429, "Too Many Requests");
    return null;
  }

  const url = new URL(request.url ?? "", `http://${request.headers.host}`);
  const token = url.searchParams.get("token") ?? "";

  try {
    const user = await jwtVerifier.verify(token);
    if (!(await connectFloodLimiter.consume(user.userId, config.wsRateLimits.connect))) {
      logWarn("Rejected WebSocket upgrade: connect rate limit exceeded", { ip, scope: "user" });
      rateLimitViolationsTotal.inc({ surface: "ws", rule: "connect" });
      rejectUpgrade(socket, 429, "Too Many Requests");
      return null;
    }
    return { ip, user };
  } catch (err) {
    const reason = err instanceof AuthError ? err.reason : "unknown";
    logWarn("Rejected WebSocket upgrade: authentication failed", { ip, reason });
    authFailuresTotal.inc({ surface: "ws", reason });
    rejectUpgrade(socket, 401, "Unauthorized");
    return null;
  }
}
