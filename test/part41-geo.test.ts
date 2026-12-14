// -----------------------------------------------------------------------------
// PART 41 — automatic location (India): PIN codes, reverse geocoding
// (India Post offline fallback — the Amazon Location path is mocked away in
// tests), one spelling for state/district names, and Vyapora matching that
// ignores spelling differences.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { __setGeoMode, canonicalDistrict, canonicalState, lookupPincode, nearestOffice } from "../src/services/geoService.js";

describe("Part 41 — automatic location", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [seller, buyer] = ["seller", "buyer"].map((n) => `part41-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    __setGeoMode("offline");
  });
  afterAll(async () => {
    __setGeoMode(null);
    await pool.query("DELETE FROM vyapora_listings WHERE seller_id LIKE 'part41-%'").catch(() => {});
    await pool.query("DELETE FROM vyapora_shops WHERE user_id LIKE 'part41-%'").catch(() => {});
  });

  it("fixes state and district spellings", () => {
    expect(canonicalState("Andhrapradesh")).toBe("Andhra Pradesh");
    expect(canonicalState("andhra pradesh")).toBe("Andhra Pradesh");
    expect(canonicalState("AP")).toBe("Andhra Pradesh");
    expect(canonicalState("Orissa")).toBe("Odisha");
    expect(canonicalState("Tamilnadu")).toBe("Tamil Nadu");
    expect(canonicalDistrict("SPSR Nellore", "AP")).toBe("Nellore");
    expect(canonicalDistrict("nellore")).toBe("Nellore");
    expect(canonicalDistrict("Bangalore")).toBe("Bengaluru Urban");
    expect(canonicalDistrict("Some New Place")).toBe("Some New Place"); // unknown names are kept, tidied
  });

  it("PIN code → district, state, villages", () => {
    const p = lookupPincode("524305")!;
    expect(p).toMatchObject({ district: "Nellore", state: "Andhra Pradesh" });
    expect(p.villages.length).toBeGreaterThan(0);
    expect(lookupPincode("000000")).toBeNull();
    expect(lookupPincode("12ab")).toBeNull();
  });

  it("nearest post office works offline", () => {
    const n = nearestOffice(14.5, 79.9)!; // near Buchireddypalem, Nellore
    expect(lookupPincode(n.pincode)!.district).toBe("Nellore");
    expect(n.km).toBeLessThan(15);
  });

  it("routes: states list, PIN lookup, reverse geocode (coordinates never stored)", async () => {
    const st = await http("GET", "/geo/states", buyer);
    expect(st.j.states.length).toBe(36);
    expect(st.j.states.find((s: any) => s.name === "Andhra Pradesh").districts).toContain("Nellore");
    expect((await http("GET", "/geo/pincode/524305", buyer)).j).toMatchObject({ district: "Nellore", state: "Andhra Pradesh" });
    expect((await http("GET", "/geo/pincode/999999", buyer)).status).toBe(404);
    const rev = await http("POST", "/geo/reverse", buyer, { lat: 17.385, lon: 78.4867 }); // Hyderabad
    expect(rev.j.area).toMatchObject({ state: "Telangana", source: "offline" });
    expect(rev.j.area.pincode).toMatch(/^\d{6}$/);
    expect((await http("POST", "/geo/reverse", buyer, { lat: 51.5, lon: -0.12 })).status).toBe(404); // outside India
    expect((await http("POST", "/geo/reverse", buyer, { lat: "x" })).status).toBe(400);
    const r = await fetch(`${server.baseUrl}/geo/states`);
    expect(r.status).toBe(401);
  });

  it("Vyapora saves one spelling and matches any spelling", async () => {
    await http("PUT", "/vyapora/shop/me", seller, { name: "Spelling Farm", sellerType: "farmer", state: "andhrapradesh", district: "SPSR NELLORE" });
    const me = await http("GET", "/vyapora/shop/me", seller);
    expect(me.j.shop).toMatchObject({ state: "Andhra Pradesh", district: "Nellore" });
    const l = await http("POST", "/vyapora/listings", seller, { category: "fruits_vegetables", title: "Spelling test brinjal", unit: "kg", retailPricePaise: 2000 });
    expect(l.j.listing).toMatchObject({ state: "Andhra Pradesh", district: "Nellore" });
    for (const d of ["nellore", "S.P.S.R. Nellore", "NELLORE"]) {
      const s = await http("GET", `/vyapora/listings?district=${encodeURIComponent(d)}&q=spelling`, buyer);
      expect(s.j.items.map((i: any) => i.title)).toContain("Spelling test brinjal");
    }
  });
});
