// -----------------------------------------------------------------------------
// PART 210 — Vikram aur Betaal round 6: tale votes. A player's first answer to
// a tale's question counts once; everyone gets back only the counts per choice.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { countsOf, TALE_CHOICES } from "../src/services/betaalTalesService.js";

describe("Part 210 — Vikram aur Betaal tale votes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = (n: string) => `part210-${n}-${stamp}`;
  const http = async (method: string, path: string, who: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM betaal_tale_votes WHERE user_id LIKE 'part210-%'`); });

  it("knows how many choices each of the 25 tales has", () => {
    expect(TALE_CHOICES).toHaveLength(25);
    expect(countsOf([{ choice: 1, n: "2" }, { choice: 9, n: 5 }], 3)).toEqual({ counts: [0, 2, 0], total: 2 });
  });

  it("counts a player's first answer only and returns counts, not names", async () => {
    const before = (await http("GET", "/games/betaal/tales/3/votes", u("a"))).j.result;
    const a = await http("POST", "/games/betaal/tales/3/vote", u("a"), { choice: 2 });
    expect(a.status).toBe(200);
    expect(a.j.result.total).toBe(before.total + 1);
    expect(a.j.result.counts[2]).toBe(before.counts[2] + 1);
    const again = await http("POST", "/games/betaal/tales/3/vote", u("a"), { choice: 0 });
    expect(again.j.result.total).toBe(before.total + 1);
    expect(JSON.stringify(again.j)).not.toContain(u("a"));
  });

  it("refuses unknown tales and choices", async () => {
    expect((await http("POST", "/games/betaal/tales/26/vote", u("b"), { choice: 0 })).status).toBe(404);
    expect((await http("POST", "/games/betaal/tales/1/vote", u("b"), { choice: 3 })).status).toBe(400);
  });
});
