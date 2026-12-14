# skrimchat-signaling

A standalone WebSocket signaling server for WebRTC calling, extracted from the
skrimchat monolith. This service is pure backend — there is no frontend or UI
here, just an Express HTTP server (for health checks) and a WebSocket relay
that handles room membership and WebRTC signaling messages.

## What it does

- Exposes `GET /health` (liveness + basic state), `GET /live` (ECS liveness
  probe), and `GET /ready` (ECS readiness probe — flips to `503` during
  graceful shutdown so the load balancer stops routing new traffic).
- Exposes a WebSocket endpoint at `/ws`, authenticated via a JWT passed as
  a `token` query-string parameter on the upgrade request (e.g.
  `wss://host/ws?token=<jwt>` — browsers can't set custom headers on a
  WebSocket handshake, so this is the standard pattern). The JWT is
  verified (RS256/ES256, signature/exp/nbf/iss/aud) before the HTTP
  upgrade is even accepted; the authenticated `sub` claim is the only
  source of truth for a connection's user id from then on. See "Security"
  below. Once connected, clients can:
  - `join` a room (`roomId`; the server, not the client, supplies `userId`)
  - `leave` a room
  - relay `offer`, `answer`, `ice-candidate`, `call-decline`, and `hangup`
    messages to a specific peer or broadcast them to the rest of the room
  - send `live-chat-message` and `reaction` broadcasts to everyone in the room
  - send `heartbeat` and receive a `heartbeat-ack`
- Tracks a per-room viewer count and broadcasts updates as viewers join/leave (clients default to a neutral `"normal"` role unless they explicitly join as `"streamer"` or `"viewer"`, so regular calls aren't counted as viewers).
- Exposes key-registry HTTP endpoints (`POST /register-key`, `POST /keys/bundle`,
  `GET /keys/bundle/:userId`, `POST /keys/replenish`, `GET /key/:userId`) for
  registering and fetching public keys and prekey bundles, guarded by an
  in-memory token-bucket rate limiter (10 requests/minute/IP by default) and
  an `X-Session-Token` header check on the write endpoints that touch prekey
  bundles. See `src/keyRegistry.ts`.
- Restricts cross-origin access via CORS (for the HTTP endpoints) and an
  `Origin` header check on the WebSocket upgrade, both driven by the
  `ALLOWED_ORIGINS` environment variable — see the "Environment variables"
  section below.
- Emits structured (JSON-line) logs for startup, WebSocket connection
  open/close, rate-limit rejections, and 4xx/5xx responses from the
  key-registry routes. See `src/logger.ts`.
- Shuts down gracefully on `SIGTERM`/`SIGINT`: stops accepting new
  connections, closes open WebSocket connections with a clean close frame,
  then exits. See "Graceful shutdown" below.

All room/session state and key-registry state currently lives in memory on
the process (see the comments in `src/server.ts` and `src/keyRegistry.ts`).
This is fine for local development and a single instance, but it means state
is lost on restart and won't work across multiple instances.

## Running locally

```bash
npm install
npm run dev
```

Configuration is read from environment variables (see below). For local
development, copy `.env.example` to `.env` and adjust as needed — it's loaded
automatically via `dotenv` at startup.

The server listens on `PORT` (defaults to `4000`). You can verify it's up
with:

```bash
curl http://localhost:4000/health
```

### Environment variables

All environment-derived config is consolidated in `src/config.ts`, read once
at startup. See `.env.example` for a copy-pasteable template.

| Variable                   | Default        | Description |
| --------------------------- | -------------- | ----------- |
| `PORT`                      | `4000`         | Port the HTTP + WebSocket server listens on. |
| `NODE_ENV`                  | `development`  | Set to `production` in production. Affects the default CORS behavior. |
| `ALLOWED_ORIGINS`           | *(unset)*      | Comma-separated list of allowed origins for CORS and the WebSocket upgrade `Origin` check (e.g. `https://skrimchat.com,https://staging.skrimchat.com`). If unset: all origins are allowed outside production, and all cross-origin requests are rejected (with a startup warning logged) when `NODE_ENV=production`. |
| `RATE_LIMIT_MAX_REQUESTS`   | `10`           | Token-bucket capacity for the key-registry rate limiter (requests). |
| `RATE_LIMIT_WINDOW_MS`      | `60000`        | Time window (ms) over which the token bucket fully refills. |
| `DATABASE_URL`              | *(required)*   | Postgres connection string. **Secret** — see "Postgres" below. |
| `REDIS_URL`                 | *(required)*   | Redis connection string. **Secret** — see "Redis" below. |
| `ROOM_TTL_SECONDS`          | `86400`        | TTL applied to a room's Redis membership hash — see "Redis" → "Signaling Phase 2" below. |
| `CALL_RING_TIMEOUT_MS`      | `45000`        | Ring-timeout duration (ms), client-driven — see "Signaling Phase 3a" below. |

**Phase 1 (security) variables** — JWT verification, HTTP/WS hardening,
connection lifecycle, and per-message-type rate limits.
`COGNITO_REGION`, `COGNITO_USER_POOL_ID`, and `COGNITO_APP_CLIENT_ID` are
**required**; the process fails fast at startup (schema-validated via `zod`
in `src/config.ts`) if they're missing or malformed. These identify the
Cognito user pool/app client whose JWKS endpoint tokens are verified
against — the issuer URL and JWKS URI are derived from them, not set
separately. See `.env.example` for the full list with defaults and
comments.

Note on secrets: `COGNITO_REGION` / `COGNITO_USER_POOL_ID` /
`COGNITO_APP_CLIENT_ID` are configuration, not secrets — Cognito's JWKS
public keys are public by design, so there's no Secrets Manager involvement
for JWT verification. `DATABASE_URL` and `REDIS_URL` (see "Postgres" and
"Redis" below), by contrast, **are** secrets (they can embed a DB password /
Redis AUTH password) and must be injected as environment variables sourced
from AWS Secrets Manager / SSM Parameter Store at the ECS task-definition
level — never a file checked into the repo, never hardcoded, never logged.

### Postgres

**Phase 6b** adds a Postgres-backed datastore for room membership, call
invites, and end-to-end-encryption key material — replacing the in-memory
`Map`s used for the key registry and the claims-based room authorization
from earlier phases.

- **`DATABASE_URL`** (required): a standard `postgresql://` connection
  string, read via `src/config.ts` (schema-validated, fails fast at startup
  if missing) and consumed by the single shared `pg` Pool in
  `src/db/pool.ts`. SSL is enabled automatically when `NODE_ENV=production`.
- **Local development**: `docker compose up` starts a local `postgres`
  service alongside the signaling server (see "Running with Docker" below).
  With the defaults in `.env.example`, the connection string is:
  ```
  DATABASE_URL=postgresql://skrimchat:skrimchat@localhost:5432/skrimchat_signaling
  ```
- **Production**: `DATABASE_URL` for the real (RDS) instance must be stored
  in AWS Secrets Manager or SSM Parameter Store and injected into the ECS
  task definition's environment at deploy time. It is never committed to
  this repo, never hardcoded in source, and never logged (the structured
  logger in `src/logger.ts` redacts known secret-shaped keys, but the
  discipline starts with not passing it anywhere loggable in the first
  place).
- **Schema & migrations**: managed with `node-pg-migrate`, migration files
  live in `migrations/`. Tables created by the initial migration: `rooms`,
  `room_members`, `call_invites`, `public_keys`, `prekey_bundles`.

  ```bash
  # Apply all pending migrations
  npm run migrate:up

  # Roll back the most recent migration
  npm run migrate:down
  ```

  Both scripts read `DATABASE_URL` from the environment (via `.env`
  locally, or the process environment in CI/CD), same as the app itself.

### Encryption Phase E1: identity & key management

**Key infrastructure only** — no X3DH, Double Ratchet, Sender Keys, MLS, or
message/call encryption lives here or anywhere else in this repo yet. E1
extends the EXISTING `public_keys` / `prekey_bundles` tables (migration
`1731500000000_e1-devices-and-key-rotation`) rather than creating a
parallel key-storage system:

- **Multi-device**: a new `devices` table (`device_id`, `user_id`,
  `device_name`, `device_type`, `platform`, `registered_at`,
  `last_seen_at`, `status` — `active` / `revoked` / `deactivated`).
  `public_keys` and `prekey_bundles` both gained a `device_id` column, and
  their primary key widened from `(user_id)` to `(user_id, device_id)` —
  each device has its own identity key + prekey bundle now, not one per
  user.
- **Rotation/expiration**: `prekey_bundles` gained
  `signed_prekey_created_at`, `signed_prekey_expires_at`, and
  `signed_prekey_grace_period_ends_at` (nullable; the last one is set on
  each `POST /keys/rotate` call and marks how long the just-replaced key
  should still be treated as acceptable elsewhere).
- **Append-only logs** (metadata only — no key material, ever):
  `key_rotation_history` (who/when a signed prekey was rotated, plus the
  previous key's timing) and `device_audit_logs` (registered / revoked /
  etc., with an `actor_user_id` and free-form `metadata` jsonb).
- **Backward compatibility**: every pre-E1 route (`POST /register-key`,
  `POST /keys/bundle`, `GET /keys/bundle/:userId`, `POST /keys/replenish`,
  `GET /key/:userId`) keeps its exact request/response shape, but now
  accepts an OPTIONAL `deviceId` (body field for POST routes, `?deviceId=`
  query param for GET routes). Omitting it falls back to a per-user
  synthetic `legacy-{userId}` device id — the E1 migration backfills a
  matching `devices` row for every user who already had rows in
  `public_keys`/`prekey_bundles`, so existing data and existing clients
  keep working unmodified.

**New routes** (`src/keyRegistry.ts`, same rate-limiting /
`X-Session-Token` pattern as the existing routes — see "Security" below;
validation via `src/validators/keySchemas.ts`; signature verification via
`src/services/keyCryptoService.ts`):

| Route | Purpose |
| --- | --- |
| `POST /devices/register` | Registers a device + its identity key + initial signed prekey. The server verifies the signed prekey's Ed25519 signature against the submitted signing identity public key — it never generates key material itself. |
| `POST /devices/revoke` | Marks a device `revoked`; logs to `device_audit_logs`. |
| `GET /devices` | Lists the authenticated user's devices, paginated (`?userId=&page=&pageSize=`). |
| `POST /keys/rotate` | Rotates a device's signed prekey: verifies the new signature against the signing identity ALREADY on file for that device (never a signing key supplied fresh in the same request), logs to `key_rotation_history`, and sets a grace period on the replaced key. |

All client-submitted key material is base64-encoded raw bytes: Ed25519
public keys and X25519 public keys are 32 bytes, Ed25519 signatures are 64
bytes — validated for exact decoded length per algorithm before any
signature check runs.

**Client-side**: the web client (`skrimchat-app`, Vite/React) generates and
stores all of this key material via `src/lib/e2e/keyStorage.ts` — WebCrypto
`CryptoKeyPair`s generated with `extractable: false`, persisted as live key
handles in IndexedDB (never `localStorage`, never an exported/serializable
form of a private key). That module's `KeyStorageBackend` interface is
written to be implementable by a future native client against
platform secure storage without any call sites changing — only the web
implementation exists today.

### Redis

**Phase 6c** adds Redis as the shared, cross-instance backbone that lets
this service run as MULTIPLE ECS instances behind a load balancer instead
of just one. Three things moved from in-memory `Map`s to Redis:

1. **Room/session state.** Room membership (who's in which room, with what
   role) lives in a Redis hash `room:{roomId}:members` (field = `userId`,
   value = JSON `{role, instanceId}`), so any instance can answer "who's in
   this room" regardless of which instance actually holds a given member's
   WebSocket connection. A WebSocket object itself can never leave the
   process that accepted it, so each instance also keeps a small
   **local-only** in-memory index (which of ITS sockets belong to which
   room) purely to know who to call `.send()` on — see
   `src/redis/roomState.ts` for the split. Per-user sequence-number
   tracking (replay/duplicate detection on signaling messages) similarly
   moved to a Redis key `seq:{userId}` with a 1-hour TTL.
2. **Cross-instance relay (Pub/Sub).** When a message needs to reach a room
   (broadcast) or a specific member (offer/answer/ice-candidate/etc.), the
   originating instance delivers directly to its own local members AND
   publishes to Redis channel `room:{roomId}`. Every instance subscribes to
   a room's channel only while it has at least one local member in that
   room (subscribing on that member's first join, unsubscribing when the
   last one leaves), so a published message reaches every OTHER instance
   with local members of that room, which deliver it to theirs. Each
   published message is tagged with the originating instance's id so that
   instance recognizes (and skips) its own echo instead of double-delivering
   to sockets it already handled directly.
3. **Rate limiting.** Both the WS per-message-type limiter
   (`src/ratelimit/wsRateLimiter.ts`), the WS connect-flood limiter
   (`src/ws/authenticateUpgrade.ts`), and the HTTP key-registry limiter
   (`src/keyRegistry.ts`) now share the same Redis-backed
   `TokenBucketRateLimiter` (`src/ratelimit/tokenBucket.ts`, each with its
   own key prefix so they don't collide) instead of a per-process Map. The
   refill-and-consume sequence runs as a single Lua script (`EVAL`), so
   it's atomic even when two instances hit the same bucket at the same
   instant.

- **`REDIS_URL`** (required): a standard `redis://` (or `rediss://` for
  TLS) connection string, read via `src/config.ts` (schema-validated, fails
  fast at startup if missing) and consumed by the shared `ioredis` clients
  in `src/redis/client.ts`. TLS is enabled automatically when
  `NODE_ENV=production`.
- **Local development**: `docker compose up` starts a local `redis` service
  alongside `postgres` and the signaling server (see "Running with Docker"
  below). With the defaults in `.env.example`:
  ```
  REDIS_URL=redis://localhost:6379
  ```
- **Production**: the real `REDIS_URL` (e.g. an ElastiCache endpoint,
  possibly with an AUTH password) must be stored in AWS Secrets Manager or
  SSM Parameter Store and injected into the ECS task definition's
  environment at deploy time — never committed to this repo, never
  hardcoded in source, never logged. Provisioning that ElastiCache cluster
  itself is outside this repo's scope (see "Coming in later phases").
- **Migrations are unaffected**: `npm run migrate:up` / `migrate:down`
  still only touch Postgres (see "Postgres" above); Redis has no schema to
  migrate.

#### Signaling Phase 2: room TTL, presence, connection registry, fault tolerance

Additive on top of Phase 6c's Redis foundation above — none of the
mechanics described there changed. Key infrastructure only, same as
before: no calls, streaming, encryption, or Prometheus/CloudWatch metrics
live here (metrics export is Phase 5; this phase only adds two trivial
local counters to `GET /health`, see below).

- **Room TTL safety net.** `room:{roomId}:members` now carries a TTL
  (`ROOM_TTL_SECONDS`, default 86400 = 24h), applied via `EXPIRE` alongside
  every `HSET`, and refreshed on any join, leave, or relay/broadcast
  activity in that room (`src/redis/roomState.ts`). Without this, a room
  whose last member's connection died on a crashed instance (no clean
  "leave") would keep its Redis hash forever; now it self-cleans after
  `ROOM_TTL_SECONDS` of inactivity. An actively-used room's TTL keeps
  getting pushed out indefinitely — only a truly abandoned one expires.
- **Presence** (`src/redis/presence.ts`) — separate from room membership:
  a per-user key `presence:{userId}` holding one of `online`, `offline`,
  `busy`, `in_call`, `away`, with a TTL tied to the heartbeat interval
  (`~2 × WS_HEARTBEAT_INTERVAL_MS`, floor 5s). `online` is set on WS
  connect, `in_call` on joining a room, and `busy`/`away` on an explicit
  client-sent `presence-update` WS message (the only two statuses a client
  can request directly — see `src/validators/messageSchemas.ts`).
  `offline` is never written explicitly: it's simply what a missing/expired
  key means, refreshed on every heartbeat (both the server's WS ping/pong
  and an app-level `heartbeat` message) and left to expire naturally on
  disconnect or heartbeat timeout — no separate offline-detection job
  exists or is needed. Exposed as a small async function
  (`getPresence(userId)`) for other modules to query; there's no new HTTP
  route for it in this phase.
- **Distributed connection registry** (`src/redis/connectionRegistry.ts`)
  — extends (doesn't replace) the existing LOCAL, per-instance
  `clients`/`localUserSockets` maps in `src/redis/roomState.ts` with a
  Redis hash per connection, `connection:{connectionId}`, holding
  `userId`, `deviceId` (omitted if not available from the auth context),
  `roomId` (present only while joined to a room), `serverInstance`,
  `connectedAt`, and `lastHeartbeatAt`. Written on connect, updated on
  every heartbeat and room join/leave, deleted on clean disconnect (and
  TTL'd the same way as presence, so a crashed instance's records don't
  linger). Nothing in the current relay/join/leave logic reads from this
  registry — it exists for future operational visibility (Phase 5) and
  future multi-device call routing (Phase 3).
- **Redis fault tolerance.** Both `redis` and `redisSub`
  (`src/redis/client.ts`) use an explicit, capped exponential-backoff
  `retryStrategy` (500ms base, doubling, capped at 20s, logged at warn
  level on every attempt) and never give up retrying. `reconnecting` and
  `ready` transitions are also logged. **Intentional degradation when
  Redis is down**: this process does NOT crash or exit, and existing
  WebSocket connections are NOT closed — `GET /ready` starts reporting
  `redis_unreachable` (so the ALB/ECS stops routing new traffic here
  without killing live connections), and any in-flight room-join or relay
  operation that needs Redis fails cleanly with a `{ type: "error", ... }`
  frame back to the client once its retries are exhausted, rather than
  hanging or throwing uncaught. Once Redis recovers, clients reconnect
  automatically and normal operation resumes with no restart needed.
- **No ALB sticky sessions required.** Because Redis is the authoritative
  store for room membership and (as of this phase) presence and connection
  metadata — not any single instance's memory — any instance can serve any
  client at any time; a client's requests/WebSocket connections don't need
  to keep landing on the same instance. If this ever looks like a gap
  worth "fixing" later, it isn't: sticky sessions would be solving a
  problem this architecture doesn't have.
- **Minimal counters.** `GET /health` now also reports
  `localActiveConnections` (this instance's own `WebSocketServer` client
  count) and `localActiveRooms` (how many rooms this instance currently has
  at least one local member in). Both are cheap, LOCAL-only numbers — not
  cluster-wide totals, and not exported to Prometheus/CloudWatch (that's
  Phase 5).

### Security

- **Authentication**: the WebSocket upgrade at `/ws` requires a `token`
  query parameter containing an AWS Cognito **access token** signed with
  RS256 or ES256. Tokens are verified against Cognito's live JWKS endpoint
  (`https://cognito-idp.<region>.amazonaws.com/<user-pool-id>/.well-known/jwks.json`)
  — never a statically configured key — via `src/auth/cognitoJwksClient.ts`
  (built on `jwks-rsa`), which resolves the correct signing key by the
  token's `kid` header, caches keys, and rate-limits lookups. Because keys
  are fetched live and cached rather than pasted into config, Cognito's
  periodic key rotation is handled automatically — no manual key updates,
  no silent rejection of valid tokens after rotation. Signature,
  expiration, not-before, issuer, and `client_id` (Cognito access tokens'
  audience-equivalent claim) are all verified (`src/auth/jwtVerifier.ts`)
  before the connection is accepted; the algorithm from the token's own
  header is used to select which key/algorithm to verify with and is
  pinned for that single verification (never a multi-algorithm allowlist
  against one key), to close off algorithm-confusion attacks. A
  `TokenRevocationChecker` interface exists (`src/auth/revocation.ts`) with
  a no-op default — a later phase can inject a Redis-backed implementation
  without touching the verifier. Identity (`sub`) is only ever trusted
  from the verified token — never from any client-supplied field.
- **Identity**: the authenticated JWT's `sub` claim is the *only* source of
  truth for a connection's user id. A client-supplied `userId` field on a
  `join` message (kept for backward compatibility with older clients) is
  accepted on the wire but never trusted or used.
- **Authorization**: room joins are checked against real room membership in
  Postgres (`room_members` table, `src/services/authorizationService.ts` —
  Phase 6b), replacing the earlier claims-based `rooms` JWT claim check
  (`src/auth/roomAuthorization.ts`, kept unused as a documented fallback
  reference). Signaling messages (offer/answer/ice-candidate/etc.) can only
  be sent to peers within the sender's own already-authorized room.
- **Input validation**: every inbound WS message is validated against a
  `zod` schema for its declared type (`src/validators/messageSchemas.ts`)
  — unknown types, malformed JSON, and out-of-shape payloads are rejected
  with a structured `{ type: "error", code, message }` frame.
- **Rate limiting & abuse protection**: separate token-bucket limits per
  message type (join/offer/answer/candidate/chat/reaction/heartbeat) and a
  separate IP-based connect-flood limit at the upgrade stage, both
  env-configurable. Phase 6c moved these (and the HTTP key-registry
  limiter) to a shared Redis-backed token bucket (see "Redis" above), so
  the limits are enforced correctly across every ECS instance, not just
  per-process. Clients that keep exceeding limits are disconnected after
  `WS_MAX_RATE_LIMIT_VIOLATIONS` violations. Concurrent connections per
  user are capped at `WS_MAX_CONNECTIONS_PER_USER` (still per-instance —
  see "Out of scope" below), and oversized frames are rejected at the `ws`
  library level via `WS_MAX_PAYLOAD_BYTES`.
- **HTTP hardening**: `helmet` security headers, `compression`, and a
  request body size limit (`HTTP_JSON_BODY_LIMIT`) are applied to every
  HTTP response (`src/middleware/httpSecurity.ts`), on top of the existing
  strict CORS allowlisting.
- **Logging**: every log line includes a timestamp, level, and message;
  HTTP requests get a `requestId` (`X-Request-Id` response header) and WS
  connections get a `connectionId`, both carried through subsequent log
  lines for that request/connection. Log metadata is automatically
  redacted (`src/utils/redact.ts`) so JWTs, SDP bodies, ICE candidates, and
  key-registry secrets never reach stdout.
- **Connection lifecycle**: a heartbeat (WS ping/pong) runs every
  `WS_HEARTBEAT_INTERVAL_MS`; a connection that doesn't respond to the
  previous ping, or has sent nothing for `WS_IDLE_TIMEOUT_MS`, is
  terminated and cleaned up (room membership, rate-limit state, connection
  count) to prevent memory leaks.
- **Error handling**: a centralized Express error handler
  (`src/middleware/errorHandler.ts`) standardizes HTTP error responses; the
  WebSocket message loop is wrapped so a malformed message or unexpected
  exception never crashes the process or takes down other connections. An
  `uncaughtException` triggers the same graceful shutdown as `SIGTERM`
  rather than continuing from a potentially-corrupted state.

**Out of scope for this phase** (see `src/services/authorizationService.ts`
for details): per-call invite ACLs are backed by `call_invites` in Postgres
but not yet wired into the offer/answer relay path (that's a later phase,
to avoid touching relay logic in this one). Also out of scope for Phase 6c
specifically: `ConnectionRegistry`'s per-user concurrent-connection cap
(`WS_MAX_CONNECTIONS_PER_USER`, `src/ws/connectionRegistry.ts`) is still an
in-memory, per-instance count — with multiple instances, a user could have
up to `WS_MAX_CONNECTIONS_PER_USER` connections on EACH instance rather
than that many total. Moving it to Redis, and the duplicate-connection-in-
same-room fix, are both later follow-ups (Phase 6d).

### Build for production

```bash
npm run build
npm start
```

`npm run build` compiles TypeScript from `src/` into `dist/`, and `npm start`
runs the compiled server with plain Node.

### Running with Docker

Build the image:

```bash
docker build -t skrimchat-signaling .
```

Run it (loading config from a local `.env` file, see `.env.example`):

```bash
docker run -p 4000:4000 --env-file .env skrimchat-signaling
```

Or, for local development, use docker-compose (builds from the local
`Dockerfile`, loads `.env` automatically, and also starts local `postgres`
and `redis` services — dev only; see "Postgres" and "Redis" above):

```bash
docker compose up --build
```

The `signaling` service waits for both `postgres`'s and `redis`'s
healthchecks before starting. In production, Postgres and Redis are managed
RDS / ElastiCache instances, not these compose services — see "Postgres"
and "Redis" above for how `DATABASE_URL` / `REDIS_URL` are supplied there.

The image is a multi-stage build (a `builder` stage that compiles
TypeScript, and a slim `runner` stage with only production dependencies)
and runs as a non-root user. It exposes a `HEALTHCHECK` against `GET
/health`.

### Graceful shutdown

The server listens for `SIGTERM` and `SIGINT`. On receipt, it stops accepting
new connections, sends a clean close frame (code `1001`, "Server shutting
down") to every open WebSocket connection, closes the HTTP server, and exits.
If shutdown hasn't completed within 10 seconds, the process force-exits
instead of hanging.

## Signaling Phase 3a: call-lifecycle message types

New WS message types, all flowing through the SAME relay path as the
existing offer/answer/ice-candidate/hangup/call-decline (same seq/
timestamp validation, same relay-to-target-or-broadcast mechanics in
`handleRelay` — unmodified in this phase):

| Type | Purpose |
| --- | --- |
| `ice-restart` | Relayed like `ice-candidate`; carries new ICE credentials for an in-progress restart without a full call restart. |
| `renegotiate-offer` / `renegotiate-answer` | Relayed like `offer`/`answer`; used for adding/removing tracks (e.g. starting screen share) without a full call restart. |
| `call-busy` | Sent by an invitee already in another call; relayed to the caller. |
| `call-timeout` | Sent by a client after `CALL_RING_TIMEOUT_MS` with no answer; relayed to the caller. **Client-driven only** in this pass — this server doesn't track pending-call state (the `call_invites` table exists from Phase 6b but isn't wired into the live relay path), so there's no server-side timer to enforce; this just relays the client's own observation. |
| `call-cancel` | Caller cancels before the callee answers; relayed to the callee. |

## Signaling Phase 3b: host/moderator roles, room capacity, room lock

Extends the EXISTING `rooms` / `room_members` tables and
`PostgresRoomAuthorizationService` (migration
`1731600000000_3b-room-roles-capacity-lock`) rather than adding parallel
ones:

- **`room_members.role`** now has a CHECK constraint: `'host' | 'moderator'
  | 'member'` (previously unconstrained free-form text, and nothing wrote
  to it yet, so this was a safe additive constraint).
- **`rooms.capacity`** (nullable int — null means unlimited) and
  **`rooms.locked`** (boolean, default false) are new columns.
- **Join authorization** (`canJoinRoom`) now has two paths: an existing
  `room_members` row always authorizes a rejoin (bypassing both lock and
  capacity below); a user with NO existing row is authorized only if the
  room is unlocked AND `room_members` isn't already at `capacity`. A
  first-time join authorized this second way gets a `room_members` row
  provisioned automatically (`ensureRoomMembership`, called from
  `handleJoin` — a no-op for an existing row).
- **Host/moderator-only actions**, authorized via
  `isHostOrModerator`/`canLockRoom`/`canMuteParticipant`/
  `canRemoveParticipant` (`room_members.role IN ('host','moderator')`),
  rejecting with a clear error otherwise:
  - `host-lock-room` / `host-unlock-room` — toggles `rooms.locked`,
    broadcasts `room-lock-changed`.
  - `host-mute-participant` — broadcasts `participant-mute-changed`
    (relay only; actually muting the target's own mic is a client
    concern).
  - `host-remove-participant` — deletes the target's `room_members` row
    and force-disconnects their live connection (reusing Phase 6d's
    `disconnectExistingConnection`, src/ws/duplicateJoinGuard.ts), then
    broadcasts `participant-removed`.

## Encryption Phase E3: group key distribution metadata (Sender Keys)

**Distribution metadata only** — this server never sees plaintext Sender
Key material or plaintext group message content. Every Sender Key is
generated client-side and distributed to each recipient individually,
already encrypted via that pairwise 1:1 Double Ratchet session
(Encryption Phase E2); this repo only stores/relays the resulting opaque
ciphertext blobs and tracks epoch/rotation bookkeeping, via new tables
(migration `1731700000000_e3-group-encryption`) and a new router,
`src/groupKeyRegistry.ts`:

- **`group_sessions`** (`group_id`, `current_epoch`, `rekey_reason`) — a
  PARALLEL concept from `rooms`/`room_members` (Phase 6b/3b): this repo's
  `rooms` are ephemeral WebRTC call/signaling rooms, not persistent
  messaging groups, and there's no existing groups/communities table
  anywhere in this schema to extend. `group_id` is expected to be
  whatever id skrimchat-app's own group/community concept already uses.
- **`group_members`** (`group_id`, `user_id`, `device_id`, `role`) — reuses
  `room_members`' role convention (`'host'|'moderator'|'member'`) via its
  own check constraint.
- **`sender_key_distributions`** — one row per (sender device, recipient
  device) pair per epoch; `encrypted_sender_key_blob` is opaque ciphertext,
  never decoded server-side.
- **`group_key_rotation_history`** — append-only, metadata only (no key
  material): `group_id`, `epoch`, `reason`
  (`join`/`leave`/`removal`/`manual`/`scheduled`/`compromise`), `rotated_at`.

**New routes**, all requiring a REAL verified Cognito JWT
(`src/middleware/requireJwtAuth.ts` — the same `JwtVerifier`/JWKS logic the
WS upgrade path already uses, NOT `keyRegistry.ts`'s placeholder
`X-Session-Token`-presence check, which is intentional and unchanged for
that file's existing routes):

| Route | Purpose |
| --- | --- |
| `POST /groups/:groupId/sender-keys` | Stores the caller's current-epoch Sender Key distributions (one encrypted blob per recipient device). Auto-provisions `group_sessions`/the caller's own `group_members` row on first use. |
| `GET /groups/:groupId/sender-keys?deviceId=...` | Returns AND CONSUMES (deletes) this device's pending distributions in one transaction — a distribution is only ever returned once, mirroring Phase E1's one-time-prekey consumption pattern. |
| `POST /groups/:groupId/rekey` | Records a new epoch + rotation-history entry. Actual key generation/redistribution happens client-side (`skrimchat-app`'s `src/lib/e2e/senderKeys.ts`) — this is purely the server-side epoch counter/audit log. |

## Signaling Phase 4: live streaming (lifecycle, discovery, chat/reactions, guest flow)

**Signaling/data-plane work only** — no monitoring/metrics/tracing,
recording, transcoding, or CDN optimization, and no actual SFU/media-server
integration (see the scaling caveat below).

A "live stream" IS a room (`rooms.room_type` =
`'public_stream'|'private_stream'|'community_stream'`) — this extends the
existing `rooms`/`room_members` tables (migration
`1731800000000_4-stream-lifecycle`) rather than a parallel concept:

- **`rooms`** gained `status` (`scheduled|live|paused|ended`),
  `scheduled_at`/`started_at`/`ended_at`, `category`, `visibility`
  (`public|followers_only|subscribers|private_invite|community`), `min_age`.
- **`stream_hosts`** (new): multi-host with invite/accept semantics
  (`primary_host|co_host`) — kept separate from `room_members.role`
  (Phase 3b's call-moderation model), since a stream's host concept needs
  invite/accept and that one doesn't. A stream's hosts are ALSO
  provisioned as `room_members` host/moderator, so Phase 3b's existing
  lock/mute/remove authorization keeps working for them.
- **`stream_chat_settings`** (new): `slow_mode_seconds`, `pinned_message_id`.

**New REST routes** (`src/streamRegistry.ts`, real Cognito JWT via
`requireJwtAuth`, same as Encryption Phase E3): `POST /streams` (scheduled
or immediate), `POST /streams/:id/{start,pause,resume,end}` (validated
status transitions), `GET /streams` (category/visibility/status filter,
pagination, `sort=trending` = current Redis viewer count — no real
trending algorithm, per scope), and `POST /streams/:id/co-hosts/{invite,accept}`
/ `POST /streams/:id/host-transfer` / `DELETE /streams/:id/hosts/:userId`.
Visibility enforcement: this service has no social graph, so
`GET /streams` accepts a caller-supplied `authorizedCreatorIds` list
(who the caller follows/subscribes to/shares a community with) rather
than inventing one — see `streamSchemas.ts`'s doc comment.

**New WS message types**, same Redis-distributed relay pattern as
existing types: `stream-chat-message` (slow mode via a Redis-backed
per-room-per-user token bucket, with a 30s Redis-cached read-through of
`stream_chat_settings` to avoid a Postgres round trip per message),
`pin-message`/`unpin-message`/`set-slow-mode` (host/co-host/moderator-only
— `src/services/streamAuthorizationService.ts`), `reaction-burst`
(ephemeral, never persisted — aggregated server-side per emoji per
`REACTION_AGGREGATION_WINDOW_MS` window in Redis, flushed as ONE broadcast
per window via a `SET NX` flush-guard so exactly one instance flushes each
bucket cluster-wide), and `guest-request`/`guest-approve`/`guest-reject`
(promotes a viewer's WS-level Role to `"streamer"` —
`src/redis/roomState.ts`'s `updateRoomMemberRole`, cross-instance-safe).
`rejoin-stream` is a thin, same-behavior wrapper around the existing
`join` handler (checked first — `join` already resumes an existing session
correctly; this just lets a reconnecting client express that intent
distinctly).

Viewer count on pause/resume reuses the EXISTING broadcast
(`src/services/viewerCountBroadcaster.ts`, extracted from server.ts so
the new REST lifecycle routes can call it too without a circular import) —
`pause` sends `{count: 0, paused: true}`, `resume`/`start` broadcast the
real current count.

**Scaling caveat (read this before assuming Phase 4 alone gets you to
"millions of viewers"):** this phase is signaling/data-plane only — actual
media still flows over the full-mesh WebRTC approach from Signaling Phase
3e, which the Phase 3g `mediaServerAdapter.ts` interface already exists to
eventually replace, but has NO real SFU/media-server backend wired in yet
(mediasoup/LiveKit/IVS integration is explicitly out of scope for this
phase). Every piece of Phase 4's signaling/data-plane logic (chat, guest
flow, reactions, viewer counts, lifecycle) is written to be SFU-ready —
none of it assumes mesh-only participants — but true massive-scale viewer
counts require that future media-server phase, not this one.

## Encryption Phase E4: media frame encryption — no signaling changes needed

Encryption Phase E4 (end-to-end MEDIA encryption via WebRTC Insertable
Streams, layered on top of native DTLS-SRTP) is almost entirely a
`skrimchat-app` client-side concern. This phase's own instructions asked
for exactly one thing here: expose the DTLS certificate fingerprint
through existing call-setup signaling messages **if it isn't already
carried** — checked first, and it already is: `a=fingerprint:<algorithm>
<value>` (RFC 8122) is a mandatory part of every SDP body, and this
repo's `offer`/`answer`/`renegotiate-offer`/`renegotiate-answer` message
schemas already carry the FULL SDP (`src/validators/messageSchemas.ts`'s
`sdp: z.object({type, sdp}).passthrough()`). **No signaling schema or
server-side code changed for this phase** — the fingerprint was already
flowing through every offer/answer exchange, same as it always has.
(The client-side helper that extracts it back out of that SDP for
display/verification purposes — `extractDtlsFingerprint`/
`getDtlsCertificateFingerprint` — lives in skrimchat-app's
`src/lib/e2e/calling/webrtc.ts`.)

Three things worth restating plainly, since they matter for how this
phase's value should be understood:
- DTLS-SRTP is already native to every `RTCPeerConnection` — there is no
  DTLS-SRTP "implementation" anywhere in this project. Phase 3a's
  existing ICE-restart flow already re-establishes it correctly on
  reconnect; nothing about that changed here.
- No real SFU exists yet (only the `mediaServerAdapter.ts` interface stub
  from Signaling Phase 3g). Calls remain full-mesh peer-to-peer, so media
  already terminates only at genuine participants' browsers regardless of
  Phase E4. Phase E4's frame-level encryption is the mechanism that makes
  a FUTURE SFU integration safe (forwarding already-encrypted frames,
  never seeing plaintext or keys) — it doesn't protect against anything
  mesh topology didn't already protect against today.
- Insertable Streams support is inconsistent across browsers; skrimchat-app's
  `mediaEncryption.ts` detects this and falls back to standard
  DTLS-SRTP-only transport with a one-time (not per-frame) log — a call
  never fails or behaves differently because that capability is missing.

## Signaling Phase 5: monitoring, observability, metrics

**Scope clarification, stated explicitly per this phase's own
instructions:** this repo can expose metrics, structured logs, and trace
spans. It **cannot** create actual CloudWatch alarms, Grafana dashboards,
or alert-routing (PagerDuty/SNS/etc.) — those are AWS infrastructure/IaC
artifacts (Terraform/CDK, Grafana provisioning) that consume what this
phase exposes but live in a **separate deployment repo**. Everything below
is built for that later infra work to consume; alert *thresholds* are
documented here as recommendations, not implemented as real alerts.

### Metrics (`GET /metrics`, Prometheus text exposition format)

Gated by `METRICS_ENABLED` (default `true`). Not authenticated — Prometheus
scrapers typically can't present a Cognito JWT — so **network-level
restriction is the actual protection layer**: in the ALB/security-group
layer, allow only your internal scraper's source (an ADOT/Prometheus
collector), not the public internet. This is an infra concern this app
cannot enforce on its own; stated here as a recommendation, not
implemented.

All metrics are prefixed `skrimchat_` and registered against one shared
`prom-client` `Registry` (`src/metrics/registry.ts`), which also runs
`collectDefaultMetrics` (Node/process: event loop lag, GC pauses, heap/RSS,
CPU — not hand-rolled, prom-client's own implementation).

| Metric | Type | What it measures | Recommended alert |
| --- | --- | --- | --- |
| `skrimchat_active_websocket_connections` | Gauge | Open WS connections on this instance | Sudden drop to near-zero across all instances simultaneously — see runbook below |
| `skrimchat_active_rooms` | Gauge | Rooms with ≥1 local member on this instance | Informational; watch for unbounded growth (leak) |
| `skrimchat_active_calls` | Gauge | Approximate connected-call count (see metric's own code comment on why it's an approximation in group/mesh calls) | Informational |
| `skrimchat_active_streams` | Gauge | Streams with `status='live'` | Informational |
| `skrimchat_ws_messages_total{type,direction}` | Counter | Every WS message processed | Watch for a specific `type` spiking disproportionately (possible abuse) |
| `skrimchat_http_requests_total{route,method,status}` | Counter | HTTP requests | 5xx rate > 1% over 5 min — investigate |
| `skrimchat_auth_failures_total{surface,reason}` | Counter | JWT auth failures (ws/http) | **Spike — possible credential-stuffing.** Compare against normal baseline; a sudden multi-x increase from a small set of IPs (check ALB/WAF logs) warrants investigation |
| `skrimchat_authorization_failures_total{action}` | Counter | Authenticated-but-not-permitted rejections | Sustained high rate on one `action` — possible privilege-escalation probing |
| `skrimchat_validation_errors_total{surface,type}` | Counter | Payload validation failures | Spike after a deploy — likely a client/server schema mismatch, roll back |
| `skrimchat_rate_limit_violations_total{surface,rule}` | Counter | Rate-limit rejections | Sustained violations from one user — abuse; broad spike across many users — possible DDoS |
| `skrimchat_ice_events_total{type,outcome}` | Counter | ice-restart/renegotiate-offer/renegotiate-answer relayed | **ICE-restart rate > 5% of active calls over 5 min — investigate TURN reachability** (this server only relays; it has no visibility into whether the restart itself succeeded — see the metric's code comment) |
| `skrimchat_reconnects_total{kind}` | Counter | Duplicate-connection replacements + explicit rejoin-stream | Spike correlated with a deploy — check for a client-side regression forcing reconnect loops |
| `skrimchat_http_request_duration_seconds{route,method,status}` | Histogram | HTTP latency | P99 > 1s sustained on a non-trending-list route — investigate |
| `skrimchat_ws_room_join_latency_seconds` | Histogram | join message → joined response | P99 > 500ms — check Postgres/Redis latency (below) first |
| `skrimchat_call_setup_time_seconds` | Histogram | room join → first successful answer | **P99 call-setup time > 3s — investigate** (check ICE/TURN, then Redis relay latency) |
| `skrimchat_redis_command_latency_seconds{command}` | Histogram | Redis command latency | **Sustained > 50ms — investigate** (network, Redis CPU/memory pressure, or a noisy-neighbor on shared infra) |
| `skrimchat_postgres_query_latency_seconds{operation}` | Histogram | Postgres query latency, by coarse operation (`SELECT FROM`, `INSERT INTO`, etc. — not raw SQL, to bound cardinality) | P99 > 100ms sustained — check for a missing index or connection-pool exhaustion |

### Structured logging

Every log line (`src/logger.ts`) is one JSON object to stdout/stderr,
carrying `timestamp`, `level`, `message`, `serviceInstance`
(`src/instanceId.ts` — which process emitted this), and, whenever emitted
during an HTTP request's lifecycle, `requestId`/`traceId` — auto-injected
via `src/logContext.ts`'s `AsyncLocalStorage`, so even a log line deep in
a Redis/Postgres call site (with no access to the `Request` object at all)
still carries them. `LOG_LEVEL` (default `info`) filters what's written at
all — a below-threshold call costs nothing (not even serialized).

`traceId` accepts an inbound `X-Trace-Id` header (propagated from an
upstream service/ALB) or generates one if absent, and is echoed back on
every response via the same header — useful for a client/upstream service
correlating its own logs with this service's.

**Audit trail**: `logAudit(action, meta, hasDurableRecord)` — a distinct,
`logType: "audit"`-tagged stream, NEVER suppressed by `LOG_LEVEL`
(compliance/security records aren't diagnostic verbosity to dial down).
Covers: device registration/revocation (`device_${action}` — durable
record: E1's `device_audit_logs` table, `hasDurableRecord: true`), stream
creation/lifecycle (`stream_created`/`stream_${start,pause,resume,end}` —
log-only, `hasDurableRecord: false`, though `rooms.status` itself is the
durable state, just not an append-only audit log of *who* did it), co-host
management (`stream_cohost_*` — log-only), group rekey
(`group_rekeyed` — durable record: `group_key_rotation_history`,
`hasDurableRecord: true`), and room/participant permission changes
(`room_lock_changed`, `participant_mute_changed`, `participant_removed`,
`guest_approved` — all log-only, `hasDurableRecord: false`, since none of
these have a dedicated history table today — `room_members`/Redis role
state reflects the CURRENT state, not a history of changes to it).

### Distributed tracing (OpenTelemetry)

Gated by `TRACING_ENABLED` (default **false**, unlike `METRICS_ENABLED`'s
default true) — tracing has real overhead and a real infrastructure
dependency (an OTLP collector actually running), so it's opt-in.
`src/telemetry/otel.ts` initializes the SDK; `src/instrument.ts` (now the
actual process entrypoint — `package.json`'s `dev`/`start` scripts point
here, not directly at `server.ts`) makes sure it starts before `http`/
`express`/`ioredis`/`pg` are ever imported, since auto-instrumentation
works by patching those modules at import time.

Auto-instrumentation via `@opentelemetry/auto-instrumentations-node` (the
standard metapackage bundling the `http`/`express`/`ioredis`/`pg`
instrumentations this phase asked for, among others — `fs`/`dns` are
explicitly disabled, low operational value here) covers HTTP requests,
Express routing, and every Redis/Postgres call automatically. **Manual
spans** (this phase's own explicit requirement, since auto-instrumentation
has no concept of "a WebSocket message" as a unit of work): one per
inbound WS message (`ws.message.<type>`, `src/server.ts`'s
`handleSocketMessage`), and one for the call-setup flow specifically
(`call.setup`, spanning from a room's first `join` to its first
successful `answer` — necessarily started in one message handler and
ended in a later, separate one, so the `Span` object itself is carried
across that gap rather than using the usual same-callback
`startActiveSpan` pattern).

Exports via OTLP/HTTP (`OTEL_EXPORTER_OTLP_ENDPOINT`) — vendor-neutral by
design: point it at a local collector, Jaeger's OTLP receiver, or AWS
X-Ray via the OTel/X-Ray exporter behind an ADOT Collector, without this
code caring which.

### Operational runbook

**WS connection drop spike** (`skrimchat_active_websocket_connections`
falling sharply across instances):
1. Check `/ready` on affected instances — degraded Postgres/Redis often
   precedes connection drops (a client can't rejoin cleanly).
2. Check `skrimchat_reconnects_total` — a spike alongside the drop
   suggests clients ARE reconnecting (transient network blip, self-healing)
   rather than abandoning.
3. Check recent deploys — a bad build can crash-loop connections.

**Redis failure** (`/ready`'s `redis: "degraded"`, or
`skrimchat_redis_command_latency_seconds` spiking):
1. This service degrades gracefully (documented since Phase 2) — it
   won't crash, but room state/rate-limiting/pub-sub relay all depend on
   Redis, so expect join/relay failures cluster-wide, not just on one
   instance.
2. Check Redis's own CPU/memory/connection-count metrics (outside this
   service).
3. `/health`'s `localActiveConnections`/`localActiveRooms` still work
   during a Redis outage (local-only counters) — useful to confirm the
   PROCESS is alive even if Redis-dependent functionality isn't.

**Auth failure spike** (`skrimchat_auth_failures_total`):
1. Check whether it's concentrated on one `reason` label (e.g.
   `token_expired` cluster-wide after an unrelated outage — clients
   retrying with stale tokens — vs. `invalid_signature`, more consistent
   with credential-stuffing).
2. Check source IP concentration (ALB/WAF logs, not this service).
3. Confirm Cognito's own status — a JWKS-fetch failure here would surface
   as auth failures too, not just bad credentials.

## Signaling Phase 6: performance, high availability, production hardening

**Scope clarification, stated explicitly per this phase's own
instructions:** significant portions of a "production hardening" ask are
AWS infrastructure/IaC concerns — multi-region routing, ECS Auto Scaling
policies, IAM roles, VPC/subnet/security-group design, Secrets Manager/
Parameter Store wiring, blue-green deployment orchestration, actual
disaster-recovery execution. **No code in this repo implements any of
those** — they live in Terraform/CDK and AWS console configuration, in a
separate deployment repo. What follows is split cleanly into **code
changes actually made** (this section) and **documentation/
recommendations for a human or IaC layer to implement** (the guides
below) — nothing here should be read as "done" just because a paragraph
describes it.

### Code changes made

**Performance:**
- Redis round-trips reduced via pipelining (`redis.pipeline()...exec()`)
  everywhere a write was immediately followed by an independent EXPIRE/
  read that didn't depend on its result: `roomState.ts`'s
  `addClientToRoom` (HSET+EXPIRE, was 2 round trips, now 1) and
  `removeClientFromRoom` (HDEL+HLEN, was up to 3, now up to 2); all three
  write paths in `connectionRegistry.ts` (`registerConnection`,
  `touchConnectionHeartbeat`, `setConnectionRoom`). The rate limiter
  (`ratelimit/tokenBucket.ts`) was already correctly atomic via a single
  Lua script — reviewed, no change needed.
- Missing index found and added: `rooms` had none beyond its primary key,
  despite Phase 4's discovery queries (`streamRegistry.ts`) filtering on
  `status`/`created_by`/`category` and sorting by `created_at` on every
  call — migration `1731900000000_6-rooms-discovery-indexes` adds
  `(status, created_at)`, `created_by`, `category`. Every other
  actually-queried column across every table was reviewed and found
  already covered by an existing primary key or index from earlier
  phases — see that migration's own doc comment for the one exception
  (`call_invites`) and why it wasn't indexed (a currently-dormant code
  path, not yet wired into the live relay flow).
- pg Pool sizing made explicit and bumped from the library's own default
  (`max: 10`, undersized for this app's concurrency profile) to a
  configurable default of 20 (`DATABASE_POOL_MAX`), with explicit idle/
  connection timeouts. ioredis has no equivalent "pool" concept to size
  (single persistent connection with an internal command queue) — noted
  as a real distinction, not an oversight.
- Heartbeat interval (30s) / idle timeout (60s) reviewed against sensible
  production defaults (matches common ALB/NLB WebSocket keepalive
  practice) — already correctly tuned, left unchanged per "don't change
  working values arbitrarily."

**WebSocket optimization:**
- permessage-deflate compression added, gated by `WS_COMPRESSION_ENABLED`
  (default **false** — this app's traffic is mostly small, frequent
  messages that compress poorly relative to the CPU cost; an operator
  with a bandwidth-constrained deployment can enable and measure against
  their own traffic).
- Backpressure handling added at `roomState.ts`'s `sendToSocket` — the
  ONE function every outgoing message already funnels through. A
  connection whose `bufferedAmount` exceeds `WS_MAX_BUFFERED_BYTES`
  (default 1MB) is closed (code 1008) rather than letting its send queue
  grow unbounded.
- Idle-connection cleanup **verified, not changed** — empirically
  confirmed (a small standalone test against the real `ws` library, not
  just read the code) that `socket.terminate()` correctly fires the
  local `"close"` event, so the existing cleanup handler (Redis state,
  presence, connection registry) already runs for every connection the
  heartbeat sweep terminates. No gap found.

**Redis/Postgres resilience readiness (code-level only, no cluster/replica exists):**
- `redis/client.ts`: `REDIS_CLUSTER_MODE` (default false) conditionally
  constructs an ioredis `Cluster` client instead of plain `Redis` —
  zero behavior change when unset (the exact same single-node
  construction as before). Every existing call site works unchanged
  against either, since `Cluster` implements the same command surface.
- `db/pool.ts`: `DATABASE_READ_URL` (optional) constructs a separate
  `readPool`; falls back to being a plain alias for `pool` when unset —
  today's exact behavior. Nothing in this codebase routes any query
  through `readPool` yet (no query is currently marked "read-only-safe
  to send to a replica") — that's a real follow-up once a replica
  actually exists, noted as such rather than guessed at here.

**Code quality:**
- Fixed a real dotenv-ordering bug this phase's own review surfaced:
  `instrument.ts` (Phase 5's new entrypoint) transitively evaluates
  `config.ts` (via `telemetry/otel.ts`) BEFORE `server.ts`'s
  `import "dotenv/config"` had ever run, so a local `.env` file's
  `TRACING_ENABLED`/`OTEL_*` values were silently ignored for `npm run
  dev`. Fixed by moving `dotenv/config` to load first in `instrument.ts`.
  Production is unaffected (ECS injects real env vars directly, no
  `.env` file involved).
- Extracted `src/utils/httpResponse.ts`'s `sendValidationError` and
  applied it to `groupKeyRegistry.ts`'s three identical inline
  `"Invalid groupId"` responses — a small, safe, no-behavior-change
  consolidation. The broader duplication (many more ad-hoc
  `res.status(400).json(...)` calls across `keyRegistry.ts`/
  `streamRegistry.ts`/`groupKeyRegistry.ts`, several with subtly
  different shapes) is listed as technical debt below rather than
  risked in a wholesale refactor.
- Dependency review: no unused runtime dependencies found (every
  `package.json` entry has at least one real import) — `dotenv` looked
  unused at first grep (only a bare side-effect import,
  `import "dotenv/config"`) but is genuinely used; see the ordering fix
  above. Dead-code sweep (every exported name cross-referenced against
  the rest of the codebase) found no unreferenced exports — a handful of
  `z.infer`-derived validator types looked unused in isolation but are
  legitimate public API surface for a validator module (kept).
- Added a `.gitignore` — **there wasn't one at all**, a real gap given
  this project's own documented pattern of a local `.env` file holding
  real secrets (`DATABASE_URL`, `REDIS_URL`) for dev use.
- `npm audit`: 2 high-severity findings, both the same transitive `glob`
  CLI command-injection advisory via `node-pg-migrate` (a dev-only
  dependency, and `glob` is used here as a library, not its vulnerable
  CLI path — real-world exposure is low). `npm audit fix` made no change
  (confirmed by re-running audit after) — the actual fix requires a
  `node-pg-migrate` major bump (7.x → 8.x/9.x-alpha), listed below as a
  recommendation, not applied automatically, per this phase's own
  "don't auto-apply major bumps" instruction.
- TLS-on-Postgres/Redis-in-production re-verified correct after this
  phase's own changes (both `pool` and the new `readPool`; both the
  single-node and new Cluster-mode Redis paths).
- One race condition reviewed and found genuine but narrow, listed as
  technical debt below (`duplicateJoinGuard.ts`'s check-then-act
  duplicate-connection replacement) — everywhere else reviewed
  (`tokenBucket.ts`'s rate limiter, `roomState.ts`'s local bookkeeping)
  was already correct (the rate limiter via an atomic Lua script; the
  local per-instance Maps have no cross-instance race by construction).

### Identified technical debt (found, not fixed — judgment calls or broader refactors)

1. **`duplicateJoinGuard.ts`'s check-then-act race**: `disconnectExistingConnection` reads the existing membership record, decides an action, but the actual NEW connection's write happens later in a SEPARATE function call (`addClientToRoom`). Two near-simultaneous joins for the same (roomId, userId) could interleave in a way that transiently misreports which instance "owns" the connection. **Self-healing** (the eventual force-disconnect message and the unconditional HSET overwrite in `addClientToRoom` mean this never permanently corrupts state or leaks a connection), but a fully airtight fix would need a single atomic Lua script covering both the check and the claim, similar to the rate limiter's approach. Narrow window, low real-world likelihood (requires near-simultaneous joins from the same user), not fixed here to avoid a risky change under this phase's time budget.
2. **Duplicated HTTP validation-response patterns**: beyond the one safe consolidation made (`groupKeyRegistry.ts`'s three identical messages), `keyRegistry.ts` and `streamRegistry.ts` each still have their own ad-hoc `res.status(400).json(...)` call sites, several with subtly different shapes (extra fields, zod-issue-based messages). A full consolidation is a reasonable follow-up but needs case-by-case review to avoid silently changing a response shape some client already depends on.
3. **`node-pg-migrate` major-version bump** needed to clear the 2 `npm audit` findings (dev-only dependency; low real-world exposure — see above). Recommend testing `8.x`/`9.x-alpha` against this repo's existing `.cjs` migration files before adopting, given the alpha tag on the 9.x line.
4. **`call_invites`'s three-column lookup** (`hasActiveInvite` in `authorizationService.ts`) has no composite index covering `(room_id, inviter_id, invitee_id)` — not added in this pass because that code path isn't wired into the live offer/answer relay flow yet (documented since Phase 6b); indexing a currently-dormant query felt premature. Revisit once/if it's actually wired in.
5. **`unhandledRejection` doesn't trigger graceful shutdown** (only `uncaughtException` does) — an existing, consistent design choice (unhandled rejections are logged and the process continues), not necessarily wrong, but worth a deliberate team decision rather than leaving it as an incidental asymmetry.

## Scaling guide (ECS/IaC — recommendations, not implemented here)

- **Target-tracking metrics**: this app already exposes
  `skrimchat_active_websocket_connections` (a per-instance gauge) via
  `GET /metrics` (Signaling Phase 5). ECS Auto Scaling supports scaling on
  a custom CloudWatch metric — the IaC layer would need to (a) have an
  ADOT/Prometheus-remote-write pipeline actually publish this metric into
  CloudWatch (this app only exposes it for Prometheus scraping today,
  publishing to CloudWatch is a collector-configuration step, not
  something this code does), then (b) configure an ECS target-tracking
  policy against it (e.g., target 500 connections/task). CPU/memory
  target-tracking (ECS's built-in, no custom-metric pipeline needed) is a
  simpler starting point and reasonable given this app's connection
  handling is not typically CPU-bound except during a compression-enabled
  deployment.
- **ALB health checks**: point the ALB target group's health check at
  `/health` (liveness — process up, no dependency checks) for the
  TCP/basic reachability check, and use `/ready` (Signaling Phase 5's
  degraded-state-aware readiness — Postgres+Redis checked, still a plain
  200/503 for ALB purposes) as the actual routing-decision health check,
  so an instance with a degraded Redis/Postgres connection stops
  receiving NEW traffic without being killed outright (in-flight
  WebSocket connections keep working).

## High availability guide

- **Multi-AZ task placement**: recommend ECS's own `spread` placement
  strategy across `attribute:ecs.availability-zone` — standard ECS
  service configuration, no app code involvement.
- **Zero-downtime deployment**: requires ECS's deployment configuration
  — `minimumHealthyPercent` ≥ 100 and `maximumPercent` > 100 (e.g.
  100/200) so old tasks keep serving until new ones pass `/ready`, not a
  code change. This app's **stateless-by-design architecture already
  supports rolling deployments with zero code changes**: every piece of
  cross-request state (room membership, presence, rate-limit buckets,
  connection registry) already lives in Redis (Signaling Phase 2), not in
  process memory, so a new task instance is immediately able to serve any
  room/user any existing task could — the only per-instance state
  (`localRoomMembers`, `connectionMeta`, etc.) is deliberately
  request-routing-agnostic bookkeeping that self-populates as WS
  connections land on that instance, never something a rolling deploy
  needs to "hand off."

## Disaster recovery guide

- **RDS (Postgres) backup/restore**: standard RDS automated backups +
  point-in-time recovery, an AWS console/Terraform setting — recommend
  enabling automated backups with a retention period matching your
  compliance needs, and testing an actual restore periodically (not
  something this app's code can do or verify).
- **ElastiCache (Redis) backup/restore**: recommend enabling automatic
  snapshots if using ElastiCache, but see the next point — **Redis data
  in this app is NOT the durable backup target**.
- **What this app can/cannot recover from a Redis flush**: rooms,
  presence, connection registry, rate-limit buckets — all EPHEMERAL BY
  DESIGN (Signaling Phase 2's whole architecture) and self-heal: a client
  simply rejoins (or the existing heartbeat/TTL mechanisms naturally
  expire stale state) and normal operation resumes within one
  heartbeat/TTL cycle, no data is "lost" in a way that matters, because
  none of it was ever meant to be durable. **Postgres is the actual
  durable data** (device/key registrations, room/stream metadata,
  group Sender Key distribution/rotation history, stream host
  relationships) and should be the real backup/restore target — a Redis
  flush is an operational non-event; a Postgres data-loss event is the
  actual disaster-recovery scenario to plan and test for.

## Multi-region readiness notes (future-phase design sketch, not implemented)

- **Redis**: either a Redis "global datastore" (if using ElastiCache's
  own cross-region replication feature) for active-passive, or
  per-region Redis with application-level cross-region pub/sub bridging
  for active-active (this app's existing pub/sub relay pattern —
  `roomState.ts`'s `broadcastToRoom`/origin-tagging — would need to
  additionally forward across a region boundary, non-trivial: today's
  "skip messages we originated" dedup logic assumes one shared Redis, not
  two independently-replicating ones).
- **Postgres**: RDS read-replicas (this phase's `DATABASE_READ_URL`
  readiness is a prerequisite building block, not the whole solution) for
  read-scaling across regions, or a genuine multi-master strategy (RDS
  doesn't natively support this the way Redis global datastore does for
  its use case — would likely mean a different database entirely, e.g.
  Aurora Global Database, for true multi-region writes).
- **This app's own code**: the stateless-by-design architecture is a
  GOOD starting point for multi-region (no in-process state to migrate),
  but `INSTANCE_ID`-based pub/sub origin-tagging and the room-TTL/
  membership model would all need explicit review for a genuinely
  active-active multi-region deployment — not a small lift, and not
  attempted here beyond this design sketch.

## Load-testing readiness

Recommend **k6** (first choice — has first-class WebSocket support via
its `k6/ws` module, scriptable in JS matching this app's own stack) or
**Artillery** (also has a WS engine, YAML-based scenarios) — either is a
reasonable fit; not building the actual load-test suite here (per this
phase's own "unless trivial to stub" allowance — a properly useful WS
load-test script needs real scenario tuning against actual infra, not a
trivial stub worth faking). Recommended scenarios once a suite is built:
1. **Connection surge** — ramp N concurrent WS connections over a short
   window, measure `skrimchat_ws_room_join_latency_seconds` and
   `skrimchat_active_websocket_connections` for degradation.
2. **Room-join storm** — many users joining the SAME room simultaneously
   (stresses the Redis room-membership hash and the "existing members"
   broadcast fan-out).
3. **Message flood** — sustained high-rate messages of one type (chat/
   reaction-burst are good candidates, given Phase 4's own rate-limit/
   aggregation logic) to validate rate-limiting and aggregation hold up
   under load rather than degrading gracefully into just "slow."

## Operational runbooks

See Signaling Phase 5's README section for the original runbook entries
(WS connection drop spike, Redis down, auth failure spike). Adding:

**Postgres down** (`/ready`'s `postgres: "degraded"`):
1. Every write path (device registration, room/stream creation, key
   rotation) fails; READS that don't touch Postgres (room join
   authorization is Postgres-backed too, so even joins fail) are also
   affected — this is a harder failure mode than Redis down, since less
   of this app's functionality has a Postgres-independent path.
2. Check RDS's own status/CloudWatch metrics (connection count,
   CPU, storage) — outside this app.
3. `skrimchat_postgres_query_latency_seconds` climbing (not yet fully
   failing) ahead of a hard failure is an earlier warning sign worth its
   own alert threshold (see Phase 5's table) — P99 > 100ms sustained.

**Connection surge** (rapid `skrimchat_active_websocket_connections`
growth):
1. Check whether it's legitimate traffic growth (correlate with
   business metrics/marketing events) vs. a client-side reconnect-storm
   bug (check `skrimchat_reconnects_total` for a matching spike).
2. Check ECS Auto Scaling is actually adding tasks (see the scaling
   guide above) — if the custom-metric pipeline isn't wired up yet,
   CPU/memory target-tracking should still kick in as a fallback.
3. Redis/Postgres latency (Phase 5's histograms) are the most likely
   next bottleneck as connection count climbs — watch those alongside
   raw connection count.

## Final architecture review (read-only — skrimchat-signaling all phases + skrimchat-app E1-E4/calling/streaming)

**Overall finding: messaging, group messaging, calls, group calls, live
streaming, and encryption are mutually compatible** — message/type shapes
were cross-checked between the signaling server's schemas and the app's
corresponding client types (spot-checked several, e.g.
`reaction-burst-update`'s `counts` field, `live-viewer-count-update`'s
`paused` field — exact matches) and no contradictory assumption was
found between phases. That said, restating the definitive list of
remaining bottlenecks/technical debt/architectural risk, per this phase's
explicit instruction not to claim a false "no issues found":

1. **Full-mesh WebRTC still caps group calls before a real SFU exists**
   (already known/documented since Signaling Phase 3e/3g and Encryption
   Phase E4 — restated here as the definitive entry: mesh cost grows
   roughly quadratically with participant count, practically capping
   group calls around 6-8 participants; `mediaServerAdapter.ts`'s
   interface exists specifically to make a future SFU swap-in
   architecturally clean, but no SFU is integrated).
2. **A genuine, previously-undocumented integration gap found in this
   review**: the app's streaming module's guest-approval flow
   (`streamSignaling.ts`'s `"guest-approved"` handler) only updates
   local UI state (`markOnStage`) — it does NOT call into the calling
   module's `CallEngine` to actually establish a WebRTC connection
   carrying that guest's media. A real "viewer requests to come on
   stage, host approves, guest's audio/video now flows to everyone" user
   flow needs that bridge (e.g., the handler additionally calling
   something like `callEngine.handleParticipantJoined(targetId)`), which
   doesn't exist today — the two modules are each internally consistent
   but were built in separate phases and never explicitly wired together
   at this specific junction.
3. **Group-call media encryption's device-id gap** (already documented in
   `callEngine.ts`'s own comments, restated here for completeness): a
   remote participant's group media key requires their `deviceId`, but
   this mesh design has never tracked per-participant device ids for any
   OTHER purpose either — `registerParticipantDevice` exists as an
   explicit opt-in for a caller that has this information, but nothing
   currently supplies it automatically, so a participant without a
   registered device id gets DTLS-SRTP-only for their incoming media
   (a safe, honest fallback — not silently wrong — but real reduced
   protection for that specific gap).
4. **Implicit `groupId` convention, not enforced anywhere**: Encryption
   Phase E3's Sender Keys (`groupId`) and the calling module's group-call
   media context (also `groupId`) are both opaque strings the APP must
   supply consistently (e.g., using the same value as the room/stream
   id) — nothing in either module's code enforces or validates that
   convention; a caller that used mismatched identifiers between the two
   would fail confusingly (key-not-found errors) rather than being told
   directly what went wrong.
5. **1:1 media key derivation's fixed context label** (Encryption Phase
   E4, documented in `mediaEncryption.ts`): uses a stable label rather
   than a fresh per-call random id, relying entirely on the Double
   Ratchet's own natural evolution for key freshness across multiple
   calls to the same peer — correct per that phase's own explicit
   guidance, but worth restating as a real (accepted) simplification, not
   an oversight.
6. **`duplicateJoinGuard.ts`'s narrow check-then-act race** (this phase's
   own finding, listed above under technical debt) — self-healing, low
   likelihood, not fixed.
7. **No load-testing suite exists yet** to empirically validate any of
   the above bottlenecks' actual real-world thresholds (e.g., "6-8
   participants" for mesh is a commonly-cited rule of thumb for this
   architecture pattern, not something this specific codebase has been
   measured against) — see the load-testing readiness section above.

## Coming in later phases

Not yet included (by design):

- Real verification of the key-registry `X-Session-Token` header. The
  WebSocket `/ws` connection itself now requires and verifies a real JWT
  (see "Security" above) — this remaining item is narrower: the
  `X-Session-Token` header on `POST /keys/bundle` and `POST
  /keys/replenish` still only checks that a value was *provided*, not that
  it's a valid session. A natural follow-up is to reuse the same
  `JwtVerifier` for that header instead of a separate mechanism.
- Moving `ConnectionRegistry`'s per-user concurrent-connection cap
  (`src/ws/connectionRegistry.ts`) to Redis, so `WS_MAX_CONNECTIONS_PER_USER`
  is enforced globally rather than per-instance; and wiring a real
  `TokenRevocationChecker` (`src/auth/revocation.ts`) — both natural
  follow-ups now that Redis (Phase 6c) is in place.
- Wiring `call_invites`-backed authorization
  (`PostgresRoomAuthorizationService.canAuthorizeOffer`/`canAuthorizeAnswer`
  in `src/services/authorizationService.ts`) into the actual offer/answer
  relay path in `src/server.ts` — the tables and service methods exist as of
  Phase 6b, but wiring them into `handleRelay` is deferred so this phase
  doesn't touch relay logic.
- The duplicate-connection fix (Phase 6d) is done — see
  `src/ws/duplicateJoinGuard.ts`.
- The actual encryption protocol layers on top of E1's key infrastructure:
  X3DH (initial session establishment using the identity/signed/one-time
  prekeys E1 now manages), the Double Ratchet (ongoing message
  encryption), Sender Keys (group messaging), and/or MLS. None of that
  exists yet — E1 only registers, rotates, and revokes keys.
- Actual AWS deployment (e.g. ECS task definitions, Terraform/CDK, ECR push
  scripts) — a separate, later follow-up effort outside this repo's scope.
  Docker containerization itself is done; see "Running with Docker" above.
