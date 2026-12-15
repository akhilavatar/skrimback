// -----------------------------------------------------------------------------
// PART 64 — fix round 14 (IDN-B43): a profile view is counted only when the
// app says the profile screen was opened (?view=1), not for every avatar or
// name lookup that reads the same route.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 64 — round 14: profile views", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const owner = `part64-owner-${stamp}`;
  const viewer = `part64-viewer-${stamp}`;
  const username = `p64o${stamp}`.slice(0, 30);

  beforeAll(async () => {
    server = await getTestServer();
    await pool.query(`INSERT INTO users (user_id, username, display_name) VALUES ($1, $2, 'Owner') ON CONFLICT DO NOTHING`, [owner, username]);
  });
  afterAll(async () => {
    await pool.query("DELETE FROM user_stats WHERE user_id LIKE 'part64-%'").catch(() => {});
    await pool.query("DELETE FROM users WHERE user_id LIKE 'part64-%'");
  });

  const views = async () =>
    Number((await pool.query(`SELECT profile_views FROM user_stats WHERE user_id = $1`, [owner])).rows[0]?.profile_views ?? 0);
  const get = (q: string) =>
    fetch(`${server.baseUrl}/users/${username}${q}`, { headers: { Authorization: `Bearer ${signAccessToken({ subject: viewer })}` } });

  it("a plain lookup doesn't count; opening the profile does", async () => {
    const plain = await get("");
    expect(plain.status).toBe(200);
    expect(await views()).toBe(0);
    expect((await get("?view=1")).status).toBe(200);
    expect(await views()).toBe(1);
  });
});
