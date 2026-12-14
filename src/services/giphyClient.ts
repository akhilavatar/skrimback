// -----------------------------------------------------------------------------
// src/services/giphyClient.ts
//
// Thin wrapper around Giphy's public Search API. Uses Node's built-in
// `https` rather than adding a Giphy SDK or a general-purpose HTTP client
// dependency — same "prefer Node's own https over a new library for a call
// surface this small (one GET)" reasoning this repo already applies in
// razorpayClient.ts's own doc comment.
//
// The Giphy API key (config.giphy.apiKey) is a SECRET — never sent to, or
// exposed to, the client. This is why src/mediaRegistry.ts's GET
// /media/gif-search route exists as a server-side proxy at all: the client
// only ever talks to this signaling service, never directly to Giphy.
// -----------------------------------------------------------------------------

import https from "node:https";
import { config } from "../config.js";

const GIPHY_API_HOST = "api.giphy.com";
const DEFAULT_SEARCH_LIMIT = 25;
const MAX_SEARCH_LIMIT = 50;

export interface GifSearchResult {
  id: string;
  url: string;
  previewUrl: string;
}

interface GiphyImageShape {
  url?: string;
}

interface GiphySearchResponseItem {
  id: string;
  images?: {
    original?: GiphyImageShape;
    fixed_width?: GiphyImageShape;
    fixed_width_small?: GiphyImageShape;
  };
}

interface GiphySearchResponse {
  data?: GiphySearchResponseItem[];
}

export class GiphyNotConfiguredError extends Error {
  constructor() {
    super("GIF search is not configured in this environment.");
    this.name = "GiphyNotConfiguredError";
  }
}

/**
 * Real GET https://api.giphy.com/v1/gifs/search — the API key travels as a
 * query param (Giphy's own documented auth scheme for this endpoint, no
 * separate header-based auth exists for it). Throws on a non-2xx response
 * or malformed JSON — same "no silent fallback" posture as
 * razorpayClient.ts's createRazorpayOrder; a caller (src/mediaRegistry.ts)
 * decides how to report that as an HTTP response.
 */
export function searchGifs(query: string, limit?: number): Promise<GifSearchResult[]> {
  if (!config.giphy) return Promise.reject(new GiphyNotConfiguredError());

  const clampedLimit = Math.min(Math.max(limit ?? DEFAULT_SEARCH_LIMIT, 1), MAX_SEARCH_LIMIT);
  const searchParams = new URLSearchParams({
    api_key: config.giphy.apiKey,
    q: query,
    limit: String(clampedLimit),
    rating: "pg-13",
  });

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: GIPHY_API_HOST,
        path: `/v1/gifs/search?${searchParams.toString()}`,
        method: "GET",
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          raw += chunk;
        });
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          let parsed: unknown;
          try {
            parsed = raw.length > 0 ? JSON.parse(raw) : {};
          } catch {
            reject(new Error(`Giphy search returned a non-JSON response (status ${status}).`));
            return;
          }

          if (status < 200 || status >= 300) {
            reject(new Error(`Giphy search failed (status ${status}).`));
            return;
          }

          const data = (parsed as GiphySearchResponse).data ?? [];
          const results: GifSearchResult[] = data
            .map((item): GifSearchResult | undefined => {
              const url = item.images?.original?.url;
              const previewUrl = item.images?.fixed_width_small?.url ?? item.images?.fixed_width?.url ?? url;
              if (!url || !previewUrl) return undefined;
              return { id: item.id, url, previewUrl };
            })
            .filter((r): r is GifSearchResult => r !== undefined);

          resolve(results);
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}
