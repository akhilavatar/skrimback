// -----------------------------------------------------------------------------
// PART 209 — Vanara Veer round 10: each player's best on each level is kept,
// and a level shows you and the people you follow ("beat your friend"),
// nobody else.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 209 — Vanara Veer level friends", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const me = `part209-me-${stamp}`, friend = `part209-fr-${stamp}`, stranger = `part209-st-${stamp}`;
  const http = async (method: string, path: string, body: unknown, who: string) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const play = async (who: string, score: number, level: number, won: boolean) => {
    const s = await http("POST", "/games/vanara_play/start", {}, who);
    expect(s.status).toBe(201);
    return http("POST", "/games/vanara_play/submit-score", { sessionToken: s.j.session.sessionToken, score, level, won }, who);
  };

  beforeAll(async () => {
    server = await getTestServer();
    await pool.query(`INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [me, friend]);
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM vanara_level_bests WHERE user_id LIKE 'part209-%'`);
    await pool.query(`DELETE FROM follows WHERE follower_id LIKE 'part209-%'`);
    await pool.query(`DELETE FROM game_level_progress WHERE user_id LIKE 'part209-%'`).catch(() => {});
    await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part209-%'`).catch(() => {});
  });

  it("keeps only the best score of a won level", async () => {
    await play(me, 400, 1, true);
    await play(me, 300, 1, true);
    await play(me, 999, 1, false); // a lost run doesn't count
    const r = await pool.query(`SELECT score FROM vanara_level_bests WHERE user_id = $1 AND level = 1`, [me]);
    expect(r.rows[0].score).toBe(400);
  });

  it("shows you and the people you follow, highest first, and nobody else", async () => {
    await play(friend, 650, 1, true);
    await play(stranger, 900, 1, true);
    const r = await http("GET", "/games/vanara/levels/1/friends", undefined, me);
    expect(r.status).toBe(200);
    const rows = r.j.friends as { isMe: boolean; score: number }[];
    expect(rows.length).toBe(2);
    expect(rows[0].score).toBe(650);
    expect(rows[1].isMe).toBe(true);
  });

  it("rejects a level that doesn't exist", async () => {
    const r = await http("GET", "/games/vanara/levels/10001/friends", undefined, me);
    expect(r.status).toBe(400);
  });
});
