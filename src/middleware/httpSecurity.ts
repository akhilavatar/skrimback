// -----------------------------------------------------------------------------
// HTTP hardening: helmet (security headers, disables X-Powered-By),
// compression, and request body size limits. Applied once at app setup in
// server.ts, before routes. CORS itself stays exactly as it was
// (server.ts) — that's origin allow-listing, a distinct concern from
// generic header hardening.
// -----------------------------------------------------------------------------

import compression from "compression";
import express, { type Express } from "express";
import helmet from "helmet";
import { config } from "../config.js";

export function applyHttpSecurity(app: Express): void {
  // helmet() sets X-Content-Type-Options, X-Frame-Options, HSTS (in prod),
  // and — notably — removes X-Powered-By, so app.disable('x-powered-by')
  // isn't separately needed, but we set it explicitly too for clarity and
  // defense-in-depth in case helmet's defaults ever change upstream.
  app.disable("x-powered-by");
  app.use(
    helmet({
      // This is a pure API (JSON + WS upgrade), not an HTML-serving app, so
      // a strict default CSP that would only matter for HTML responses is
      // unnecessary noise; keep helmet's other protections (frame options,
      // no-sniff, HSTS, etc.) at their secure defaults.
      contentSecurityPolicy: false,
    }),
  );
  app.use(compression());
  app.use(express.json({ limit: config.httpJsonBodyLimit }));
}
