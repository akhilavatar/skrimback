// -----------------------------------------------------------------------------
// PART 248 — Jyotish Mitra home Vastu check, round 3: does this home suit
// the person? Element, period and name directions, and the Aayadi measures
// (off by default). Pure rules; the route is covered in part 247.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { builtInTexts } from "../src/services/jyotish/starterService.js";
import { aayadi, elementOf, homeFit, PLANET_DIRECTION, type FitInput } from "../src/services/jyotish/vastuFit.js";
import "../src/services/jyotish/vastuHome.js";

const base: FitInput = {
  lagnaRashi: 5, // Simha, fire: east
  moonRashi: 4, // Karka, water: north
  moonLongitude: 100,
  birthUtc: new Date("1990-05-15T05:00:00Z"),
  birthNakshatra: 8,
  name: "",
  home: { kind: "flat", cells: {} },
  atMs: Date.parse("2027-01-01T00:00:00Z"),
  aayadiOn: false,
};

describe("Part 248 — home fit (pure)", () => {
  it("sign elements give their directions", () => {
    expect([1, 2, 3, 4, 5, 8, 12].map(elementOf)).toEqual(["fire", "earth", "air", "water", "fire", "water", "water"]);
    expect(PLANET_DIRECTION.jupiter).toBe("NE");
    expect(PLANET_DIRECTION.ketu).toBeNull();
  });

  it("a door facing the Moon's or Lagna's direction is a strong match", () => {
    expect(homeFit({ ...base, home: { kind: "flat", cells: {}, doorFacing: "N" } }).door?.match).toBe("strong");
    expect(homeFit({ ...base, home: { kind: "flat", cells: {}, doorFacing: "NE" } }).door?.match).toBe("strong");
    expect(homeFit({ ...base, home: { kind: "flat", cells: {}, doorFacing: "SW" } }).door?.match).not.toBe("strong");
  });

  it("the running period's zone is read from the home", () => {
    const f = homeFit(base);
    expect(f.dasha).not.toBeNull();
    const z = f.dasha!.direction;
    if (z) {
      const busy = homeFit({ ...base, home: { kind: "flat", cells: { [z]: ["toilet"] } } });
      expect(busy.dashaZone).toEqual({ zone: z, state: "busy" });
      const cut = homeFit({ ...base, home: { kind: "flat", cells: {}, missing: [z] } });
      expect(cut.dashaZone?.state).toBe("missing");
    }
  });

  it("Aayadi only when switched on and both sizes are given", () => {
    expect(homeFit({ ...base, home: { kind: "house", cells: {}, lengthFt: 40, widthFt: 30 } }).aayadi).toBeNull();
    expect(homeFit({ ...base, aayadiOn: true, home: { kind: "house", cells: {}, lengthFt: 40 } }).aayadi).toBeNull();
    expect(homeFit({ ...base, aayadiOn: true, home: { kind: "house", cells: {}, lengthFt: 40, widthFt: 30 } }).aayadi?.areaSqFt).toBe(1200);
  });

  it("Aayadi numbers for 40 x 30 feet", () => {
    expect(aayadi(40, 30, 8, "birth")).toMatchObject({ aaya: 12, vyaya: 10, yoni: 8, houseNakshatra: 15, tara: 8, aayaOk: true, yoniOk: false, taraOk: true });
  });

  it("every key has a catalogue entry and an English text", async () => {
    const en = await builtInTexts("en");
    const f = homeFit({ ...base, name: "Akhil", aayadiOn: true, home: { kind: "house", cells: { NE: ["pooja"] }, doorFacing: "E", lengthFt: 40, widthFt: 30 } });
    for (const key of f.keys) {
      expect(catalogEntry(key), key).toBeTruthy();
      expect(en.get(key)?.simple, key).toBeTruthy();
    }
  });
});
