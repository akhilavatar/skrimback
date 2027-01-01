// -----------------------------------------------------------------------------
// PART 222 — Couples games round 1: the Couples category. A Couples game
// always waits for a reviewer (even when the automatic check is clean),
// shows only in the Couples list (never Discover's general list), and only
// 18+ accounts (by date of birth) can list or open it. twoPlayer says how
// many people a game is for. A live game can't move into Couples.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildZip } from "./helpers/zipBuilder.js";

describe("Part 222 — couples games: category, review and 18+", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const owner = `p222-owner-${stamp}`;
  const adult = `p222-adult-${stamp}`;
  const young = `p222-young-${stamp}`;
  const reviewer = "test-game-reviewer";
  const INDEX = { name: "index.html", data: "<!doctype html><p>Couples test</p>" };
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const upload = async (gameId: string) => {
    const r = await fetch(`${server.baseUrl}/creator-games/${gameId}/versions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${signAccessToken({ subject: owner })}`, "Content-Type": "application/zip" },
      body: buildZip([INDEX]),
    });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    process.env.CREATOR_GAMES_AUTO_CHECK = "on";
    process.env.CREATOR_GAMES_PHOTO_CHECK = "test";
    await pool.query(
      `INSERT INTO users (user_id, date_of_birth) VALUES ($1, current_date - interval '25 years'), ($2, current_date - interval '15 years')
       ON CONFLICT (user_id) DO UPDATE SET date_of_birth = EXCLUDED.date_of_birth`,
      [adult, young],
    );
  });
  afterAll(async () => {
    process.env.CREATOR_GAMES_AUTO_CHECK = "off";
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'p222-%'");
    await pool.query("DELETE FROM creator_games WHERE owner_user_id LIKE 'p222-%'");
    await pool.query("DELETE FROM users WHERE user_id LIKE 'p222-%'");
  });

  let couplesId = "";

  it("makes a Couples game with twoPlayer, and a clean upload still waits for a reviewer", async () => {
    const made = await http("POST", "/creator-games", owner, { title: `Love Quiz ${stamp}`, category: "couples", twoPlayer: "both" });
    expect(made.status).toBe(201);
    expect(made.j.game.category).toBe("couples");
    expect(made.j.game.twoPlayer).toBe("both");
    couplesId = made.j.game.gameId;
    const up = await upload(couplesId);
    expect(up.status).toBe(201);
    expect(up.j.version.status).toBe("in_review");
    expect(up.j.version.checkNote).toMatch(/reviewer/);
    expect((await http("POST", "/creator-games", owner, { title: "Bad", twoPlayer: "three" })).status).toBe(400);
  });

  it("once approved, shows in the Couples list for 18+ accounts only, and never in the general list", async () => {
    const queue = await http("GET", "/creator-games/review/queue", reviewer);
    const item = queue.j.waiting.find((w: any) => w.game.gameId === couplesId);
    expect(item).toBeTruthy();
    expect((await http("POST", `/creator-games/review/versions/${item.version.versionId}/approve`, reviewer, {})).status).toBe(200);

    const forAdult = await http("GET", `/creator-games?category=couples&q=${stamp}`, adult);
    expect(forAdult.j.games.map((g: any) => g.gameId)).toContain(couplesId);
    const general = await http("GET", `/creator-games?q=${stamp}`, adult);
    expect(general.j.games.map((g: any) => g.gameId)).not.toContain(couplesId);

    expect((await http("GET", `/creator-games?category=couples&q=${stamp}`, young)).j.games).toHaveLength(0);
    expect((await http("GET", `/creator-games/${couplesId}`, young)).status).toBe(404);
    expect((await http("POST", `/creator-games/${couplesId}/plays`, young)).status).toBe(404);
    expect((await http("GET", `/creator-games/${couplesId}`, adult)).status).toBe(200);
  });

  it("a live game can't move into Couples", async () => {
    const live = (await pool.query(
      `INSERT INTO creator_games (owner_user_id, title, status, published_at) VALUES ($1, $2, 'live', now()) RETURNING game_id`,
      [owner, `Solo ${stamp}`],
    )).rows[0].game_id as string;
    const moved = await http("PATCH", `/creator-games/${live}`, owner, { category: "couples" });
    expect(moved.status).toBe(400);
    const draft = await http("POST", "/creator-games", owner, { title: `Draft ${stamp}` });
    expect((await http("PATCH", `/creator-games/${draft.j.game.gameId}`, owner, { category: "couples", twoPlayer: "same_phone" })).j.game.twoPlayer).toBe("same_phone");
  });
});
