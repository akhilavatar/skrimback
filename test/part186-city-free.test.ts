// -----------------------------------------------------------------------------
// PART 186 — Bharat 2047 City Builder round 4: your free city. The app keeps
// it as a save (game type city_free, level 1) so it follows the player to a
// new phone. There is no score and no coin for it.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 186 — Bharat 2047 City Builder free city", () => {
  let server: TestServerHandle;
  const me = `part186-${Date.now().toString(36)}`;
  const http = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: me })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query("DELETE FROM game_level_saves WHERE user_id LIKE 'part186-%'").catch(() => {});
    await pool.query("DELETE FROM game_level_progress WHERE user_id LIKE 'part186-%'").catch(() => {});
  });

  it("saves a free city and reads it back", async () => {
    expect((await http("GET", "/games/city_free/levels/save")).j.save).toBeNull();
    const layout = "h".repeat(10) + ".".repeat(90);
    expect((await http("PUT", "/games/city_free/levels/save", { level: 1, state: { s: layout, at: 1 } })).status).toBe(200);
    expect((await http("GET", "/games/city_free/levels/save")).j.save).toMatchObject({ level: 1, state: { s: layout } });
  });

  it("has only the one level", async () => {
    expect((await http("PUT", "/games/city_free/levels/save", { level: 2, state: { s: "", at: 1 } })).status).toBe(400);
  });
});
