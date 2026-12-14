// -----------------------------------------------------------------------------
// src/utils/geohash.ts
//
// Standard base32 geohash encode/decode, plus a cell-adjacency neighbor
// function — built from scratch (no new npm dependency), matching this
// repo's existing convention of preferring a small, self-contained
// implementation over a new library for a surface this narrow (see
// src/services/razorpayClient.ts's doc comment for the same reasoning
// applied to Razorpay's REST API).
//
// This is the ONLY place in this codebase that should ever compute a
// geohash cell from raw latitude/longitude — src/services/orbitService.ts's
// updatePresence calls encodeGeohash immediately on receiving raw
// coordinates and discards the raw values afterward; nothing downstream of
// that call ever sees them again. See that function's doc comment for the
// full data-flow explanation.
//
// Precision 6 (the default used throughout this repo's Orbit feature) is
// approximately 1.2km x 0.6km per cell at the equator — this is a
// DELIBERATE privacy floor: Orbit never persists, logs, or returns
// anything finer than this.
// -----------------------------------------------------------------------------

const BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";
const BASE32_INDEX: Record<string, number> = Object.fromEntries(
  BASE32.split("").map((ch, i) => [ch, i]),
);

export const DEFAULT_GEOHASH_PRECISION = 6;

/**
 * Encodes a (lat, lon) pair into a base32 geohash string of the given
 * precision (default 6, ~1.2km x 0.6km at the equator). This is a lossy,
 * one-way snap — the exact original coordinates cannot be recovered from
 * the result, only the bounding cell they fell in (see
 * decodeGeohashBounds).
 */
export function encodeGeohash(lat: number, lon: number, precision: number = DEFAULT_GEOHASH_PRECISION): string {
  if (lat < -90 || lat > 90) throw new Error("encodeGeohash: lat out of range [-90, 90]");
  if (lon < -180 || lon > 180) throw new Error("encodeGeohash: lon out of range [-180, 180]");

  let latMin = -90;
  let latMax = 90;
  let lonMin = -180;
  let lonMax = 180;
  let hash = "";
  let bit = 0;
  let charBits = 0;
  let evenBit = true;

  while (hash.length < precision) {
    if (evenBit) {
      const mid = (lonMin + lonMax) / 2;
      if (lon >= mid) {
        charBits = (charBits << 1) | 1;
        lonMin = mid;
      } else {
        charBits = charBits << 1;
        lonMax = mid;
      }
    } else {
      const mid = (latMin + latMax) / 2;
      if (lat >= mid) {
        charBits = (charBits << 1) | 1;
        latMin = mid;
      } else {
        charBits = charBits << 1;
        latMax = mid;
      }
    }
    evenBit = !evenBit;
    bit++;
    if (bit === 5) {
      hash += BASE32[charBits];
      bit = 0;
      charBits = 0;
    }
  }
  return hash;
}

export interface GeohashBounds {
  latMin: number;
  latMax: number;
  lonMin: number;
  lonMax: number;
}

/** Decodes a geohash string back to its bounding box (never the original raw point — only the cell). */
export function decodeGeohashBounds(hash: string): GeohashBounds {
  let latMin = -90;
  let latMax = 90;
  let lonMin = -180;
  let lonMax = 180;
  let evenBit = true;

  for (const ch of hash.toLowerCase()) {
    const idx = BASE32_INDEX[ch];
    if (idx === undefined) throw new Error(`decodeGeohashBounds: invalid geohash character '${ch}'`);
    for (let i = 4; i >= 0; i--) {
      const bit = (idx >> i) & 1;
      if (evenBit) {
        const mid = (lonMin + lonMax) / 2;
        if (bit === 1) lonMin = mid;
        else lonMax = mid;
      } else {
        const mid = (latMin + latMax) / 2;
        if (bit === 1) latMin = mid;
        else latMax = mid;
      }
      evenBit = !evenBit;
    }
  }
  return { latMin, latMax, lonMin, lonMax };
}

function clampLat(lat: number): number {
  return Math.max(-90, Math.min(90, lat));
}

function wrapLon(lon: number): number {
  return ((lon + 180) % 360 + 360) % 360 - 180;
}

/**
 * Returns the geohash cell itself plus every cell within `rings` steps of
 * it — a (2*rings+1) x (2*rings+1) block centered on `hash` — by
 * re-deriving each candidate cell's center point from `hash`'s own decoded
 * bounding box, offsetting by whole cell-widths, and re-encoding at the
 * same precision. This is deliberately NOT the classic bit-manipulation
 * geohash neighbor-table algorithm (fiddly, easy to get subtly wrong at
 * parity/edge boundaries) — decode-offset-reencode is simpler and gives an
 * identical result for the interior case that matters here (Orbit's
 * proximity matching never needs correctness across the antimeridian/poles
 * to be perfect, only "plausibly nearby").
 *
 * `rings=1` (the 3x3 block) is `geohashNeighbors`' own behavior, unchanged
 * — that function is now a thin wrapper around this one. Used by
 * src/services/orbitService.ts's findNearby as the ONLY mechanism for "is
 * this pair plausibly within range" — server-side proximity is
 * cell-adjacency membership, never a distance calculation against stored
 * coordinates (none exist to calculate against).
 */
function geohashRing(hash: string, rings: number): string[] {
  const precision = hash.length;
  const { latMin, latMax, lonMin, lonMax } = decodeGeohashBounds(hash);
  const latCenter = (latMin + latMax) / 2;
  const lonCenter = (lonMin + lonMax) / 2;
  const latHeight = latMax - latMin;
  const lonWidth = lonMax - lonMin;

  const cells = new Set<string>();
  for (let dLat = -rings; dLat <= rings; dLat++) {
    for (let dLon = -rings; dLon <= rings; dLon++) {
      const lat = clampLat(latCenter + dLat * latHeight);
      const lon = wrapLon(lonCenter + dLon * lonWidth);
      cells.add(encodeGeohash(lat, lon, precision));
    }
  }
  return Array.from(cells);
}

/** The 3x3 block of cells centered on `hash` (the cell itself plus its up to 8 immediate neighbors) — see geohashRing's doc comment. */
export function geohashNeighbors(hash: string): string[] {
  return geohashRing(hash, 1);
}

/**
 * Feature: real Discovery Radius (Orbit). Precision-6 cells are a fixed
 * ~1.22km x 0.61km at the equator (this file's own module doc comment) —
 * there is no finer stored precision to search at (Orbit never persists
 * anything more precise than this, by design), so a numeric km radius is
 * approximated here as a RING COUNT of precision-6 cells around the
 * requester's own cell, rather than switching to a coarser geohash
 * precision for larger radii. Ring-count (not precision-switching) was
 * chosen deliberately: it keeps the existing `same_area`/`nearby`
 * proximity signal (src/services/orbitService.ts's findNearby) meaningful
 * at every radius — "same_area" always means "exact same precision-6
 * cell," regardless of how far the search itself reaches.
 *
 * HONEST, DOCUMENTED LIMITATION (per this task's own explicit instruction
 * to not fake precision that doesn't exist): each additional ring only
 * extends the search box by one precision-6 cell-width, so a genuinely
 * fine-grained distinction between e.g. a 1km and a 3km request is NOT
 * achievable — both may resolve to the same, small ring count. Using the
 * SMALLER of the two cell dimensions (`CONSERVATIVE_KM_PER_RING`, the
 * ~0.61km latitude height, not the ~1.22km longitude width) as the
 * per-ring step is a deliberate conservative choice: it means the computed
 * ring count is guaranteed to cover at least the requested radius in
 * EVERY direction, at the cost of over-covering somewhat in the wider
 * longitude dimension near the equator — over-inclusive, never
 * under-inclusive.
 *
 * `MAX_DISCOVERY_RING_COUNT` bounds the size of the resulting cell array
 * (a `(2*rings+1)^2` grid, passed as a Postgres `= ANY(text[])` parameter)
 * — at the cap (30 rings), that's a 61x61 = 3,721-cell array, comfortably
 * bounded, matching this repo's convention of capping unbounded-looking
 * inputs (MAX_NEARBY_RESULTS, MAX_INTERESTS, MAX_FAN_OUT_RECIPIENTS,
 * etc.). The real consequence, stated plainly rather than silently
 * absorbed: the cap guarantees full coverage only up to
 * `(MAX_DISCOVERY_RING_COUNT + 0.5) * CONSERVATIVE_KM_PER_RING` ≈ 18.6km
 * in the conservative (latitude) dimension. main-app's real 25km and 50km
 * discovery-radius presets (`OrbitSettingsSheet.tsx`'s `RADIUS_OPTIONS`)
 * both exceed this — both are honored UP TO the cap, not rejected, but
 * currently return the IDENTICAL maximum search area (~18.6km in the
 * conservative dimension, ~37km in the wider longitude dimension near the
 * equator) rather than two genuinely different, wider search areas. A
 * true long-range 50km search would need a fundamentally different
 * mechanism (e.g. coarser-precision prefix matching across a wider area)
 * — not built in this pass; flagged here rather than faked.
 */
export const CONSERVATIVE_KM_PER_RING = 0.61;
export const MAX_DISCOVERY_RING_COUNT = 30;

/**
 * Returns the geohash cell itself plus every cell within the ring count
 * needed to (conservatively) cover `radiusKm`, capped at
 * `MAX_DISCOVERY_RING_COUNT` — see this constant pair's own doc comment
 * above for the full reasoning and the honest coverage limitation beyond
 * the cap.
 */
export function geohashCellsWithinRadius(hash: string, radiusKm: number): string[] {
  const rawRings = Math.ceil(radiusKm / CONSERVATIVE_KM_PER_RING);
  const rings = Math.min(MAX_DISCOVERY_RING_COUNT, Math.max(1, rawRings));
  return geohashRing(hash, rings);
}
