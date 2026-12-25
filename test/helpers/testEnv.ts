// -----------------------------------------------------------------------------
// Sets process.env for the whole test run BEFORE any src/ module (in
// particular src/config.ts, which reads process.env at import time) is ever
// imported. Loaded via vitest.config.ts's `setupFiles`, which runs before
// every test file's own imports.
//
// DATABASE_URL/REDIS_URL point at the docker-compose postgres/redis
// containers started for this test run (see test/README.md) — real
// Postgres/Redis, not mocks. COGNITO_* are test-only values; the
// corresponding JWKS endpoint is intercepted with `nock` (see
// test/helpers/testAuth.ts) so JWT verification exercises the real
// jsonwebtoken/jwks-rsa code path against a real (locally generated) RSA
// keypair, without needing a real AWS Cognito user pool.
// -----------------------------------------------------------------------------

export const TEST_PORT = 41517; // fixed, uncommon port — avoids needing to read back an ephemeral bind (server.ts exports no handle for that)

process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = "test";
process.env.ALLOWED_ORIGINS = "";

process.env.COGNITO_REGION = "us-east-1";
process.env.COGNITO_USER_POOL_ID = "us-east-1_TESTPOOL01";
process.env.COGNITO_APP_CLIENT_ID = "test-app-client-id-0123456789";
process.env.JWT_CLOCK_TOLERANCE_SEC = "5";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://skrimchat:skrimchat@localhost:5442/skrimchat_signaling";
process.env.REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://localhost:6390";

process.env.LOG_LEVEL = "error"; // keep test output focused on assertions, not app log noise
process.env.METRICS_ENABLED = "true";
process.env.TRACING_ENABLED = "false";
// Creator games (creator rounds 4-6): local file storage, and a fixed reviewer account.
process.env.CREATOR_GAMES_STORAGE = "local";
process.env.CREATOR_GAMES_LOCAL_DIR = process.env.CREATOR_GAMES_LOCAL_DIR ?? "/tmp/skrim-creator-games-test";
process.env.CREATOR_GAMES_REVIEWER_USER_IDS = "test-game-reviewer";
// Creator round 9: the automatic check is off by default in tests so the
// round 4-8 tests keep sending versions to the reviewer; part148 turns it on.
process.env.CREATOR_GAMES_AUTO_CHECK = "off";
process.env.CREATOR_GAMES_PHOTO_CHECK = "test";

// The generic HTTP rate limiter (keyRegistry.ts/groupKeyRegistry.ts/
// streamRegistry.ts/backupCodeRegistry.ts's rateLimiterMiddleware) is keyed
// by IP with a low default (10 req/60s) — Part 1's full-sweep-of-every-route
// test alone sends 25+ requests from the same test-runner IP in seconds.
// Raised well above what any test file here sends, same reasoning as the
// WS per-type limits below (keep the real rate-limiting code path live,
// just not the bottleneck under test).
process.env.RATE_LIMIT_MAX_REQUESTS = "5000";

// Fast per-message-type limits would make Part 2/3 tests (which send several
// messages of the same type from the same test user in quick succession)
// flaky against real rate limiting — raise the ceilings well above anything
// a single test file sends, rather than disabling rate limiting itself
// (keeping the real code path live, just not the bottleneck under test).
// Kept low enough that a dedicated test can still drive a bucket to
// exhaustion in a few hundred sends (Part 2's rate-limit-mapping proof),
// but high enough that no other test in this suite (which sends at most a
// handful of messages per type) trips it by accident.
process.env.RATE_LIMIT_WS_JOIN_MAX = "300";
process.env.RATE_LIMIT_WS_REACTION_MAX = "300";
process.env.RATE_LIMIT_WS_CHAT_MAX = "300";
process.env.RATE_LIMIT_WS_OFFER_MAX = "300";
process.env.RATE_LIMIT_WS_ANSWER_MAX = "300";
process.env.RATE_LIMIT_WS_CANDIDATE_MAX = "300";
process.env.RATE_LIMIT_WS_HEARTBEAT_MAX = "300";
process.env.RATE_LIMIT_WS_TASK_MAX = "300";
process.env.RATE_LIMIT_WS_PRESENCE_MAX = "300";
process.env.RATE_LIMIT_WS_CONNECT_MAX = "100000";
process.env.RATE_LIMIT_WS_CONNECT_IP_MAX = "100000";
process.env.WS_MAX_CONNECTIONS_PER_USER = "50";
// The abuse-protection auto-disconnect (server.ts's registerRateLimitViolation)
// terminates a connection after this many rate-limit violations — Part 2's
// live rate-limit-mapping proof test DELIBERATELY drives a bucket into
// violation repeatedly on one connection, and needs that connection to stay
// open afterward for the next assertion, so this is raised well above what
// that test triggers rather than disabled (keeps the disconnect mechanism's
// own code path live, just not the bottleneck under test).
process.env.WS_MAX_RATE_LIMIT_VIOLATIONS = "100000";

// Speeds up the "reaction-burst" aggregation-window flush (default 1000ms)
// so Part 2/3's live tests for it don't each need a >1s sleep.
process.env.REACTION_AGGREGATION_WINDOW_MS = "150";

// Signaling Phase 10 verification pass: config.livekit is built ONCE at
// config.ts module-load time and liveKitMediaServerAdapter (server.ts) is a
// module-level const derived from it — both fixed for the entire shared
// test-server lifetime (see testServer.ts's module doc). Setting all three
// here (rather than per-test) is required for ANY SFU-path test to be
// possible at all; a real LiveKit deployment is NOT needed for this suite's
// purposes, since token minting (AccessToken.toJwt()) and webhook signature
// verification (WebhookReceiver) are both pure local JWT operations that
// never make a network call to LIVEKIT_URL. These are test-only, low-entropy
// values, fine for a non-production key pair.
process.env.LIVEKIT_URL = "wss://livekit-test.invalid";
process.env.LIVEKIT_API_KEY = "test-livekit-api-key";
process.env.LIVEKIT_API_SECRET = "test-livekit-api-secret-0123456789";

// Payments (src/paymentsRegistry.ts): RAZORPAY_KEY_ID/RAZORPAY_KEY_SECRET
// are REQUIRED config (see config.ts's RazorpayConfig doc comment — unlike
// LIVEKIT_* above, there's no optional/graceful-degradation mode), so the
// whole test server fails to boot without these set. Order-creation network
// calls to Razorpay's real API are intercepted by
// test/helpers/razorpayMock.ts (part8's own beforeAll) — this key secret is
// also used directly by that test file to compute a real, correctly-signed
// HMAC the same way Razorpay itself would, so it must stay a fixed,
// known-to-tests value, not a random one generated per run.
process.env.RAZORPAY_KEY_ID = "rzp_test_0123456789";
process.env.RAZORPAY_KEY_SECRET = "test-razorpay-key-secret-0123456789";

// Feature: real WebAuthn biometric unlock for Veil — config.webauthn is
// built ONCE at config.ts module-load time (same "fixed for the entire
// shared test-server lifetime" reasoning as LIVEKIT_* above), so this must
// be set here, not per-test, for any Veil WebAuthn ceremony test to be
// possible at all. WEBAUTHN_ORIGINS must exactly match the real origin the
// test server answers on (http://localhost:<TEST_PORT>) — WebAuthn origin
// checks are exact-match, not a pattern.
process.env.WEBAUTHN_RP_ID = "localhost";
process.env.WEBAUTHN_RP_NAME = "SkrimChat Test";
process.env.WEBAUTHN_ORIGINS = `http://localhost:${TEST_PORT}`;

// Feature: real Web Push — config.webPush is built ONCE at config.ts
// module-load time (same "fixed for the entire shared test-server
// lifetime" reasoning as LIVEKIT_*/WEBAUTHN_* above), so this must be set
// here, not per-test, for any Web Push test (subscribe/list/unsubscribe,
// and the real deliverWebPush send path against a nock-intercepted fake
// push endpoint) to be possible at all. A real, disposable keypair
// generated once via `npx web-push generate-vapid-keys` for this test
// suite only — not tied to any real account/domain, safe to commit here
// (unlike a real production VAPID_PRIVATE_KEY, which must never be
// committed — see .env.example's own doc comment).
process.env.VAPID_PUBLIC_KEY = "BFkJoGU39KQG5u8QYxLwj_vB4rVK5fEgCZ7eGY6xkc5OTOMREvg6NO3v09rRR-bASqPIeeaocb2DdZmMg8DJVkA";
process.env.VAPID_PRIVATE_KEY = "-hkw5tbiu9vJNsg8G6nmfBeAozBKnBPsBC5kyrNJNic";
process.env.VAPID_SUBJECT = "mailto:test@skrimchat.invalid";

// Skrim Rail: on for the test run (part 189 turns it off for one check).
process.env.RAIL_ENABLED = "true";
