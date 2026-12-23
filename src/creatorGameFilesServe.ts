// -----------------------------------------------------------------------------
// src/creatorGameFilesServe.ts
//
// Creator round 5: when creator games are stored locally (Docker on your
// computer — CREATOR_GAMES_STORAGE=local), this server serves the files at
// /creator-games-files/<gameId>/<versionId>/<path>. In production the files
// come from S3 through their own domain (CREATOR_GAMES_PLAY_BASE_URL) and
// this route is not mounted.
//
// Every response is locked down for untrusted game code:
//   - Content-Security-Policy `sandbox allow-scripts allow-pointer-lock`:
//     even opened directly, the page runs with no origin of its own, so it
//     can't read this server's storage or act as it
//   - frame-ancestors: only the app's own origins may show it in a frame
//   - Cross-Origin-Resource-Policy: cross-origin, because a sandboxed page
//     has no origin and would otherwise be refused its own images/scripts
//   - no directory listings, no dotfiles, no-sniff
// -----------------------------------------------------------------------------

import express from "express";
import type { Express, Response } from "express";
import { join } from "node:path";
import { config } from "./config.js";

export const GAME_FILES_PATH = "/creator-games-files";

/** The CSP every creator game file is served with (also suggested for the CDN). */
export function gameFilesCsp(frameAncestors: string[]): string {
  const ancestors = frameAncestors.length > 0 ? frameAncestors.join(" ") : "*";
  return [
    "sandbox allow-scripts allow-pointer-lock",
    // Round 9: a game may only use files from its own zip (no loading from
    // other sites), so the automatic check at upload sees everything the
    // game can show.
    "default-src 'self' data: blob:",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' data: blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${ancestors}`,
  ].join("; ");
}

export function mountCreatorGameFiles(app: Express): void {
  if (config.creatorGames.storage !== "local") return;
  const csp = gameFilesCsp(config.allowedOrigins);
  app.use(
    GAME_FILES_PATH,
    express.static(join(config.creatorGames.localDir, "creator-games"), {
      dotfiles: "deny",
      index: false,
      redirect: false,
      fallthrough: false,
      immutable: true,
      maxAge: "365d",
      setHeaders: (res: Response) => {
        res.removeHeader("X-Frame-Options");
        res.setHeader("Content-Security-Policy", csp);
        res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
        res.setHeader("Cross-Origin-Embedder-Policy", "unsafe-none");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader("X-Content-Type-Options", "nosniff");
      },
    }),
  );
}
