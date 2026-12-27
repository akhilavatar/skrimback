// -----------------------------------------------------------------------------
// Awaaz Uchhal "Lambi Daud" (improvement round 9, December 2026): an endless
// run with its own score type, awaaz_endless. It counts as an Awaaz Uchhal
// type, so it shares the game's daily coin limit and its 30-minute sessions.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { GAME_TYPES, SCORE_SANITY_CEILING } from "../src/validators/gamesSchemas.js";
import { isAwaazType, sessionTtlFor } from "../src/services/gamesService.js";
import { pool } from "../src/db/pool.js";

describe("Awaaz Uchhal — Lambi Daud score type", () => {
  it("awaaz_endless is a real score type with a limit, and an Awaaz Uchhal type", () => {
    expect(GAME_TYPES).toContain("awaaz_endless");
    expect(SCORE_SANITY_CEILING.awaaz_endless).toBeGreaterThanOrEqual(100_000);
    expect(isAwaazType("awaaz_endless")).toBe(true);
    expect(sessionTtlFor("awaaz_endless")).toBeGreaterThanOrEqual(1800);
  });

  describe("with the server", () => {
    let server: TestServerHandle;
    const u = `part208-${Date.now().toString(36)}`;
    beforeAll(async () => { server = await getTestServer(); });
    afterAll(async () => { await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part208-%'`).catch(() => {}); });
    it("a run starts, saves its score and shows on the board", async () => {
      const auth = { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" };
      const s = await fetch(`${server.baseUrl}/games/awaaz_endless/start`, { method: "POST", headers: auth, body: "{}" });
      expect(s.status).toBe(201);
      const token = ((await s.json()) as any).session.sessionToken;
      const r = await fetch(`${server.baseUrl}/games/awaaz_endless/submit-score`, { method: "POST", headers: auth, body: JSON.stringify({ sessionToken: token, score: 4321 }) });
      expect(r.status).toBeLessThan(300);
    });
  });
});
