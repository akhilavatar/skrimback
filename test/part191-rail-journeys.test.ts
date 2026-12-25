// -----------------------------------------------------------------------------
// PART 191 — Skrim Rail round 6: "I'm on this train".
//
// Consent version required; stations must be on the route in order; one open
// journey per account (a new one replaces the old); places stored only for
// your own open journey (another account gets 404 — two real accounts);
// places too old or from the future dropped; ending stops uploads; the
// clean-up deletes old places and ends quiet journeys.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { config } from "../src/config.js";
import { railRetention } from "../src/services/rail/journeyService.js";
import { clearRailFixture, fixturePlace, RAIL_FIXTURE, seedRailFixture } from "./helpers/railFixture.js";

describe("Part 191 — Skrim Rail journeys", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const rider = `part191-a-${stamp}`;
  const other = `part191-b-${stamp}`;
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const place = (km: number, at = Date.now()) => ({ lat: fixturePlace(km)[1], lon: fixturePlace(km)[0], accuracy: 12, speed: 20, at });
  beforeAll(async () => {
    server = await getTestServer();
    await seedRailFixture();
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM rail_journeys WHERE user_id LIKE 'part191-%'`).catch(() => undefined);
    await clearRailFixture();
  });

  it("needs the current consent version and stations in order", async () => {
    const old = await http(rider, "POST", "/rail/journeys", { trainNumber: RAIL_FIXTURE.train, consentVersion: config.rail.consentVersion + 1 });
    expect(old.status).toBe(409);
    expect(old.j.consentVersion).toBe(config.rail.consentVersion);
    const backwards = await http(rider, "POST", "/rail/journeys", { trainNumber: RAIL_FIXTURE.train, fromCode: "XTC", toCode: "XTA", consentVersion: config.rail.consentVersion });
    expect(backwards.status).toBe(400);
    expect((await http(rider, "POST", "/rail/journeys", { trainNumber: "ZZ999", consentVersion: config.rail.consentVersion })).status).toBe(404);
  });

  it("starts, stores your own places, and keeps others out", async () => {
    const s = await http(rider, "POST", "/rail/journeys", { trainNumber: RAIL_FIXTURE.train, fromCode: "XTA", toCode: "XTD", consentVersion: config.rail.consentVersion });
    expect(s.status).toBe(201);
    const id = s.j.journey.id;
    expect((await http(rider, "GET", "/rail/journeys/active")).j.journey.id).toBe(id);

    const up = await http(rider, "POST", `/rail/journeys/${id}/points`, { points: [place(30), place(31), place(32, Date.now() - 10 * 3600_000), place(33, Date.now() + 3600_000)] });
    expect(up.status).toBe(200);
    expect(up.j).toMatchObject({ stored: 2, dropped: 2 });
    const rows = await pool.query(`SELECT count(*)::int AS n FROM rail_points WHERE journey_id = $1`, [id]);
    expect(rows.rows[0].n).toBe(2);

    // another account can't add to it or end it
    expect((await http(other, "POST", `/rail/journeys/${id}/points`, { points: [place(40)] })).status).toBe(404);
    expect((await http(other, "POST", `/rail/journeys/${id}/end`, {})).status).toBe(404);
    expect((await http(other, "GET", "/rail/journeys/active")).j.journey).toBeNull();

    // too many places at once, and places outside India, are refused
    expect((await http(rider, "POST", `/rail/journeys/${id}/points`, { points: Array.from({ length: config.rail.maxPointsPerUpload + 1 }, () => place(30)) })).status).toBe(400);
    expect((await http(rider, "POST", `/rail/journeys/${id}/points`, { points: [{ lat: 51.5, lon: -0.1, at: Date.now() }] })).status).toBe(400);

    const end = await http(rider, "POST", `/rail/journeys/${id}/end`, {});
    expect(end.j.journey.endReason).toBe("user");
    expect((await http(rider, "POST", `/rail/journeys/${id}/points`, { points: [place(50)] })).status).toBe(404);
  });

  it("a new journey replaces the open one", async () => {
    const a = await http(rider, "POST", "/rail/journeys", { trainNumber: RAIL_FIXTURE.train, consentVersion: config.rail.consentVersion });
    const b = await http(rider, "POST", "/rail/journeys", { trainNumber: RAIL_FIXTURE.train, consentVersion: config.rail.consentVersion });
    const first = await pool.query(`SELECT end_reason FROM rail_journeys WHERE id = $1`, [a.j.journey.id]);
    expect(first.rows[0].end_reason).toBe("replaced");
    expect((await http(rider, "GET", "/rail/journeys/active")).j.journey.id).toBe(b.j.journey.id);
  });

  it("the clean-up deletes old places and ends quiet journeys", async () => {
    const j = (await http(rider, "GET", "/rail/journeys/active")).j.journey;
    await http(rider, "POST", `/rail/journeys/${j.id}/points`, { points: [place(60)] });
    await pool.query(`UPDATE rail_points SET received_at = now() - make_interval(hours => $2 + 1) WHERE journey_id = $1`, [j.id, config.rail.pointRetentionHours]);
    await pool.query(`UPDATE rail_journeys SET last_point_at = now() - make_interval(mins => $2 + 5) WHERE id = $1`, [j.id, config.rail.journeyIdleMin]);
    const r = await railRetention();
    expect(r.pointsDeleted).toBeGreaterThanOrEqual(1);
    expect(r.journeysEnded).toBeGreaterThanOrEqual(1);
    expect((await http(rider, "GET", "/rail/journeys/active")).j.journey).toBeNull();
  });
});
