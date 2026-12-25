// -----------------------------------------------------------------------------
// PART 201 — 3D round J4: the sky at birth. Pure checks: the Lagna sits on the
// eastern horizon, the Sun is up at noon and down at midnight, Ketu is
// opposite Rahu in the sky.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import { birthSky } from "../src/services/jyotish/birthSky.js";
import { grahaPositions, siderealAscendant } from "../src/services/jyotish/astro.js";

const DELHI = { lat: 28.61, lon: 77.21 };

function skyAt(iso: string) {
  const utc = new Date(iso);
  const pos = grahaPositions(utc, "mean");
  const lon = (id: string) => pos.find((p) => p.id === id)!.longitude;
  return birthSky(utc, DELHI.lat, DELHI.lon, { rahu: lon("rahu"), ketu: lon("ketu"), lagna: siderealAscendant(utc, DELHI.lat, DELHI.lon) });
}

describe("Part 201 — 3D birth sky (pure)", () => {
  it("the Lagna is on the eastern horizon", () => {
    for (const iso of ["2026-03-01T01:00:00Z", "2026-07-15T13:30:00Z", "2026-11-20T20:00:00Z"]) {
      const s = skyAt(iso);
      // refraction lifts it by about half a degree
      expect(Math.abs(s.lagna!.altitude)).toBeLessThan(1);
      expect(s.lagna!.azimuth).toBeGreaterThan(0);
      expect(s.lagna!.azimuth).toBeLessThan(180);
    }
  });

  it("the Sun is high at noon in Delhi and below the horizon at midnight", () => {
    const noon = skyAt("2026-06-21T06:45:00Z").grahas.find((g) => g.id === "sun")!;
    const night = skyAt("2026-06-21T18:45:00Z").grahas.find((g) => g.id === "sun")!;
    expect(noon.altitude).toBeGreaterThan(75);
    expect(night.altitude).toBeLessThan(-30);
  });

  it("Ketu is opposite Rahu", () => {
    const s = skyAt("2026-01-10T05:00:00Z");
    const r = s.grahas.find((g) => g.id === "rahu")!;
    const k = s.grahas.find((g) => g.id === "ketu")!;
    // opposite points on the sphere: heights roughly mirror each other
    expect(r.altitude + k.altitude).toBeLessThan(2);
    expect(r.altitude + k.altitude).toBeGreaterThan(-2);
  });
});
