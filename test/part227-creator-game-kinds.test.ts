// -----------------------------------------------------------------------------
// PART 227 — Creator game kinds: the "Kind of game" list matches Discover's
// Games filters (Indian, Classic, Social, Puzzle, Couples). New games default
// to Classic, older kinds like "arcade" are refused, and Discover's list
// filters creator games by kind. The database keeps the column to the five
// kinds.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildZip } from "./helpers/zipBuilder.js";

describe("Part 227 — creator game kinds", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const owner = `p227-owner-${stamp}`;
  const fan = `p227-fan-${stamp}`;
  const reviewer = "test-game-reviewer";
  const tag = `zk${stamp}`;
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const makeLive = async (title: string, category?: string) => {
    const gameId = (await http("POST", "/creator-games", owner, { title, ...(category ? { category } : {}) })).j.game.gameId as string;
    const up = await fetch(`${server.baseUrl}/creator-games/${gameId}/versions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${signAccessToken({ subject: owner })}`, "Content-Type": "application/zip" },
      body: buildZip([{ name: "index.html", data: "<p>kind</p>" }]),
    });
    const versionId = ((await up.json()) as any).version.versionId;
    await http("POST", `/creator-games/review/versions/${versionId}/approve`, reviewer, {});
    return gameId;
  };

  beforeAll(async () => {
    server = await getTestServer();
  });
  afterAll(async () => {
    await pool.query("DELETE FROM creator_games WHERE owner_user_id LIKE 'p227-%'");
  });

  it("defaults a new game to Classic and refuses old kinds", async () => {
    const made = await http("POST", "/creator-games", owner, { title: `Default ${tag}` });
    expect(made.status).toBe(201);
    expect(made.j.game.category).toBe("classic");
    expect((await http("POST", "/creator-games", owner, { title: `Old ${tag}`, category: "arcade" })).status).toBe(400);
    expect((await http("PATCH", `/creator-games/${made.j.game.gameId}`, owner, { category: "casual" })).status).toBe(400);
    const moved = await http("PATCH", `/creator-games/${made.j.game.gameId}`, owner, { category: "indian" });
    expect(moved.status).toBe(200);
    expect(moved.j.game.category).toBe("indian");
  });

  it("filters Discover's creator games by kind", async () => {
    const indian = await makeLive(`Indian ${tag}`, "indian");
    const social = await makeLive(`Social ${tag}`, "social");
    const puzzle = await makeLive(`Puzzle ${tag}`, "puzzle");
    const ids = async (q: string) => (await http("GET", `/creator-games?q=${tag}${q}`, fan)).j.games.map((g: any) => g.gameId).sort();
    expect(await ids("&category=indian")).toEqual([indian]);
    expect(await ids("&category=social")).toEqual([social]);
    expect(await ids("&category=puzzle")).toEqual([puzzle]);
    expect(await ids("&category=classic")).toEqual([]);
    expect(await ids("")).toEqual([indian, social, puzzle].sort());
    expect((await http("GET", `/creator-games?category=arcade`, fan)).status).toBe(400);
  });

  it("keeps the database to the five kinds", async () => {
    await expect(
      pool.query(`INSERT INTO creator_games (owner_user_id, title, category) VALUES ($1, 'Bad kind', 'arcade')`, [owner]),
    ).rejects.toThrow(/creator_games_category_check/);
  });
});
