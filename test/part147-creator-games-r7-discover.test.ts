// -----------------------------------------------------------------------------
// PART 147 — Creator round 7: creator games in Discover. Only live games are
// listed (popular or new, by category, by search), never from someone
// blocked either way; likes count once each; each game has its own
// leaderboard of reported scores.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildZip } from "./helpers/zipBuilder.js";

describe("Part 147 — creator games in Discover", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const reviewer = "test-game-reviewer";
  const [owner, fan, blocker] = ["owner", "fan", "blocker"].map((n) => `p147-${n}-${stamp}`);
  const tag = `zq${stamp}`;
  let liveId = "";
  let draftId = "";
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    await pool.query(`INSERT INTO users (user_id, username, display_name) VALUES ($1, $2, 'Game Maker') ON CONFLICT (user_id) DO UPDATE SET username = excluded.username, display_name = excluded.display_name`, [owner, `p147o${stamp}`.slice(0, 30)]);
    liveId = (await http("POST", "/creator-games", owner, { title: `Live ${tag}`, category: "puzzle" })).j.game.gameId;
    draftId = (await http("POST", "/creator-games", owner, { title: `Draft ${tag}`, category: "puzzle" })).j.game.gameId;
    const up = await fetch(`${server.baseUrl}/creator-games/${liveId}/versions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${signAccessToken({ subject: owner })}`, "Content-Type": "application/zip" },
      body: buildZip([{ name: "index.html", data: "<p>live</p>" }]),
    });
    const versionId = ((await up.json()) as any).version.versionId;
    await http("POST", `/creator-games/review/versions/${versionId}/approve`, reviewer, {});
  });
  afterAll(async () => {
    await pool.query("DELETE FROM blocked_users WHERE blocker_id LIKE 'p147-%' OR blocked_id LIKE 'p147-%'");
    await pool.query("DELETE FROM creator_games WHERE owner_user_id LIKE 'p147-%'");
  });

  it("lists only live games, with who made them", async () => {
    const list = await http("GET", `/creator-games?sort=new&q=${tag}`, fan);
    expect(list.j.games.map((g: any) => g.gameId)).toEqual([liveId]);
    expect(list.j.games[0]).toMatchObject({ creator: { displayName: "Game Maker" }, likedByMe: false });
    expect(list.j.games[0].playUrl).toBeTruthy();
    expect((await http("GET", `/creator-games?category=puzzle&q=${tag}`, fan)).j.games).toHaveLength(1);
    expect((await http("GET", `/creator-games?category=racing&q=${tag}`, fan)).j.games).toHaveLength(0);
    expect((await http("GET", `/creator-games?sort=sideways`, fan)).status).toBe(400);
    expect(draftId).toBeTruthy();
  });

  it("hides games from someone you blocked, or who blocked you", async () => {
    await pool.query(`INSERT INTO blocked_users (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [blocker, owner]);
    expect((await http("GET", `/creator-games?q=${tag}`, blocker)).j.games).toHaveLength(0);
    expect((await http("GET", `/creator-games/${liveId}`, blocker)).status).toBe(404);
    expect((await http("GET", `/creator-games/${liveId}`, fan)).j.game.creator.displayName).toBe("Game Maker");
  });

  it("likes count once each and can be taken back", async () => {
    expect((await http("POST", `/creator-games/${liveId}/like`, fan)).j).toMatchObject({ likes: 1, likedByMe: true });
    expect((await http("POST", `/creator-games/${liveId}/like`, fan)).j.likes).toBe(1);
    expect((await http("GET", `/creator-games/${liveId}`, fan)).j.game.likedByMe).toBe(true);
    expect((await http("DELETE", `/creator-games/${liveId}/like`, fan)).j).toMatchObject({ likes: 0, likedByMe: false });
    expect((await http("POST", `/creator-games/${draftId}/like`, fan)).status).toBe(404);
  });

  it("each game has its own leaderboard", async () => {
    const play = await http("POST", `/creator-games/${liveId}/plays`, fan);
    await http("POST", `/creator-games/plays/${play.j.playId}/end`, fan, { score: 77 });
    const board = await http("GET", `/creator-games/${liveId}/leaderboard`, fan);
    expect(board.j.entries[0]).toMatchObject({ rank: 1, score: 77, isMe: true });
    expect(board.j.me).toEqual({ rank: 1, score: 77 });
    expect((await http("GET", `/creator-games/${draftId}/leaderboard`, fan)).status).toBe(404);
  });
});

describe("Part 147b — creator round 8: the owner sees their report count", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [owner, other] = ["owner", "other"].map((n) => `p147b-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query("DELETE FROM creator_games WHERE owner_user_id LIKE 'p147b-%'"); });

  it("shows reports to the owner only", async () => {
    const id = (await http("POST", "/creator-games", owner, { title: "Counted" })).j.game.gameId;
    await pool.query(`UPDATE creator_games SET status = 'live', reports_count = 2 WHERE game_id = $1`, [id]);
    expect((await http("GET", "/creator-games/mine", owner)).j.games[0].reports).toBe(2);
    expect((await http("GET", `/creator-games/${id}`, other)).j.game.reports).toBeUndefined();
  });
});
