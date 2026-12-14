// -----------------------------------------------------------------------------
// src/telemetry/otel.ts
//
// Signaling Phase 5: OpenTelemetry SDK initialization. MUST be imported
// and started BEFORE any other module in this process imports `http`,
// `express`, `ioredis`, or `pg` — auto-instrumentation works by patching
// those modules' exports at require/import time, so if server.ts (or
// anything it imports) loads first, the instrumentation misses those
// modules entirely. See src/instrument.ts (the actual process entrypoint
// as of this phase — package.json's `dev`/`start` scripts now point to
// it instead of src/server.ts directly) for how that ordering is
// enforced.
//
// Gated by TRACING_ENABLED (default false, unlike METRICS_ENABLED's
// default true) — tracing has real overhead (span creation/export on
// every instrumented call) and a real infrastructure dependency (an OTLP
// collector actually running somewhere), so it's opt-in rather than
// on-by-default.
//
// Exports via OTLP/HTTP (OTEL_EXPORTER_OTLP_ENDPOINT) — deliberately
// vendor-neutral: point it at a local ADOT/OTel Collector sidecar, a
// Jaeger instance's OTLP receiver, or any other OTLP-compatible backend
// (including AWS X-Ray via the OTel/X-Ray exporter running behind an ADOT
// Collector) without this file caring which one. If
// OTEL_EXPORTER_OTLP_ENDPOINT isn't set, the SDK falls back to its own
// default (http://localhost:4318) — fine for local dev with a collector
// running alongside, not meaningful in a real deployment without setting
// it explicitly.
// -----------------------------------------------------------------------------

import { NodeSDK } from "@opentelemetry/sdk-node";
import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { ATTR_SERVICE_NAME } from "@opentelemetry/semantic-conventions";
import { config } from "../config.js";

let sdk: NodeSDK | undefined;

export function startTelemetryIfEnabled(): void {
  if (!config.tracingEnabled) return;

  sdk = new NodeSDK({
    resource: resourceFromAttributes({ [ATTR_SERVICE_NAME]: config.otelServiceName }),
    traceExporter: new OTLPTraceExporter({
      url: config.otelExporterOtlpEndpoint ? `${config.otelExporterOtlpEndpoint}/v1/traces` : undefined,
    }),
    instrumentations: [
      getNodeAutoInstrumentations({
        // Fine-grained instrumentations not relevant here (fs, dns, etc.)
        // add noisy spans with little operational value for this
        // service — disabled individually rather than disabling
        // everything and re-enabling one at a time.
        "@opentelemetry/instrumentation-fs": { enabled: false },
        "@opentelemetry/instrumentation-dns": { enabled: false },
      }),
    ],
  });

  sdk.start();

  // eslint-disable-next-line no-console -- deliberately plain console, not
  // the structured logger: this runs before logger.ts's own config-driven
  // behavior is meaningfully established, mirroring config.ts's own
  // reasoning for using plain console during startup-time diagnostics.
  console.log(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "info",
      message: "OpenTelemetry tracing started",
      meta: { serviceName: config.otelServiceName, otlpEndpoint: config.otelExporterOtlpEndpoint ?? "(default)" },
    }),
  );
}

export async function shutdownTelemetry(): Promise<void> {
  await sdk?.shutdown();
}
