// -----------------------------------------------------------------------------
// PART 61 — fix round 10 (CON-B38): a game challenge's result is worked out
// by the server from its own records and shared with both players.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { createMatchConversation } from "../src/services/conversationsService.js";

describe("Part 61 — round 10: shared challenge results", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [ann, bob, eve] = ["ann", "bob", "eve"].map((n) => `part61-${n}-${stamp}`);
  let convo = "";
  const result = async (user: string, id: string, body: unknown = {}) => {
    const r = await fetch(`${server.baseUrl}/game-challenges/${id}/result`, { method: "POST", headers: { Authorization: `Bearer ${signAccessToken({ subject: user })}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const makeChallenge = async (gameType: string, status: string, scoreToBeat: number | null) => {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO game_challenges (conversation_id, challenger_user_id, game_type, score_to_beat, status, expires_at, responded_at)
       VALUES ($1, $2, $3, $4, $5, now() + interval '1 day', CASE WHEN $5 = 'pending' THEN NULL ELSE now() - interval '1 minute' END) RETURNING id`,
      [convo, ann, gameType, scoreToBeat, status],
    );
    return r.rows[0].id;
  };

  beforeAll(async () => {
    server = await getTestServer();
    for (const u of [ann, bob, eve]) {
      await fetch(`${server.baseUrl}/users/me`, { method: "PATCH", headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: JSON.stringify({ username: `${u.split("-")[1]}61_${stamp}` }) });
    }
    convo = await createMatchConversation(ann, bob);
  });
  afterAll(async () => {
    await pool.query("DELETE FROM game_scores WHERE user_id = ANY($1)", [[ann, bob, eve]]);
    await pool.query("DELETE FROM conversations WHERE conversation_id = $1", [convo]);
  });

  it("score game: the opponent's real score beats the challenger's and both see it", async () => {
    const id = await makeChallenge("snake", "accepted", 40);
    expect((await result(bob, id)).status).toBe(409); // no round played yet
    await pool.query(`INSERT INTO game_scores (user_id, game_type, score, session_token) VALUES ($1, 'snake', 55, $2)`, [bob, randomUUID()]);
    const r = await result(bob, id);
    expect(r.status).toBe(200);
    expect(r.j.challenge).toMatchObject({ winnerUserId: bob, opponentScore: 55, challengerScore: 40 });
    expect(r.j.challenge.completedAt).toBeTruthy();
    // Recording again changes nothing.
    const again = await result(ann, id);
    expect(again.j.challenge.completedAt).toBe(r.j.challenge.completedAt);
  });

  it("only the opponent reports a score game, and outsiders get 404", async () => {
    const id = await makeChallenge("emoji_guess", "accepted", 10);
    expect((await result(ann, id)).status).toBe(403);
    expect((await result(eve, id)).status).toBe(404);
  });

  it("forfeit hands the win to the other player; pending challenges can't finish", async () => {
    const id = await makeChallenge("tic_tac_toe", "accepted", null);
    expect((await result(ann, id)).status).toBe(409); // room not finished
    const r = await result(ann, id, { forfeit: true });
    expect(r.j.challenge).toMatchObject({ winnerUserId: bob, forfeitedBy: ann });
    const pending = await makeChallenge("snake", "pending", 5);
    expect((await result(bob, pending)).status).toBe(409);
  });

  it("the list shows the result to both players", async () => {
    const list = await fetch(`${server.baseUrl}/game-challenges/${encodeURIComponent(convo)}`, { headers: { Authorization: `Bearer ${signAccessToken({ subject: bob })}` } }).then((r) => r.json() as any);
    const done = (list.challenges ?? []).filter((c: any) => c.completedAt);
    expect(done.length).toBeGreaterThanOrEqual(2);
  });
});
