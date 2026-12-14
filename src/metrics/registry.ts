// -----------------------------------------------------------------------------
// src/metrics/registry.ts
//
// Signaling Phase 5: the ONE Prometheus registry every metric in
// src/metrics/definitions.ts registers against, and that GET /metrics
// (src/server.ts) serializes to the Prometheus text exposition format.
//
// `collectDefaultMetrics` (prom-client's built-in) wires up event loop
// lag, GC pause stats, heap/RSS memory, CPU usage, and open file
// descriptors/handles — deliberately NOT hand-rolled, per this phase's
// explicit instruction; prom-client already implements these correctly
// and keeps them in sync with Node version quirks.
// -----------------------------------------------------------------------------

import { Registry, collectDefaultMetrics } from "prom-client";
import { config } from "../config.js";
import { INSTANCE_ID } from "../instanceId.js";

export const registry = new Registry();

registry.setDefaultLabels({ service: config.otelServiceName, instance: INSTANCE_ID });

collectDefaultMetrics({ register: registry });
