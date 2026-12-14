// -----------------------------------------------------------------------------
// Boots the REAL src/server.ts (not a mock, not a rebuilt subset) exactly
// once for the whole test run, against real docker-compose Postgres/Redis
// (see test/helpers/testEnv.ts) — the only interception anywhere in this
// boot path is the Cognito JWKS network call (test/helpers/testAuth.ts).
//
// server.ts is a top-level script (calls httpServer.listen(...) as a
// module side effect, no exported start()/stop()) — importing it here is
// the only way to run it in-process for a live test. This ONLY works
// correctly with vitest's `test.isolate: false` + a single forked process
// (see vitest.config.ts): that keeps every test file sharing the SAME
// Node module registry, so this module's `bootPromise` memoization is
// actually shared across test files (otherwise each file would get its
// own fresh copy of server.ts and each would try to bind the same port).
//
// Known constraint of testing this server in-process rather than as a
// separate OS process: server.ts installs its own `uncaughtException` /
// `unhandledRejection` handlers that call process.exit() — those are now
// installed in the SAME process running the test runner. Test code must
// not let a real exception escape uncaught, or it will kill the whole
// vitest run, not just fail one test (this is a byproduct of this
// server's own production-safety design, not something to work around).
// -----------------------------------------------------------------------------

import "./testEnv.js";
import { TEST_PORT } from "./testEnv.js";
import { mockJwksEndpoint } from "./testAuth.js";

export interface TestServerHandle {
  baseUrl: string;
  wsUrl: string;
  port: number;
}

let bootPromise: Promise<TestServerHandle> | null = null;

export function getTestServer(): Promise<TestServerHandle> {
  if (!bootPromise) {
    bootPromise = boot();
  }
  return bootPromise;
}

async function waitForReady(baseUrl: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/ready`);
      if (res.status === 200) return;
      lastErr = new Error(`/ready returned ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Test server never became ready: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`);
}

/**
 * Rate-limit buckets live in Redis and outlast a test run, so running the
 * suite twice in a row (without wiping Redis) used to fail the tests that
 * reuse fixed identities (e.g. part7's /users/resolve calls) with 429.
 * Every run now starts with empty buckets. Test Redis only — never prod.
 */
async function clearRateLimitBuckets(): Promise<void> {
  const { redis } = await import("../../src/redis/client.js");
  let cursor = "0";
  do {
    const [next, keys] = await redis.scan(cursor, "MATCH", "ratelimit:*", "COUNT", 500);
    if (keys.length) await redis.del(...keys);
    cursor = next;
  } while (cursor !== "0");
}

async function boot(): Promise<TestServerHandle> {
  mockJwksEndpoint();
  await import("../../src/server.js");
  await clearRateLimitBuckets();
  const baseUrl = `http://localhost:${TEST_PORT}`;
  await waitForReady(baseUrl);
  return { baseUrl, wsUrl: `ws://localhost:${TEST_PORT}/ws`, port: TEST_PORT };
}
