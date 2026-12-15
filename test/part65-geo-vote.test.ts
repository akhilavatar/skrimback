/**
 * Round 15 (CON-B32): offline reverse geocoding lets the nearest post offices
 * vote on the district, so one mislocated office in the India Post data can't
 * put a Mumbai location in Vidisha.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { __setGeoMode, reverseGeocode, nearestOffice } from "../src/services/geoService.js";

describe("part65 offline reverse geocode by vote", () => {
  beforeAll(() => __setGeoMode("offline"));

  it("Mumbai resolves to Mumbai, not the mislocated Vidisha office", async () => {
    // The single nearest office here is a Vidisha village with wrong coordinates.
    expect(nearestOffice(19.076, 72.8777)!.km).toBeLessThan(1);
    const a = await reverseGeocode(19.076, 72.8777);
    expect(a).toMatchObject({ state: "Maharashtra", source: "offline" });
    expect(a!.district).toMatch(/^Mumbai/);
  });

  it("big cities still resolve to their own district", async () => {
    expect((await reverseGeocode(17.385, 78.4867))!.district).toBe("Hyderabad");
    expect((await reverseGeocode(28.4595, 77.0266))!.district).toBe("Gurugram");
    expect((await reverseGeocode(14.5, 79.9))!.district).toBe("Nellore");
  });

  it("no trusted name far from any office", async () => {
    expect(await reverseGeocode(15, 70)).toBeNull();
  });
});
