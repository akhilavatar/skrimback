// -----------------------------------------------------------------------------
// PART 247 — Jyotish Mitra home Vastu check, round 1: the compass-grid
// layout, score, findings and remedies. Nothing is stored.
// -----------------------------------------------------------------------------
import { beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { bandFor, readHome, type HomeLayout } from "../src/services/jyotish/vastuHome.js";
import { builtInTexts } from "../src/services/jyotish/starterService.js";
import { VASTU_KEYS } from "../src/services/jyotish/starter/vastuTexts.js";
import { VASTU_INDIC_ROWS } from "../src/services/jyotish/starter/vastuIndic.js";

const classic: HomeLayout = {
  kind: "house",
  cells: { NE: ["pooja"], SE: ["kitchen"], SW: ["master_bedroom"], N: ["entrance"], NW: ["toilet"], C: ["open_space"], W: ["dining"], E: ["living"] },
  doorFacing: "N",
  habits: { sleepHead: "S", cookFacing: "E", workFacing: "N" },
  plot: { higherSide: "SW", roads: ["N"] },
};

describe("Part 247 — home Vastu rules (pure)", () => {
  it("a classically laid out home scores full marks", () => {
    const r = readHome(classic);
    expect(r.score).toBe(100);
    expect(r.band).toBe("good");
    expect(r.findings.some((f) => f.rating === "avoid")).toBe(false);
  });

  it("a cut north-east, a staircase in the centre and a south-west door are the biggest points", () => {
    const r = readHome({ kind: "flat", cells: { C: ["staircase"], SW: ["entrance"] }, missing: ["NE"], doorFacing: "SW" });
    const top = r.findings.slice(0, 3).map((f) => f.id);
    expect(top).toEqual(["shape.cut.NE", "centre.staircase", "room.entrance.SW"]);
    expect(r.findings.find((f) => f.id === "centre.staircase")?.remedyKey).toBe("vastu.remedy.centre");
    expect(r.score).toBe(100 - 15 - 10 - 10 - 6);
  });

  it("rooms in a missing box are ignored, and the centre can never be missing", () => {
    const r = readHome({ kind: "flat", cells: { NE: ["toilet"] }, missing: ["NE"] });
    expect(r.zones.find((z) => z.zone === "NE")).toMatchObject({ missing: true, rooms: [] });
    expect(r.findings.some((f) => f.id.startsWith("room.toilet"))).toBe(false);
  });

  it("the same room in many avoided boxes can't sink the score alone", () => {
    const r = readHome({ kind: "flat", cells: { NE: ["toilet"], SW: ["toilet"], E: ["toilet"] } });
    expect(r.findings.filter((f) => f.room === "toilet").reduce((n, f) => n + f.weight, 0)).toBe(20);
  });

  it("plot questions are skipped for flats", () => {
    const r = readHome({ kind: "flat", cells: {}, plot: { higherSide: "NE", roads: ["S"] } });
    expect(r.findings.some((f) => f.area === "plot")).toBe(false);
  });

  it("score bands", () => {
    expect([bandFor(95), bandFor(70), bandFor(45), bandFor(10)]).toEqual(["good", "fairly_good", "mixed", "needs_care"]);
  });

  it("every key a reading asks for is in the catalogue and has an English text", async () => {
    const en = await builtInTexts("en");
    const r1 = readHome(classic);
    const r2 = readHome({ kind: "plot", cells: { NE: ["kitchen", "store", "utility", "balcony"], C: ["toilet", "living"], SW: ["open_space"] }, missing: ["SE", "N"], doorFacing: "S", habits: { sleepHead: "N", cookFacing: "S", workFacing: "W" }, plot: { higherSide: "NE", roads: ["S", "W"] } });
    for (const key of [...r1.keys, ...r2.keys]) {
      expect(catalogEntry(key), key).toBeTruthy();
      expect(en.get(key)?.simple, key).toBeTruthy();
    }
  });
});

describe("Part 247 — round 5: Vastu texts in five languages", () => {
  it("every language list is in step with the English one", () => {
    expect(VASTU_INDIC_ROWS).toEqual({ hi: VASTU_KEYS.length, te: VASTU_KEYS.length, ta: VASTU_KEYS.length, kn: VASTU_KEYS.length });
  });

  it("every Vastu text has a built-in title and line in Hindi, Telugu, Tamil and Kannada", async () => {
    for (const lang of ["hi", "te", "ta", "kn"]) {
      const texts = await builtInTexts(lang);
      for (const key of VASTU_KEYS) {
        expect(texts.get(key)?.title, `${lang} ${key}`).toBeTruthy();
        expect(texts.get(key)?.simple, `${lang} ${key}`).toBeTruthy();
      }
    }
    expect((await builtInTexts("hi")).get("vastu.home.intro")?.title).toBe("मेरा घर जाँचें");
  });
});

describe("Part 247 — POST /jyotish/vastu/home", () => {
  let server: TestServerHandle;
  const who = `part247-${Date.now().toString(36)}`;
  const post = async (body: unknown) => {
    const res = await fetch(`${server.baseUrl}/jyotish/vastu/home`, {
      method: "POST",
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });

  it("reads a home", async () => {
    const r = await post(classic);
    expect(r.status).toBe(200);
    expect(r.j.home.score).toBe(100);
    expect(r.j.fit).toBeNull();
  });

  it("round 3: someone else's or an unknown profile is not found", async () => {
    const r = await post({ ...classic, profileId: "00000000-0000-4000-8000-000000000000" });
    expect(r.status).toBe(404);
  });

  it("refuses unknown rooms, a missing centre and stray fields", async () => {
    expect((await post({ kind: "flat", cells: { N: ["swimming_pool"] } })).status).toBe(400);
    expect((await post({ kind: "flat", cells: {}, missing: ["C"] })).status).toBe(400);
    expect((await post({ kind: "flat", cells: {}, owner: "x" })).status).toBe(400);
  });
});
