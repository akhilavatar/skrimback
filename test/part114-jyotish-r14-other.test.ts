// -----------------------------------------------------------------------------
// PART 114 — Jyotish Mitra round 14: numerology, Tarot, Vastu, Pancha Pakshi.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { harmony, nameNumber, numerology, reduce } from "../src/services/jyotish/numerology.js";
import { drawTarot, TAROT_CARDS } from "../src/services/jyotish/tarot.js";
import { vastuCheck } from "../src/services/jyotish/vastu.js";
import { birthBird } from "../src/services/jyotish/panchaPakshi.js";

const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };

describe("Part 114 — other systems (pure)", () => {
  it("numbers reduce and names count by both tables", () => {
    expect(reduce(29)).toBe(2);
    expect(reduce(1990)).toBe(1);
    expect(nameNumber("Ravi", "chaldean")).toEqual({ compound: 10, number: 1 });
    expect(nameNumber("Ravi", "pythagorean")).toEqual({ compound: 23, number: 5 });
    expect(nameNumber("René", "chaldean")!.compound).toBe(nameNumber("Rene", "chaldean")!.compound);
    expect(nameNumber("123", "chaldean")).toBeNull();
  });

  it("birth and destiny numbers; harmony by planets", () => {
    const n = numerology("Ravi", "1990-05-15");
    expect(n.birth).toBe(6);
    expect(n.destiny).toBe(3);
    expect(harmony(1, 2)).toBe("friend");
    expect(harmony(1, 8)).toBe("enemy");
    expect(harmony(4, 8)).toBe("friend");
    for (const s of n.suggestions) expect(harmony(s.number, n.birth)).toBe("friend");
    for (const k of n.keys) expect(catalogEntry(k), k).toBeTruthy();
  });

  it("Tarot has 78 cards and a draw gives distinct cards", () => {
    expect(TAROT_CARDS).toHaveLength(78);
    let seed = 7;
    const rand = (max: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % max; };
    const d = drawTarot("five", rand)!;
    expect(d.cards).toHaveLength(5);
    expect(new Set(d.cards.map((c) => c.id)).size).toBe(5);
    for (const c of d.cards) expect(catalogEntry(c.key), c.key).toBeTruthy();
    expect(drawTarot("seven")).toBeNull();
  });

  it("Vastu guide", () => {
    expect(vastuCheck("kitchen", "SE")).toBe("best");
    expect(vastuCheck("toilet", "NE")).toBe("avoid");
    expect(vastuCheck("living", "W")).toBe("fine");
    expect(vastuCheck("garage", "N")).toBeNull();
  });

  it("Pancha Pakshi birth bird follows Nakshatra group and Paksha", () => {
    const r = buildChart(base);
    if (!r.ok) throw new Error("chart failed");
    const b = birthBird(r.chart);
    const order = ["vulture", "owl", "crow", "cock", "peacock"];
    const n = r.chart.summary.birthNakshatra;
    const g = n <= 5 ? 0 : n <= 11 ? 1 : n <= 16 ? 2 : n <= 21 ? 3 : 4;
    expect(b.bird).toBe(b.paksha === "shukla" ? order[g] : order[4 - g]);
  });
});

describe("Part 114 — routes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part114-asha-${stamp}`;
  const ravi = `part114-ravi-${stamp}`;
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part114-%'`).catch(() => {}); });

  it("numerology, tarot, vastu and pancha pakshi", async () => {
    expect((await call("POST", "/jyotish/numerology", asha, { name: "Ravi", date: "1990-05-15" })).j.numerology.birth).toBe(6);
    expect((await call("POST", "/jyotish/numerology", asha, { name: "", date: "1990-05-15" })).status).toBe(400);
    expect((await call("POST", "/jyotish/tarot", asha, { spread: "three" })).j.draw.cards).toHaveLength(3);
    expect((await call("GET", "/jyotish/vastu", asha)).j.directions).toHaveLength(8);
    const id = (await call("POST", "/jyotish/profiles", asha, { name: "Asha", relation: "self", ...base })).j.profile.id;
    expect((await call("GET", `/jyotish/profiles/${id}/pancha-pakshi`, asha)).j.pakshi.bird).toBeTruthy();
    expect((await call("GET", `/jyotish/profiles/${id}/pancha-pakshi`, ravi)).status).toBe(404);
  });
});
