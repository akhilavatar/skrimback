// -----------------------------------------------------------------------------
// PART 120 — Jyotish Mitra round 22: Nama Rashi and the baby names list.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { config } from "../src/config.js";
import { nameNakshatra, padaRashi } from "../src/services/jyotish/names.js";

const base = { date: "2026-12-01", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };

describe("Part 120 — names (pure)", () => {
  it("pada to sign: 9 padas a sign", () => {
    expect(padaRashi(1, 1)).toBe(1);
    expect(padaRashi(3, 1)).toBe(1); // Krittika 1: Mesha
    expect(padaRashi(3, 2)).toBe(2); // Krittika 2: Vrishabha
    expect(padaRashi(27, 4)).toBe(12);
  });

  it("a name's first sound gives its Nakshatra and sign", () => {
    expect(nameNakshatra("Ravi")[0]).toMatchObject({ nakshatra: 14, pada: 3, rashi: 7, approximate: false });
    expect(nameNakshatra("Chetan")[0]).toMatchObject({ nakshatra: 1, pada: 2, rashi: 1 });
    expect(nameNakshatra("Shreya")[0]).toMatchObject({ nakshatra: 13, pada: 2, approximate: true });
    expect(nameNakshatra("Divya").map((m) => m.nakshatra).sort((a, b) => a - b)).toEqual([9, 25]);
    expect(nameNakshatra("Khushi")[0].nakshatra).toBe(22); // Shravana's Khu
    expect(nameNakshatra("123")).toEqual([]);
  });
});

describe("Part 120 — routes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part120-asha-${stamp}`;
  const astro = `part120-astro-${stamp}`;
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  const approvers = [...config.jyotish.approverUserIds];
  beforeAll(async () => {
    server = await getTestServer();
    config.jyotish.approverUserIds.push(astro);
  });
  afterAll(async () => {
    config.jyotish.approverUserIds.splice(0, config.jyotish.approverUserIds.length, ...approvers);
    await pool.query(`DELETE FROM jyotish_baby_names WHERE created_by LIKE 'part120-%'`).catch(() => {});
    await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part120-%'`).catch(() => {});
  });

  it("Nama Rashi for anyone", async () => {
    expect((await call("GET", "/jyotish/names/nakshatra?name=Ravi", asha)).j.matches[0].rashi).toBe(7);
    expect((await call("GET", "/jyotish/names/nakshatra?name=", asha)).status).toBe(400);
  });

  it("only editors see and change the list; users see approved names only", async () => {
    expect((await call("GET", "/jyotish/editor/baby-names", asha)).status).toBe(404);
    expect((await call("POST", "/jyotish/editor/baby-names", asha, { name: "X", syllable: "chu" })).status).toBe(404);
    const add = await call("POST", "/jyotish/editor/baby-names", astro, { name: `Chudamani${stamp}`, syllable: "Chu", gender: "boy", meaning: "crest jewel" });
    expect(add.status).toBe(201);
    expect(add.j.name.approved).toBe(false);
    expect((await call("POST", "/jyotish/editor/baby-names", astro, { name: "Zed", syllable: "zz" })).status).toBe(400);
    expect((await call("POST", "/jyotish/editor/baby-names", astro, { name: `Chudamani${stamp}`, syllable: "Chu", gender: "boy" })).status).toBe(409);
    const before = await call("GET", "/jyotish/baby-names?sounds=Chu&gender=boy", asha);
    expect(before.j.names.find((n: any) => n.id === add.j.name.id)).toBeUndefined();
    await call("POST", `/jyotish/editor/baby-names/${add.j.name.id}/approve`, astro, { approved: true });
    const after = await call("GET", "/jyotish/baby-names?sounds=Chu&gender=boy", asha);
    expect(after.j.names.find((n: any) => n.id === add.j.name.id)).toBeTruthy();
    expect((await call("GET", "/jyotish/baby-names?sounds=Chu&gender=girl", asha)).j.names.find((n: any) => n.id === add.j.name.id)).toBeUndefined();
    expect((await call("DELETE", `/jyotish/editor/baby-names/${add.j.name.id}`, astro)).status).toBe(200);
  });

  it("a newborn's sounds and names", async () => {
    const id = (await call("POST", "/jyotish/profiles", asha, { name: "Baby", relation: "child", consentConfirmed: true, ...base })).j.profile.id;
    const r = await call("GET", `/jyotish/profiles/${id}/baby-names?gender=any`, asha);
    expect(r.status).toBe(200);
    expect(r.j.naming.nakshatraSyllables).toHaveLength(4);
    expect(Array.isArray(r.j.padaNames)).toBe(true);
  });
});
