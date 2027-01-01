// -----------------------------------------------------------------------------
// PART 249 — Jyotish Mitra home Vastu check, round 4: rooms drawn to scale,
// 16 zones, the 32 door padas and a road hitting the plot. Pure rules.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { builtInTexts } from "../src/services/jyotish/starterService.js";
import { doorPada, readDrawing, zone16Of, type HomeDrawing } from "../src/services/jyotish/vastuDetail.js";

// 40 ft wide, 30 ft deep, the top of the plan points north.
const home: HomeDrawing = {
  width: 40,
  height: 30,
  topBearing: 0,
  boxes: [
    { room: "kitchen", x: 30, y: 20, w: 10, h: 10 },
    { room: "master_bedroom", x: 0, y: 20, w: 12, h: 10 },
    { room: "pooja", x: 34, y: 0, w: 6, h: 6 },
    { room: "living", x: 15, y: 11, w: 10, h: 8 },
    { room: "cut", x: 0, y: 0, w: 8, h: 8 },
  ],
  door: { x: 20, y: 0 },
};

describe("Part 249 — detailed home drawing (pure)", () => {
  it("rooms land in their zones, the middle ninth is the centre, cut boxes are missing corners", () => {
    const r = readDrawing(home, { kind: "house" });
    expect(r.detail.rooms.map((x) => [x.room, x.zone9, x.zone16])).toEqual([
      ["kitchen", "SE", "ESE"], ["master_bedroom", "SW", "SW"], ["pooja", "NE", "NE"], ["living", "C", null],
    ]);
    expect(r.detail.cuts).toEqual(["NW"]);
    expect(r.zones.find((z) => z.zone === "N")?.rooms.map((x) => x.room)).toEqual(["entrance"]);
  });

  it("16 zones are 22.5 degrees each", () => {
    expect([0, 11, 12, 90, 350].map(zone16Of)).toEqual(["N", "N", "NNE", "E", "N"]);
  });

  it("door padas on each side, counted from the side's starting corner", () => {
    expect(doorPada(home).pada).toMatchObject({ side: "N", pada: 5, name: "Soma", rating: "good" });
    expect(doorPada({ ...home, door: { x: 40, y: 5 } }).pada).toMatchObject({ side: "E", pada: 2, rating: "fine" });
    expect(doorPada({ ...home, door: { x: 5, y: 30 } }).pada).toMatchObject({ side: "S", pada: 8, name: "Mriga", rating: "avoid" });
    // Top of the plan pointing east: the plan's top-left corner is the north-east.
    expect(doorPada({ ...home, topBearing: 90, door: { x: 3, y: 0 } }).pada).toMatchObject({ side: "E", pada: 1, name: "Shikhi" });
    expect(doorPada({ ...home, topBearing: 30 })).toEqual({ pada: null, tilted: true });
  });

  it("a road hitting a plot from the south-south-west is an avoided Veedhi Shoola; flats skip it", () => {
    const plot = readDrawing({ ...home, roadHits: "SSW" }, { kind: "plot" });
    expect(plot.findings.find((f) => f.id === "plot.road_hit")).toMatchObject({ rating: "avoid", weight: 6 });
    expect(readDrawing({ ...home, roadHits: "SSW" }, { kind: "flat" }).findings.some((f) => f.id === "plot.road_hit")).toBe(false);
  });

  it("every key has a catalogue entry and an English text", async () => {
    const en = await builtInTexts("en");
    for (const key of readDrawing({ ...home, roadHits: "NNE" }, { kind: "plot" }).keys) {
      expect(catalogEntry(key), key).toBeTruthy();
      expect(en.get(key)?.simple, key).toBeTruthy();
    }
  });
});
