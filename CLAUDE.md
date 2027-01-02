# skrimchat-signaling — project memory

> **Full history is in `docs/CLAUDE_FULL_HISTORY.md` — read it only when
> needed** (e.g. why a route works the way it does, a phase's full
> verification notes, old known gaps). Search it with grep instead of
> reading it whole — it is ~530k characters.

## What this is
The ONE real backend for SkrimChat: Node.js/TypeScript (ESM), Express REST
+ WebSocket (`ws`) signaling, Postgres, Redis, Cognito JWT auth, LiveKit
SFU, S3 presigned uploads, Razorpay payments. It covers calling, chat
relay + encrypted offline inbox, groups, content (Pulse/Sparks/Vibes),
comments/reactions/reposts, profiles/follows, conversations/message
requests, notifications, Worlds (+ voice, posts, wiki), Orbit (+ Love
mode), Veil, games (scores, levels, multiplayer, party rooms), Vyapora,
Promote/ads, coins, calendar, privacy, data retention, geo.

It is consumed by the SEPARATE frontend "main-app"
(`../srkskrimv15-main-merged`, React/Vite), which has its own CLAUDE.md.

## Folder structure
- `src/instrument.ts` → loads OpenTelemetry, then `src/server.ts` (the WS +
  HTTP entrypoint: WS message handlers, `handleJoin`, relays, and
  `app.use(xxxRouter)` for every REST registry).
- `src/*Registry.ts` — one Express router per area (routes only: auth,
  zod parse, rate limit, call service, audit, respond). E.g.
  `conversationsRegistry`, `userProfileRegistry`, `contentRegistry`,
  `commentsRegistry`, `orbitRegistry`, `loveRegistry`, `worldsRegistry`,
  `worldVoiceRegistry`, `vyaporaRegistry`, `gamesRegistry`,
  `multiplayerGamesRegistry`, `*PartyRegistry`, `paymentsRegistry`,
  `coinsRegistry`, `promoteRegistry`, `inboxRegistry`, `keyRegistry`,
  `groupKeyRegistry`, `notificationsRegistry`, `localTestLoginRegistry`.
- `src/services/` — business logic + SQL (one service per area).
- `src/validators/*Schemas.ts` — zod schemas for every REST body/query/
  param and every WS message (`messageSchemas.ts`, `KNOWN_MESSAGE_TYPES`).
- `src/middleware/` — `requireJwtAuth.ts`, `errorHandler.ts`,
  `httpSecurity.ts`, `requestContext.ts`.
- `src/ratelimit/` — `tokenBucket.ts` (HTTP, Redis token bucket),
  `wsRateLimiter.ts` (per-(userId,type) WS buckets).
- `src/redis/` — presence, room state (`roomState.ts`), cross-instance
  user push (`userNotify.ts` `pushToUser`), room eviction, voice-room state.
- `src/auth/` — `jwtVerifier.ts`, `cognitoJwksClient.ts`,
  `roomAuthorization.ts`, `localTestLogin.ts`.
- `src/ws/` — upgrade auth (`?token=`), connection registry, duplicate join guard.
- `src/media/mediaServerAdapter.ts` — mesh vs LiveKit SFU adapter, token
  minting; `src/livekitWebhook.ts` (mounted BEFORE the JSON body parser).
- `src/jobs/` — scheduled jobs (calendar reminders, data retention,
  ad-campaign expiry, blaze reminders, stale devices).
- `src/metrics/`, `src/telemetry/` — Prometheus (`GET /metrics`) and
  OpenTelemetry. Reuse these; don't duplicate.
- `src/config.ts` — ALL configuration, read from env and zod-validated.
- `migrations/` — node-pg-migrate `.cjs` files (timestamp-named).
- `test/partN-*.test.ts` — permanent suite; `test/helpers/` (testEnv,
  testServer, testAuth, wsClient, cognito/razorpay/livekit mocks).

## Architecture — key facts
- **Auth**: every route touching user data uses `requireJwtAuth`; the
  verified caller is `req.authUser!.userId` (Cognito sub). Never trust a
  client-supplied identity field. The ACCESS token is required
  (`client_id` check, no fallback to the ID token's `aud`). WS auth reads
  the JWT from the `?token=` query param at upgrade.
- **Rooms**: joining a room needs authorization (`roomAuthorization.ts`).
  Ad hoc rooms (1:1 `chat_<a>_<b>` / `dm_<a>_<b>` pairs, group call
  rooms) are auto-provisioned; the creator's join consumes its
  `inviteeIds` into `call_invites`; every other joiner needs an invite (or
  real membership for `gconv-` groups / `world_members` for world voice).
- **WS messages** are validated by `messageSchemas.ts` before dispatch —
  an unknown `type` is rejected with `VALIDATION_ERROR`. A new message
  type needs a schema, a handler, a rate-limit bucket, and (for chat
  content) `deviceRoutingFieldsSchema` (`senderDeviceId`/`targetDeviceId`).
- **E2E boundary**: 1:1 chat and real groups (`gconv-`) are opaque
  encrypted envelopes; the server never decrypts. Groups use
  `group-envelopes` (one copy per member device, ≤64); plaintext chat
  types are refused in `gconv-` rooms (`GROUP_E2E_REQUIRED`).
- **Never store/re-serialize envelopes through `jsonb`** — it re-orders
  keys and breaks Double Ratchet AAD. `message_inbox.frame` is `json`.
- **Offline inbox**: `message_inbox`, one row per encrypted copy per
  recipient DEVICE, 30-day TTL; `GET /inbox`, `/inbox/summary`,
  `POST /inbox/ack`.
- **Live pushes** to a user (notifications, mood, Veil invites, game
  challenges, multiplayer state, group events) go through `pushToUser` —
  they reach every open WS of that user regardless of room.
- **Multi-device**: `GET /devices/:userId`, `POST /devices/lookup`
  (batched), `GET /devices` (self). Calls are NOT fanned to idle devices;
  `in_call` presence covers "busy elsewhere".
- **SFU**: `selectMediaServerAdapter` in `handleJoin` picks mesh vs
  LiveKit per room by participant threshold and sends a
  `media-routing-plan`. World voice rooms use LiveKit with
  `encryptionGroupId: null`.
- **Privacy boundaries**: Orbit/Love routes speak opaque `publicId`s; a
  real user id is only revealed by `POST /orbit/requests/:id/reveal`
  after an accepted request. Never leak real ids in Orbit/Love responses.
- **Payments**: `POST /payments/create-order` + `/payments/verify`
  (Razorpay HMAC); `purchaseType` drives side effects (coins, ad
  campaigns, world access). Coin balance changes are atomic SQL.
- No `userId -> display name` lookup endpoint exists (only
  `GET /users/:username` and `/users/resolve` username→sub).

## Conventions and rules (every task)
- **No hardcoded values** — every URL, key, limit, TTL and secret comes
  from env via `src/config.ts` (zod-validated, safe defaults where
  appropriate). Rate-limit rules use
  `rateLimitRuleFromEnv(PREFIX, defaultMax, defaultWindowMs)`.
- **Route pattern** (copy `calendarRegistry.ts` / `worldsRegistry.ts` /
  `notificationsRegistry.ts`):
  1. `router.<verb>(path, requireJwtAuth, handler)`
  2. `schema.safeParse(req.body | req.query | req.params)` → 400 on
     failure (schema lives in `src/validators/`)
  3. `await limiter.consume(callerUserId, RULE)` on a
     `new TokenBucketRateLimiter("http-<area>-<read|write>")` → 429
  4. call the service; ownership checks inside the SQL `WHERE`; report a
     foreign id as 404 (never 403) so ids can't be probed
  5. `logAudit("<area>_<action>", { …, actorUserId }, true)` for every
     write or security-relevant action
  6. `next(err)` for unexpected errors (central `errorHandler`)
- New tables/columns → a migration in `migrations/`, never a manual change.
- **Signaling first**: when a feature needs both repos, build + test the
  backend here first, then wire main-app against the real shapes.
- **Two-account verification**: cross-user behaviour (chat relay,
  follows, requests, invites, games, permissions) must be tested with two
  (or more) real, distinct accounts on separate connections, including
  the negative case (an outsider is rejected). Temporary verification
  tests: write, run, delete, and confirm the permanent suite still passes.
- Preserve all existing functionality; don't regress earlier features.
- Before finishing: `npm run build` (zero TS errors) and `npm test` all
  green. Commit with a clear message after each completed task.
- Prod migrations: the one-off ECS task needs `PGSSLMODE=no-verify`.

## How to run locally (Docker, no AWS)
Whole app (backend + frontend + Postgres + Redis + migrations):
```
docker compose -f docker-compose.local.yml up --build
```
- App http://localhost:8080, backend http://localhost:4000. The frontend
  is built from `../srkskrimv15-main-merged` (override `FRONTEND_DIR`).
  Phone on same Wi-Fi: `SIGNALING_URL=http://<your-ip>:4000`.
- **Test login**: `LOCAL_TEST_LOGIN=true` mounts `POST /dev-auth/login
  {username, displayName?}` (no password; signs its own Cognito-shaped
  tokens; account id `local-<username>`) and `GET /dev-auth/users`. Never
  enabled with a real user pool. Quick picks: Rajani / Ravi / Priya; the
  test runner uses `testuser1`–`testuser15`.
- LiveKit runs locally in dev mode (`livekit` service, ws://localhost:7880,
  TCP 7881, one UDP port 7882 via `rtc.udp_port`; override with
  `LIVEKIT_UDP_PORT`. No UDP range: Windows reserves random high-port
  blocks and one reserved port failed the whole `up`); its dev key/secret are in the gitignored
  `.env.livekit.local` (local only — production reads LIVEKIT_* from AWS
  Secrets Manager; `config.ts` has no default).
- Not available locally: S3 uploads, real Razorpay, push to
  closed apps. Reset data: `docker compose -f docker-compose.local.yml down -v`.

Test suite (real Postgres/Redis, real `src/server.ts` booted in-process,
JWKS mocked with nock):
```
POSTGRES_PORT=5442 REDIS_PORT=6390 docker compose up -d postgres redis
npm test
```
`test/helpers/testEnv.ts` points at those ports; files run serially
against one shared server (`vitest.config.ts`).

## Commands
- `npm install`
- `npm run dev` — `tsx src/instrument.ts`
- `npm run build` — `tsc`, must be zero errors
- `npm run migrate:up` / `migrate:down`
- `npm test` — `vitest run`

## Skrim Rail live map (rounds 1-8)
- Demo network: `src/services/rail/demoNetwork.ts` (made up; `RAIL_DEMO_DATA=true`, never production; station codes start `SK`).
- `liveMapService` (all trains), `passingService` (place is never stored or logged), `tripService` (travel log),
  `statsService` (speed, delay log), `stationGameService` (the answer is only sent once the game is over).
- Rounds 9-10: `betweenService` (trains between stations), `timeIssueService` ("This time is wrong"), `oldSince` on trains
  (source version older than `RAIL_OLD_DATA_MONTHS`). The data.gov.in CSV (2017) imports with `--places` and `--types`;
  real trains have no route lines until `tools/rail-import/routes.ts` is run, so map features may miss them.

## Couples games (rounds 1-2)
- Round 1: creator games category `couples` (Couples tab under Games, never in the general Discover list) and
  `creator_games.two_player` (none · same_phone · online · both). Couples games are 18+ only (date of birth, same
  `isAdult` as Truth or Dare's Couples pack) and every version waits for a reviewer
  (`CREATOR_GAMES_COUPLES_ALWAYS_REVIEW`, default true). A live game can't move into Couples.
- Round 2: online play, `src/couplesGamesRegistry.ts` + `services/couplesGames/couplesSessionsService.ts`. Invite the
  other person in a 1:1 chat (`couples_sessions`: invited → playing → ended/declined; host seat 0, guest seat 1), then
  each phone's moves (any JSON ≤ `COUPLES_GAMES_MAX_MOVE_BYTES`) are passed on in order: push `couples-move`, and
  `GET /couples-sessions/:id/moves?after=` to catch up. Moves are game data (not E2E) and are deleted on leave.
  gameRef is a live Couples creator game with two_player online|both, or `skrim:knowme` / `skrim:drawguess`,
  and (round 4, Jan 2027) `skrim:truthdare` (Couples or Spicy Truth or Dare) / `skrim:memory` (Memory Match).
- Truth or Dare rooms (Jan 2027): players write their own truths and dares (`truthdareParty/roomQuestions.ts`,
  table `truthdare_party_questions`, routes `/party/truthdare/:roomId/questions` and `/report`). Checked with the
  creator games' adult words; half the choices deal a written one while any are left (prompt ids ≥ 10,000,000,000,
  view field `game.promptWritten`); a report removes that writer's questions in the room; deleted when the room
  closes or after a day. 16 Spicy cards were added to the Couples bank (fingerprint -752361474).
- Truth or Dare levels per pack (Jan 2027): LEVEL_GAMES has `truthdare` (Fun + Family) plus `truthdare_fun`,
  `_friends`, `_family`, `_couples`; submit-score takes an optional `pack` and pays that pack's level coins from
  its own progress row (coins in every pack). `truthdare_couples` progress, saves and coins need an 18+ date of
  birth. The engine copy gained `PACK_SALT` / per-pack eased levels and Spot's 1 s miss cost (fingerprint unchanged).

## Sanatana Dharma world (Jan 2027)
- One official World `skrim-sanatana-dharma` (category `spirituality`, owner `skrim-official`, no real account), seeded by
  migration 1748400000000. `worlds.experience` ('dharma' or NULL) is sent on the list and the summary; the app shows the
  Yuga Yatra gate in that World's lobby. A World with an experience can't be deleted. An app admin becomes its owner by
  one `world_members` row.
- `src/dharmaRegistry.ts` + `services/dharmaService.ts`: `GET/POST/DELETE /dharma/progress` keep only finished item ids
  (`story:`, `quiz:`, `gita:` + a short slug, max `DHARMA_MAX_PROGRESS_ITEMS`). Stories, quizzes and verses live in the app.
- Round 5: `dharma_streaks` (migration 1748500000000). Any POST to `/dharma/progress` counts today
  (`DHARMA_DAY_TIME_ZONE`, default Asia/Kolkata); missed days use free rest days (`DHARMA_REST_DAYS_PER_WEEK`, default 2,
  refilled each Monday). Rules are pure in `services/dharmaStreak.ts`; progress responses carry `streak`.
- Speaking Krishna round 5 (Jan 2027): migration `1748600000000_dharma-my-verses` adds `dharma_saved_verses` (user, chapter,
  verse) and `dharma_reflections` (one private line ≤280 chars per chapter). `services/dharmaVersesService.ts`
  (`GITA_VERSES` per chapter, 701 in all); routes `GET /dharma/mine`, `PUT|DELETE /dharma/verses/:chapter/:verse`,
  `PUT /dharma/reflections/:chapter` {text} (empty removes). Only ever read back by their writer. Test part254.
