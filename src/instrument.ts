// -----------------------------------------------------------------------------
// src/instrument.ts
//
// Signaling Phase 5: the actual process entrypoint (package.json's
// `dev`/`start` scripts point here now, not directly at src/server.ts).
// OpenTelemetry's auto-instrumentation patches `http`/`express`/`ioredis`/
// `pg` at import time, so it MUST run before server.ts (or anything it
// imports) ever touches those modules — a dynamic `import()` here
// (rather than a top-level static `import`) guarantees
// `startTelemetryIfEnabled()` completes first, since static imports are
// all resolved/evaluated before a module's own body runs, which would
// otherwise race the instrumentation against server.ts's own imports.
//
// Signaling Phase 6 (code quality pass) fix: `dotenv/config` MUST load
// even before that — `startTelemetryIfEnabled` reads `config.tracingEnabled`
// (src/config.ts), which parses `process.env` at MODULE-EVALUATION time,
// the moment `otel.ts` (transitively) imports it below. server.ts's own
// `import "dotenv/config"` (still there, for when server.ts is run/
// imported directly, e.g. by a test) runs too LATE to affect that
// read — a real gap this phase's code-quality pass found: a local `.env`
// file's `TRACING_ENABLED`/`OTEL_*` values were being silently ignored
// (not applied in time) for anyone running `npm run dev` locally, though
// production is unaffected (ECS injects real env vars directly, no `.env`
// file involved there).
// -----------------------------------------------------------------------------

import "dotenv/config";
import { startTelemetryIfEnabled } from "./telemetry/otel.js";

startTelemetryIfEnabled();

await import("./server.js");
