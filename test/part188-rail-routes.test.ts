// -----------------------------------------------------------------------------
// PART 188 — Skrim Rail round 2: route lines.
//
// Pure checks: distances, snapping a fix onto a line (and the km window that
// stops a doubled-back line from snapping to the wrong side), points at a km,
// simplification, and building a train's route along a small made-up track
// network, with a straight-line fallback where the tracks stop.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import { bearingDeg, cumulativeKm, haversineKm, pointAtKm, projectOnLine, simplifyLine, type LonLat } from "../src/data/rail/geo.js";
import { TrackGraph, buildRoute } from "../src/services/rail/routeBuild.js";

describe("Part 188 — Skrim Rail map maths", () => {
  it("haversine: one degree of latitude is about 111 km", () => {
    expect(haversineKm([78, 17], [78, 18])).toBeCloseTo(111.2, 0);
    expect(bearingDeg([78, 17], [78, 18])).toBeCloseTo(0, 3);
    expect(bearingDeg([78, 17], [79, 17])).toBeCloseTo(90, 0);
  });

  const line: LonLat[] = [[78, 17], [78, 17.5], [78.5, 17.5]];
  const cum = cumulativeKm(line);

  it("projects a fix onto the line", () => {
    const p = projectOnLine(line, cum, [78.01, 17.25])!;
    expect(p.km).toBeCloseTo(haversineKm([78, 17], [78, 17.25]), 0);
    expect(p.offM).toBeGreaterThan(900);
    expect(p.offM).toBeLessThan(1200);
    expect(p.seg).toBe(0);
  });

  it("finds the point at a km and clamps the ends", () => {
    const mid = pointAtKm(line, cum, cum[1]);
    expect(mid[1]).toBeCloseTo(17.5, 6);
    expect(pointAtKm(line, cum, -5)).toEqual(line[0]);
    expect(pointAtKm(line, cum, 1e6)).toEqual(line[2]);
  });

  it("the km window keeps a doubled-back line on the right side", () => {
    // out and back along almost the same path
    const loop: LonLat[] = [[78, 17], [78, 17.5], [78.002, 17.5], [78.002, 17]];
    const c = cumulativeKm(loop);
    const nearEnd = projectOnLine(loop, c, [78.0015, 17.05], c[3] - 5, 10)!;
    expect(nearEnd.km).toBeGreaterThan(c[2]);
    const nearStart = projectOnLine(loop, c, [78.0015, 17.05], 5, 10)!;
    expect(nearStart.km).toBeLessThan(c[1]);
  });

  it("simplifies a straight run of points to its ends", () => {
    const pts: LonLat[] = Array.from({ length: 50 }, (_, i) => [78 + i * 0.001, 17] as LonLat);
    expect(simplifyLine(pts, 5)).toEqual([pts[0], pts[49]]);
  });
});

describe("Part 188 — Skrim Rail route building", () => {
  // A track that bends east then north: A(78,17) -> (78.3,17) -> (78.3,17.3) = C, with B on the bend
  const tracks = {
    features: [
      { geometry: { type: "LineString", coordinates: [[78, 17], [78.1, 17], [78.2, 17], [78.3, 17]] } },
      { geometry: { type: "LineString", coordinates: [[78.3, 17], [78.3, 17.1], [78.3, 17.2], [78.3, 17.3]] } },
    ],
  };
  const g = TrackGraph.fromGeoJson(tracks);

  it("joins lines at shared points and snaps stations", () => {
    expect(g.size).toBe(7);
    expect(g.nearest([78.001, 17.001], 2)).not.toBeNull();
    expect(g.nearest([79, 18], 2)).toBeNull();
  });

  it("follows the tracks, not the straight line", () => {
    const r = buildRoute(g, [
      { code: "AAA", place: [78, 17], km: 0 },
      { code: "BBB", place: [78.3, 17], km: 32 },
      { code: "CCC", place: [78.3, 17.3], km: 65 },
    ])!;
    expect(r.kind).toBe("tracks");
    const straight = haversineKm([78, 17], [78.3, 17.3]);
    expect(r.lengthKm).toBeGreaterThan(straight + 10);
    expect(r.stopKm[0]).toBe(0);
    expect(r.stopKm[1]!).toBeCloseTo(haversineKm([78, 17], [78.3, 17]), 0);
    expect(r.stopKm[2]!).toBeCloseTo(r.lengthKm, 1);
  });

  it("goes straight where there are no tracks, and places a stop with no map place", () => {
    const r = buildRoute(g, [
      { code: "AAA", place: [78, 17], km: 0 },
      { code: "MID", place: null, km: 16 },
      { code: "BBB", place: [78.3, 17], km: 32 },
      { code: "FAR", place: [79, 17.3], km: 120 },
    ])!;
    expect(r.kind).toBe("mixed");
    expect(r.stopKm[1]!).toBeCloseTo(r.stopKm[2]! / 2, 0);
    expect(r.stopKm[3]!).toBeGreaterThan(r.stopKm[2]!);
  });

  it("needs at least two stations with a place", () => {
    expect(buildRoute(g, [{ code: "AAA", place: [78, 17], km: 0 }, { code: "BBB", place: null, km: 5 }])).toBeNull();
  });
});
