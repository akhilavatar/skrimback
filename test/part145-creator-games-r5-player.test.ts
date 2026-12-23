// -----------------------------------------------------------------------------
// PART 145 — Creator round 5: playing creator games. Locally stored game
// files are served locked down (sandbox CSP, no framing by other sites);
// plays are counted once per person per half hour (never the owner's own);
// reported scores keep each player's best and never pay coins.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildZip } from "./helpers/zipBuilder.js";

describe("Part 145 — creator games: player, plays and scores", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [owner, player, other] = ["owner", "player", "other"].map((n) => `p145-${n}-${stamp}`);
  let gameId = "";
  let playUrl = "";
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    gameId = (await http("POST", "/creator-games", owner, { title: "Score Me" })).j.game.gameId;
    const up = await fetch(`${server.baseUrl}/creator-games/${gameId}/versions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${signAccessToken({ subject: owner })}`, "Content-Type": "application/zip" },
      body: buildZip([{ name: "index.html", data: "<!doctype html><p>hi</p>" }, { name: "art/a.png", data: Buffer.from([137, 80, 78, 71]) }]),
    });
    playUrl = ((await up.json()) as any).version.playUrl;
  });
  afterAll(async () => { await pool.query("DELETE FROM creator_games WHERE owner_user_id LIKE 'p145-%'"); });

  it("serves local game files locked down", async () => {
    expect(playUrl.startsWith("/creator-games-files/")).toBe(true);
    const r = await fetch(`${server.baseUrl}${playUrl}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-security-policy")).toContain("sandbox allow-scripts");
    expect(r.headers.get("content-security-policy")).toContain("frame-ancestors");
    // Round 9: games may only use their own files.
    expect(r.headers.get("content-security-policy")).not.toContain("https:");
    expect(r.headers.get("x-frame-options")).toBeNull();
    expect(r.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
    expect(await r.text()).toContain("<p>hi</p>");
    expect((await fetch(`${server.baseUrl}${playUrl.replace("index.html", "art/a.png")}`)).status).toBe(200);
    expect((await fetch(`${server.baseUrl}${playUrl.replace("index.html", "")}`)).status).toBe(404);
    expect((await fetch(`${server.baseUrl}/creator-games-files/..%2f..%2fetc%2fpasswd`)).status).toBeGreaterThanOrEqual(400);
  });

  it("the owner can test a game in review; nobody else can open it", async () => {
    const test = await http("POST", `/creator-games/${gameId}/plays`, owner);
    expect(test.j).toMatchObject({ counted: false, testMode: true });
    expect((await http("POST", `/creator-games/${gameId}/plays`, player)).status).toBe(404);
  });

  it("counts plays once per person per half hour and keeps each best score", async () => {
    await pool.query(`UPDATE creator_games SET status = 'live', live_version_id = (SELECT version_id FROM creator_game_versions WHERE game_id = $1 LIMIT 1) WHERE game_id = $1`, [gameId]);
    const first = await http("POST", `/creator-games/${gameId}/plays`, player);
    expect(first.j).toMatchObject({ counted: true, testMode: false });
    const again = await http("POST", `/creator-games/${gameId}/plays`, player);
    expect(again.j.counted).toBe(false);
    expect((await http("POST", `/creator-games/${gameId}/plays`, owner)).j.counted).toBe(false);
    const plays = await pool.query(`SELECT plays_count FROM creator_games WHERE game_id = $1`, [gameId]);
    expect(plays.rows[0].plays_count).toBe(1);

    expect((await http("POST", `/creator-games/plays/${first.j.playId}/end`, player, { score: 120 })).j).toMatchObject({ bestScore: 120, newBest: true });
    expect((await http("POST", `/creator-games/plays/${first.j.playId}/end`, player, { score: 999 })).status).toBe(404);
    expect((await http("POST", `/creator-games/plays/${again.j.playId}/end`, other, { score: 999 })).status).toBe(404);
    expect((await http("POST", `/creator-games/plays/${again.j.playId}/end`, player, { score: 80 })).j).toMatchObject({ bestScore: 120, newBest: false });
    const bad = await http("POST", `/creator-games/${gameId}/plays`, player);
    expect((await http("POST", `/creator-games/plays/${bad.j.playId}/end`, player, { score: -5 })).status).toBe(400);
    const coins = await pool.query(`SELECT count(*)::int AS n FROM coin_transactions WHERE user_id = $1`, [player]).catch(() => ({ rows: [{ n: 0 }] }));
    expect(coins.rows[0].n).toBe(0);
  });
});
