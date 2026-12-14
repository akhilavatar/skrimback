// -----------------------------------------------------------------------------
// Signaling Phase 5: extracted from src/redis/client.ts into its own
// zero-dependency module so both src/logger.ts (structured logs' new
// `serviceInstance` field) and src/redis/client.ts (pub/sub origin
// tagging, unchanged behavior) can import it without creating a circular
// dependency between logger.ts and redis/client.ts (which itself uses
// the logger). src/redis/client.ts re-exports `INSTANCE_ID` from here so
// every existing `import { INSTANCE_ID } from "./client.js"` /
// `"../redis/client.js"` call site keeps working unchanged.
// -----------------------------------------------------------------------------

import { randomUUID } from "node:crypto";

/**
 * Unique id for this process/instance. Used to tag Redis pub/sub messages
 * with their origin (src/redis/roomState.ts), and now also as every
 * structured log line's `serviceInstance` field (src/logger.ts) so
 * multi-instance log aggregation can filter/group by which instance
 * emitted a given line.
 */
export const INSTANCE_ID = randomUUID();
