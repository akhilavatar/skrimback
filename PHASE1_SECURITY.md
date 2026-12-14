# Signaling Phase 1 — Production Security

This document covers the changes made in this phase. Scope was security
only, per the phase brief: JWT auth, WS authn/authz, input validation,
rate limiting, HTTP hardening, env validation, structured logging,
centralized error handling, connection lifecycle, and abuse protection.
No relay logic, key-registry business logic, CORS policy, or the existing
graceful-shutdown mechanism were changed in behavior (shutdown was
extended, not altered — see below).

## Files added

| File | Why | Security concern addressed |
|---|---|---|
| `src/types/auth.types.ts` | `AuthenticatedUser`, `JwtClaims`, `AuthError` shared types. | Gives every auth-adjacent module (verifier, room authz, server) one typed contract instead of `any`. |
| `src/types/error.types.ts` | `StandardError` / `ErrorCode` shared shape. | Standardized error format (item 9) across HTTP and WS. |
| `src/auth/jwtVerifier.ts` | `JwtVerifier` class: decodes the JWT header first, pins verification to exactly the algorithm the header declares (never a multi-algorithm allowlist against one key), then verifies signature + exp + nbf + iss + aud via `jsonwebtoken`. | JWT Authentication (item 1). Alg-pinning specifically closes the "algorithm confusion" attack class. |
| `src/auth/revocation.ts` | `TokenRevocationChecker` interface + `NoopRevocationChecker`. | "Reject revoked tokens (prepare interface)" — a real check needs a shared store (Redis) that doesn't exist yet; this is the seam for it. |
| `src/auth/roomAuthorization.ts` | `RoomAuthorizationService` / `ClaimsBasedRoomAuthorizationService`, checking an optional `rooms` JWT claim. | Authorization (item 3): users can only join rooms they're claimed-authorized for. `ENFORCE_ROOM_CLAIM` controls strictness for backward compatibility. |
| `src/ws/authenticateUpgrade.ts` | Verifies the JWT (from a `?token=` query param) and applies IP-based connect-flood rate limiting, both *before* the HTTP→WS upgrade is accepted. | Authentication Middleware (item 2), Connection Flood Protection (item 11). |
| `src/ws/connectionRegistry.ts` | `ConnectionRegistry`: tracks and caps concurrent connections per authenticated user. | Connection Limits Per User (item 11). |
| `src/validators/messageSchemas.ts` | `zod` schemas for every WS message type (`join`, `leave`, `offer`, `answer`, `ice-candidate`, `call-decline`, `hangup`, `live-chat-message`, `reaction`, `heartbeat`) + a `validateMessage()` dispatcher. | Input Validation (item 4) — rejects malformed JSON shape, unknown types, oversized strings, invalid roomId/userId formats. |
| `src/ratelimit/tokenBucket.ts` | Generic reusable token-bucket (same algorithm the existing key-registry HTTP limiter already used, extracted so it's not reimplemented a third time). | Supports item 5 without duplicating logic (item 13/14: no duplicated logic). |
| `src/ratelimit/wsRateLimiter.ts` | `WsMessageRateLimiter`: one bucket per `(userId, messageType)`, sized from `config.wsRateLimits`. | Rate Limiting (item 5) — separate limits for join/offer/answer/candidate/chat/reaction/heartbeat, env-driven. |
| `src/middleware/httpSecurity.ts` | `applyHttpSecurity()`: `helmet()`, `compression()`, `express.json({ limit })`. | HTTP Security (item 6): security headers, disables `X-Powered-By`, request size limits. |
| `src/middleware/requestContext.ts` | Assigns a `requestId` to every HTTP request, logs method/path/status/duration/IP/user-agent on response finish. | Logging (item 8). |
| `src/middleware/errorHandler.ts` | `notFoundHandler`, `centralizedErrorHandler` — standardized 404/413/400/500 responses; never leaks stack traces. | Centralized Error Handling (item 9). |
| `src/utils/redact.ts` | Strips known-sensitive keys (`token`, `sdp`, `candidate`, prekeys, etc.) from any object before it's logged. | Logging (item 8) — "never log JWT, secrets, SDP, ICE candidates, private data." |

## Files modified

| File | What changed | Why |
|---|---|---|
| `src/config.ts` | Rewritten to validate `process.env` with a `zod` schema at import time; **fails fast (`process.exit(1)`) with a clear error listing every invalid/missing variable** if validation fails. Adds `jwt`, `httpJsonBodyLimit`, `wsHeartbeatIntervalMs`, `wsIdleTimeoutMs`, `wsMaxPayloadBytes`, `wsMaxConnectionsPerUser`, `wsMaxRateLimitViolations`, `wsRateLimits`, `enforceRoomClaim` to `AppConfig`. The existing fields (`port`, `nodeEnv`, `allowedOrigins`, `rateLimitMaxRequests`, `rateLimitWindowMs`) are unchanged in shape and default behavior. | Environment Validation (item 7); Secure Configuration (item 12) — nothing hardcoded, everything env-driven with schema-checked defaults. |
| `src/logger.ts` | `writeLog()` now runs `meta` through `redact()` before serializing. Function signatures (`logInfo`/`logWarn`/`logError`) are unchanged — this is a drop-in, backward-compatible change for every existing call site. | Logging (item 8) redaction, without touching any call site. |
| `src/server.ts` | See "server.ts changes" below — this is the file with the most integration work, since it's where WS connections, HTTP routes, and process lifecycle all live. | Items 1–3, 5, 8–11, 15. |
| `package.json` | Added `helmet`, `compression`, `jsonwebtoken`, `zod` (+ their `@types/*` dev deps). | Required by the above. |
| `README.md` | New "Security" section documenting auth, authorization, validation, rate limiting, hardening, logging, lifecycle, and error handling; env var table note; "Coming in later phases" updated (WS auth is now real; `X-Session-Token` verification and Redis-backed revocation remain pending). | Item 16 (documentation) + keeping docs in sync with behavior. |
| `.env.example` | Added all Phase 1 env vars with comments and defaults. | Item 12/7 — every new config surface is documented with a copy-pasteable example. |

## `server.ts` changes in detail

- **`/ws` upgrade handler**: now calls `authenticateUpgrade()` (connect-flood
  limit + JWT verify) before `wss.handleUpgrade()`. On failure, a plain
  HTTP 401/429 is written and the raw socket is destroyed — no WebSocket
  connection is ever created for an unauthenticated/flooding client. On
  success, it also checks `ConnectionRegistry.tryAcquire()` for the
  per-user connection cap before upgrading.
- **`wss.on("connection", ...)`**: the authenticated user (from the
  upgrade step) and a new `connectionId` are attached to two new
  connection-scoped maps, `connectionAuth` and `connectionMeta` (isAlive,
  lastActivityAt, rateLimitViolations, ip) — kept deliberately separate
  from the existing `clients` map, which (unchanged) only gets an entry
  once a `join` succeeds.
- **`handleJoin`**: signature now takes the authenticated `AuthenticatedUser`
  and uses `authUser.userId` (the JWT `sub`) as the only source of truth
  for identity — a client-supplied `userId` field is accepted on the wire
  (backward compat) but ignored. Adds a `roomAuthorizationService.canJoinRoom()`
  check before the room is joined. Everything after that point (room
  membership bookkeeping, `joined`/`user-joined`/viewer-count broadcasts)
  is byte-for-byte the same logic as before.
- **`handleRelay` / `handleLiveChatMessage`**: unchanged business logic;
  only the error responses now carry a `code` field.
- **New `handleReaction`**: mirrors `handleLiveChatMessage` — broadcasts a
  `reaction` message to the room. Added because "Reaction" is one of the
  message categories the phase brief calls out for auth/validation/rate
  limiting, and there was no existing handler for it.
- **`handleIncomingMessage`**: now runs every message through
  `validateMessage()` and `wsRateLimiter.allow()` before dispatch.
  Repeated rate-limit violations call `registerRateLimitViolation()`,
  which closes the connection (code `1008`) once
  `config.wsMaxRateLimitViolations` is reached — "disconnect abusive
  clients."
- **`handleSocketMessage`** (new wrapper): the actual "never crash on a
  malformed message" backstop — wraps `handleIncomingMessage` in
  try/catch, logs with `connectionId`/`userId` (never the raw payload),
  and sends the client an `INTERNAL_ERROR` frame instead of taking the
  process down.
- **HTTP app setup**: `applyHttpSecurity(app)` and `requestContext`
  replace the previous bare `app.use(express.json())`. `cors(...)` logic
  is verbatim-unchanged. `notFoundHandler` + `centralizedErrorHandler` are
  registered after all routes.
- **New endpoints**: `GET /live` (always 200 while the process is up) and
  `GET /ready` (503 once `isShuttingDown` is true) — `/health` is
  untouched. These give ECS/ALB separate liveness vs. readiness signals,
  particularly so the readiness probe can fail during connection draining
  without the liveness probe killing the task early.
- **Heartbeat/idle timeout**: a `setInterval` (period
  `config.wsHeartbeatIntervalMs`) pings every open connection; a
  connection that didn't answer the previous ping, or hasn't sent
  anything for `config.wsIdleTimeoutMs`, is `terminate()`d. This is new —
  the previous version had no heartbeat and relied solely on TCP/`ws`
  library defaults, so dead connections could linger in `clients`/`rooms`.
- **`ws.maxPayload`**: set from `config.wsMaxPayloadBytes` on the
  `WebSocketServer` constructor — oversized frames are rejected by the
  library itself (close code `1009`) before any application code runs.
- **Graceful shutdown**: the existing `shutdown()` function is unchanged
  in its core behavior (stop HTTP, close WS connections with `1001`, force
  exit after 10s) — it now additionally clears the heartbeat interval, and
  is now also invoked from a new `uncaughtException` handler (in addition
  to `SIGTERM`/`SIGINT`, which are unchanged). `unhandledRejection` is
  logged but does not trigger shutdown, since it doesn't necessarily
  indicate corrupted process state.

## Dependencies added

- `jsonwebtoken` (+ `@types/jsonwebtoken`) — JWT verification.
- `zod` — schema validation for both env config and WS message payloads.
- `helmet` — HTTP security headers.
- `compression` — HTTP response compression.
- `@types/compression` (dev only; `compression` itself ships without types).

## Environment variables added

All listed with defaults/comments in `.env.example`. Required (no default,
startup fails without them): `JWT_ISSUER`, `JWT_AUDIENCE`, and at least one
of `JWT_PUBLIC_KEY_RS256` / `JWT_PUBLIC_KEY_ES256`. Everything else
(`JWT_CLOCK_TOLERANCE_SEC`, `HTTP_JSON_BODY_LIMIT`,
`WS_HEARTBEAT_INTERVAL_MS`, `WS_IDLE_TIMEOUT_MS`, `WS_MAX_PAYLOAD_BYTES`,
`WS_MAX_CONNECTIONS_PER_USER`, `WS_MAX_RATE_LIMIT_VIOLATIONS`, all
`RATE_LIMIT_WS_*_MAX` / `RATE_LIMIT_WS_*_WINDOW_MS` pairs,
`ENFORCE_ROOM_CLAIM`) has a documented default and is optional.

## Compatibility with future phases

- **Phase 2 (Redis & scalability)**: every piece of new in-memory state
  (`connectionAuth`, `connectionMeta`, the rate-limit token buckets, the
  `ConnectionRegistry`'s per-user counts) follows the same
  accessor-function-hides-the-Map pattern already used for `rooms`/`clients`
  in `server.ts` and the key registry — none of it is touched directly by
  more than one module, so swapping backing storage stays localized.
  `TokenRevocationChecker` is already an interface for exactly this reason.
- **Phase 3 (calling)**: room-level authorization is in place; per-call
  invite ACLs are explicitly called out as a follow-up in
  `roomAuthorization.ts`'s comments once there's a call-invite datastore.
- **Phases 4–6 (streaming, monitoring, HA)**: structured logs
  (`requestId`/`connectionId`/`userId`/`roomId`) and the `/live`+`/ready`
  split are groundwork both rely on; nothing here assumes single-instance
  behavior beyond the state noted above (already documented as an existing
  constraint of the in-memory design, not a new one introduced by this
  phase).

## What was NOT changed

- Relay/broadcast logic, viewer-count logic, room membership bookkeeping.
- CORS policy/logic.
- The key-registry's own HTTP rate limiter and `X-Session-Token` check
  (`src/keyRegistry.ts`) — untouched; still a separate, narrower concern
  documented as a follow-up in the README.
- The overall project/folder layout — new code lives in new, narrowly-scoped
  files under `src/auth/`, `src/ws/`, `src/validators/`, `src/ratelimit/`,
  `src/middleware/`, `src/types/`, and `src/utils/`; no existing file was
  moved or renamed.
- Docker/compose/ECS-adjacent files from the previous phase — unchanged
  (the new dependencies are all in `dependencies`, not `devDependencies`,
  so the existing multi-stage `Dockerfile`'s `npm ci --omit=dev` in the
  runner stage picks them up with no Dockerfile edits needed).
