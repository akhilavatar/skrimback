import { defineConfig } from "vitest/config";

// This suite boots the real src/server.ts once (see test/helpers/testServer.ts)
// against real docker-compose Postgres/Redis and shares that single running
// instance across every test file — `isolate: false` + a single forked
// process are both required for that sharing to actually work (see
// testServer.ts's module doc comment for why). Tests are intentionally NOT
// run in parallel across files for the same reason: they share one live
// server, one Postgres connection pool, and one Redis connection.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/helpers/testEnv.ts"],
    isolate: false,
    fileParallelism: false,
    pool: "forks",
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
