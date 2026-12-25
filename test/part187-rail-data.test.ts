// -----------------------------------------------------------------------------
// PART 187 — Skrim Rail round 1: reading and checking timetable files.
//
// Pure checks (no server): India-time helpers, run days, the open data CSV
// (day roll-over past midnight, missing columns), the datameet files, our own
// JSON, and the checks that drop broken trains or warn about weak data.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import { addDays, clockOf, dayBit, istDate, istMidnightMs, parseClock, parseRunDays, runsOn, runDaysCodes } from "../src/data/rail/time.js";
import { checkDataset, parseCsv, readDatameet, readGovCsv, readOwnJson } from "../src/data/rail/dataset.js";

describe("Part 187 — Skrim Rail time helpers", () => {
  it("reads clock times and rejects junk", () => {
    expect(parseClock("06:05")).toBe(365);
    expect(parseClock("23:59:30")).toBe(1439);
    expect(parseClock("None")).toBeNull();
    expect(parseClock("24:00")).toBeNull();
    expect(parseClock("")).toBeNull();
  });

  it("shows running minutes as a clock and a day", () => {
    expect(clockOf(1810)).toEqual({ hhmm: "06:10", day: 2 });
    expect(clockOf(0)).toEqual({ hhmm: "00:00", day: 1 });
  });

  it("India dates and midnights", () => {
    // 20:00 UTC on 1 Jan is 01:30 on 2 Jan in India.
    expect(istDate(Date.parse("2027-01-01T20:00:00Z"))).toBe("2027-01-02");
    expect(new Date(istMidnightMs("2027-01-02")).toISOString()).toBe("2027-01-01T18:30:00.000Z");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
  });

  it("run days", () => {
    expect(dayBit("2026-12-28")).toBe(1); // a Monday
    expect(dayBit("2027-01-03")).toBe(64); // a Sunday
    expect(parseRunDays("Mon, Wed, Fri")).toBe(1 | 4 | 16);
    expect(parseRunDays("daily")).toBe(127);
    expect(parseRunDays("1010100")).toBe(1 | 4 | 16);
    expect(parseRunDays("someday")).toBeNull();
    expect(runsOn(1 | 4, "2026-12-30")).toBe(true); // Wednesday
    expect(runsOn(1 | 4, "2026-12-31")).toBe(false); // Thursday
    expect(runDaysCodes(1 | 64)).toEqual(["mon", "sun"]);
  });
});

describe("Part 187 — Skrim Rail file reading", () => {
  const csv = [
    "Train No,Train Name,SEQ,Station Code,Station Name,Arrival time,Departure Time,Distance",
    "'12345,Test Express,1,AAA,Alpha Jn,00:00:00,22:00:00,0",
    "'12345,Test Express,2,BBB,Beta,23:30:00,23:35:00,120",
    "'12345,Test Express,3,CCC,\"Gamma, Town\",01:10:00,01:15:00,240",
    "'12345,Test Express,4,DDD,Delta,05:00:00,00:00:00,500",
  ].join("\r\n");

  it("parses quoted CSV fields", () => {
    expect(parseCsv('a,"b, c","d ""e"""\n1,2,3')).toEqual([["a", "b, c", 'd "e"'], ["1", "2", "3"]]);
  });

  it("reads the open data CSV and rolls times over midnight", () => {
    const { dataset, issues } = readGovCsv(csv);
    expect(issues).toEqual([]);
    expect(dataset.trains).toHaveLength(1);
    const t = dataset.trains[0];
    expect(t.number).toBe("12345");
    expect(t.runDays).toBe(127);
    expect(t.runDaysChecked).toBe(false);
    expect(t.stops.map((s) => [s.code, s.arr, s.dep])).toEqual([
      ["AAA", null, 1320],
      ["BBB", 1410, 1415],
      ["CCC", 1510, 1515],
      ["DDD", 1740, null],
    ]);
    expect(dataset.stations.find((s) => s.code === "CCC")?.name).toBe("Gamma, Town");
  });

  it("says which column is missing", () => {
    const { issues } = readGovCsv("Train No,Station Code\n1,AAA");
    expect(issues.some((i) => i.code === "missing_column")).toBe(true);
  });

  it("reads the datameet files", () => {
    const stations = { features: [{ properties: { code: "AAA", name: "Alpha", state: "X", zone: "SR" }, geometry: { type: "Point", coordinates: [78.5, 17.4] } }] };
    const trains = { features: [{ properties: { number: "12345", name: "Test", type: "Exp" } }] };
    const schedules = [
      { train_number: "12345", station_code: "AAA", station_name: "Alpha", arrival: "None", departure: "22:00:00", day: 1, id: 1 },
      { train_number: "12345", station_code: "BBB", station_name: "Beta", arrival: "02:00:00", departure: "None", day: 2, id: 2 },
    ];
    const { dataset } = readDatameet(stations, trains, schedules);
    expect(dataset.stations.find((s) => s.code === "AAA")).toMatchObject({ lat: 17.4, lon: 78.5 });
    expect(dataset.trains[0].stops.map((s) => [s.arr, s.dep])).toEqual([[null, 1320], [1560, null]]);
  });

  it("reads our own JSON with run days", () => {
    const { dataset } = readOwnJson({
      stations: [{ code: "aaa", name: "Alpha", lat: 17.4, lon: 78.5 }],
      trains: [{ number: "12345", name: "Test", runDays: "Mon,Fri", stops: [{ code: "AAA", dep: "22:00", km: 0 }, { code: "BBB", arr: "02:00", day: 2, km: 150 }] }],
    });
    expect(dataset.stations[0].code).toBe("AAA");
    expect(dataset.trains[0]).toMatchObject({ runDays: 17, runDaysChecked: true });
    expect(dataset.trains[0].stops[1].arr).toBe(1560);
  });
});

describe("Part 187 — Skrim Rail checks", () => {
  const station = (code: string, lat: number | null = 17, lon: number | null = 78) => ({ code, name: code, lat, lon });

  it("drops a train whose times go back and one that would be impossibly fast", () => {
    const { dataset, issues, dropped } = checkDataset({
      stations: [station("AAA"), station("BBB")],
      trains: [
        { number: "11111", name: "Back", type: null, runDays: 127, runDaysChecked: true, stops: [{ seq: 1, code: "AAA", arr: null, dep: 600, km: 0 }, { seq: 2, code: "BBB", arr: 500, dep: null, km: 10 }] },
        { number: "22222", name: "Fast", type: null, runDays: 127, runDaysChecked: true, stops: [{ seq: 1, code: "AAA", arr: null, dep: 600, km: 0 }, { seq: 2, code: "BBB", arr: 610, dep: null, km: 100 }] },
        { number: "33333", name: "Fine", type: null, runDays: 127, runDaysChecked: true, stops: [{ seq: 1, code: "AAA", arr: null, dep: 600, km: 0 }, { seq: 2, code: "BBB", arr: 660, dep: null, km: 80 }] },
      ],
    });
    expect(dataset.trains.map((t) => t.number)).toEqual(["33333"]);
    expect(dropped.trains).toBe(2);
    expect(issues.map((i) => i.code)).toEqual(expect.arrayContaining(["time_goes_back", "impossible_speed"]));
  });

  it("adds an unknown stop as a station without a place, and warns about unknown run days", () => {
    const { dataset, issues } = checkDataset({
      stations: [station("AAA")],
      trains: [{ number: "44444", name: "T", type: null, runDays: 127, runDaysChecked: false, stops: [{ seq: 1, code: "AAA", arr: null, dep: 600, km: null }, { seq: 2, code: "ZZZ", arr: 700, dep: null, km: null }] }],
    });
    expect(dataset.stations.find((s) => s.code === "ZZZ")).toMatchObject({ lat: null, lon: null });
    expect(issues.map((i) => i.code)).toEqual(expect.arrayContaining(["unknown_station", "run_days_unknown"]));
  });

  it("clears a place outside India and a distance that goes down", () => {
    const { dataset, issues } = checkDataset({
      stations: [station("AAA", 51.5, -0.1), station("BBB")],
      trains: [{ number: "55555", name: "T", type: null, runDays: 127, runDaysChecked: true, stops: [{ seq: 1, code: "AAA", arr: null, dep: 600, km: 50 }, { seq: 2, code: "BBB", arr: 700, dep: null, km: 20 }] }],
    });
    expect(dataset.stations.find((s) => s.code === "AAA")).toMatchObject({ lat: null });
    expect(dataset.trains[0].stops.every((s) => s.km === null)).toBe(true);
    expect(issues.map((i) => i.code)).toEqual(expect.arrayContaining(["station_outside_india", "distance_goes_back"]));
  });
});
