// -----------------------------------------------------------------------------
// PART 195 — Skrim Rail round 10: "share my journey" links.
//
// Make a link (tapping twice gives the same link), open it from another
// account (train-level view only: no account id, no journey, no places),
// only the maker can turn it off, a turned-off or run-out link is a 404,
// and the per-account limit.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { config } from "../src/config.js";
import { clearTrainCache } from "../src/services/rail/liveService.js";
import { purgeShares } from "../src/services/rail/shareService.js";
import { istDate } from "../src/data/rail/time.js";
import { clearRailFixture, RAIL_FIXTURE, seedRailFixture } from "./helpers/railFixture.js";

describe("Part 195 — Skrim Rail share links", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const me = `part195-a-${stamp}`;
  const friend = `part195-b-${stamp}`;
  const today = istDate(Date.now());
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => {
    server = await getTestServer();
    await seedRailFixture();
    clearTrainCache();
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM rail_shares WHERE user_id LIKE 'part195-%'`).catch(() => undefined);
    await clearRailFixture();
  });

  it("makes one link per run and stations, and a friend sees the train only", async () => {
    const a = await http(me, "POST", "/rail/shares", { trainNumber: RAIL_FIXTURE.train, runDate: today, fromCode: "XTB", toCode: "XTD" });
    expect(a.status).toBe(201);
    expect(a.j.share.token).toMatch(/^[A-Za-z0-9_-]{30,}$/);
    expect(a.j.path).toBe(`/rail/share/${a.j.share.token}`);
    const again = await http(me, "POST", "/rail/shares", { trainNumber: RAIL_FIXTURE.train, runDate: today, fromCode: "XTB", toCode: "XTD" });
    expect(again.status).toBe(200);
    expect(again.j.share.token).toBe(a.j.share.token);

    const open = await http(friend, "GET", `/rail/share/${a.j.share.token}`);
    expect(open.status).toBe(200);
    expect(open.j.share).toEqual({ token: a.j.share.token, trainNumber: RAIL_FIXTURE.train, runDate: today, fromCode: "XTB", toCode: "XTD", expiresAt: a.j.share.expiresAt });
    expect(JSON.stringify(open.j)).not.toContain(me);
    expect(open.j.live === null || open.j.live.trainNumber === RAIL_FIXTURE.train).toBe(true);

    const mine = await http(me, "GET", "/rail/shares");
    expect(mine.j.shares).toHaveLength(1);
    expect(mine.j.shares[0].views).toBe(1);
    expect((await http(friend, "GET", "/rail/shares")).j.shares).toHaveLength(0);
  });

  it("checks stations and the run date", async () => {
    expect((await http(me, "POST", "/rail/shares", { trainNumber: RAIL_FIXTURE.train, runDate: today, fromCode: "XTD", toCode: "XTB" })).status).toBe(400);
    expect((await http(me, "POST", "/rail/shares", { trainNumber: RAIL_FIXTURE.train, runDate: today, fromCode: "NOPE" })).status).toBe(400);
    expect((await http(me, "POST", "/rail/shares", { trainNumber: "T0000" })).status).toBe(404);
  });

  it("only the maker can turn a link off; then it's gone for everyone", async () => {
    const a = await http(me, "POST", "/rail/shares", { trainNumber: RAIL_FIXTURE.train, runDate: today });
    const token = a.j.share.token;
    expect((await http(friend, "DELETE", `/rail/shares/${token}`)).status).toBe(404);
    expect((await http(me, "DELETE", `/rail/shares/${token}`)).status).toBe(200);
    expect((await http(friend, "GET", `/rail/share/${token}`)).status).toBe(404);
    expect((await http(friend, "GET", "/rail/share/not-a-real-token-at-all-xx")).status).toBe(404);
  });

  it("a run-out link is a 404 and the clean-up drops it", async () => {
    const a = await http(me, "POST", "/rail/shares", { trainNumber: RAIL_FIXTURE.train, runDate: today, toCode: "XTC" });
    await pool.query(`UPDATE rail_shares SET expires_at = now() - interval '2 days' WHERE token = $1`, [a.j.share.token]);
    expect((await http(friend, "GET", `/rail/share/${a.j.share.token}`)).status).toBe(404);
    await purgeShares();
    const left = await pool.query(`SELECT 1 FROM rail_shares WHERE token = $1`, [a.j.share.token]);
    expect(left.rowCount).toBe(0);
  });

  it("stops at the per-account limit", async () => {
    await pool.query(`DELETE FROM rail_shares WHERE user_id = $1`, [me]);
    const codes = ["XTA", "XTB", "XTC"];
    let made = 0;
    for (let i = 0; i < config.rail.maxShares; i++) {
      // vary the stations so each is a new link
      const r = await http(me, "POST", "/rail/shares", { trainNumber: RAIL_FIXTURE.train, runDate: today, fromCode: codes[i % 3], toCode: i < 3 ? "XTD" : undefined });
      if (r.status === 201) made++;
    }
    const used = (await pool.query(`SELECT count(*)::int AS n FROM rail_shares WHERE user_id = $1`, [me])).rows[0].n;
    expect(used).toBe(made);
    // fill up the rest directly so the next POST is over the limit
    for (let i = used; i < config.rail.maxShares; i++) {
      await pool.query(`INSERT INTO rail_shares (token, user_id, train_number, run_date, expires_at) VALUES ($1,$2,$3,$4, now() + interval '1 day')`, [`fill${i}${stamp}xxxxxxxxxxxxxxxx`, me, RAIL_FIXTURE.train, today]);
    }
    const over = await http(me, "POST", "/rail/shares", { trainNumber: RAIL_FIXTURE.train, runDate: today, fromCode: "XTA", toCode: "XTB" });
    expect(over.status).toBe(409);
  });
});
