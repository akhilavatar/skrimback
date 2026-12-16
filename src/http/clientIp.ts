import type { IncomingMessage } from "node:http";
import { config } from "../config.js";

/**
 * Medium round 11 (TRM-B11): the client's IP for per-IP rate limits.
 *
 * The old copies took the FIRST X-Forwarded-For entry, which the client
 * writes itself, so sending a new made-up value on each request dodged
 * every per-IP limit. A proxy (the ALB) APPENDS the address it saw, so the
 * trustworthy entry is the one `trustedProxyHops` places from the RIGHT.
 * With no proxy configured (TRUSTED_PROXY_HOPS=0) the socket address is used.
 */
export function clientIpFrom(request: IncomingMessage): string {
  const hops = config.trustedProxyHops;
  const socketIp = request.socket?.remoteAddress || "anonymous";
  if (hops <= 0) return socketIp;
  const header = request.headers["x-forwarded-for"];
  const raw = Array.isArray(header) ? header.join(",") : header;
  if (typeof raw !== "string" || raw.trim() === "") return socketIp;
  const parts = raw.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return socketIp;
  const idx = Math.max(0, parts.length - hops);
  return parts[idx] || socketIp;
}
