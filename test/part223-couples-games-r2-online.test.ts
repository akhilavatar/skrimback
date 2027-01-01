// -----------------------------------------------------------------------------
// PART 223 — Couples games round 2: play online with your partner. Invite the
// other person in a 1:1 chat, they accept, then each phone's moves are passed
// to the other in order. Both must be 18+; an outsider sees nothing; leaving
// ends the game and deletes its moves.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 223 — couples games: online sessions", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const ann = `p223-ann-${stamp}`;
  const bob = `p223-bob-${stamp}`;
  const kid = `p223-kid-${stamp}`;
  const eve = `p223-eve-${stamp}`;
  const dm = `dm-${[ann, bob].sort().join(":")}`;
  const kidDm = `dm-${[ann, kid].sort().join(":")}`;
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    await pool.query(
      `INSERT INTO users (user_id, date_of_birth) VALUES ($1, current_date - interval '25 years'), ($2, current_date - interval '26 years'),
         ($3, current_date - interval '15 years'), ($4, current_date - interval '30 years')
       ON CONFLICT (user_id) DO UPDATE SET date_of_birth = EXCLUDED.date_of_birth`,
      [ann, bob, kid, eve],
    );
    for (const [id, a, b] of [[dm, ann, bob], [kidDm, ann, kid]]) {
      await pool.query(`INSERT INTO conversations (conversation_id, is_group) VALUES ($1, false) ON CONFLICT DO NOTHING`, [id]);
      await pool.query(`INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1,$2),($1,$3) ON CONFLICT DO NOTHING`, [id, a, b]);
    }
  });
  afterAll(async () => {
    await pool.query("DELETE FROM couples_sessions WHERE host_user_id LIKE 'p223-%'");
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'p223-%'");
    await pool.query("DELETE FROM conversation_members WHERE conversation_id IN ($1, $2)", [dm, kidDm]);
    await pool.query("DELETE FROM conversations WHERE conversation_id IN ($1, $2)", [dm, kidDm]);
    await pool.query("DELETE FROM users WHERE user_id LIKE 'p223-%'");
  });

  let sessionId = "";

  it("invites the partner in a 1:1 chat; only 18+ partners; unknown games are refused", async () => {
    expect((await http("POST", "/couples-sessions", ann, { gameRef: "skrim:nope", conversationId: dm })).status).toBe(404);
    expect((await http("POST", "/couples-sessions", ann, { gameRef: "skrim:knowme", conversationId: kidDm })).status).toBe(400);
    expect((await http("POST", "/couples-sessions", eve, { gameRef: "skrim:knowme", conversationId: dm })).status).toBe(404);
    const made = await http("POST", "/couples-sessions", ann, { gameRef: "skrim:knowme", conversationId: dm });
    expect(made.status).toBe(201);
    expect(made.j.session.seat).toBe(0);
    expect(made.j.session.status).toBe("invited");
    expect(made.j.session.partner.userId).toBe(bob);
    sessionId = made.j.session.sessionId;
    const mine = await http("GET", "/couples-sessions", bob);
    expect(mine.j.invites.map((s: any) => s.sessionId)).toContain(sessionId);
  });

  it("passes moves both ways in order once accepted; an outsider sees nothing", async () => {
    expect((await http("POST", `/couples-sessions/${sessionId}/moves`, ann, { move: { a: 1 } })).status).toBe(409);
    expect((await http("POST", `/couples-sessions/${sessionId}/accept`, ann)).status).toBe(404);
    const ok = await http("POST", `/couples-sessions/${sessionId}/accept`, bob);
    expect(ok.status).toBe(200);
    expect(ok.j.session.seat).toBe(1);
    expect(ok.j.session.status).toBe("playing");
    expect((await http("POST", `/couples-sessions/${sessionId}/moves`, ann, { move: { pick: "tea", z: 1, a: 2 } })).j.seq).toBe(1);
    expect((await http("POST", `/couples-sessions/${sessionId}/moves`, bob, { move: { guess: "tea" } })).j.seq).toBe(2);
    const forBob = await http("GET", `/couples-sessions/${sessionId}/moves?after=0`, bob);
    expect(forBob.j.moves).toHaveLength(2);
    expect(forBob.j.moves[0]).toEqual({ seq: 1, fromMe: false, move: { pick: "tea", z: 1, a: 2 } });
    expect(forBob.j.moves[1].fromMe).toBe(true);
    expect((await http("GET", `/couples-sessions/${sessionId}/moves?after=1`, ann)).j.moves).toHaveLength(1);
    expect((await http("GET", `/couples-sessions/${sessionId}`, eve)).status).toBe(404);
    expect((await http("GET", `/couples-sessions/${sessionId}/moves`, eve)).status).toBe(404);
    expect((await http("POST", `/couples-sessions/${sessionId}/moves`, ann, { move: "x".repeat(20000) })).status).toBe(400);
  });

  it("leaving ends the game and deletes its moves", async () => {
    expect((await http("POST", `/couples-sessions/${sessionId}/leave`, bob)).status).toBe(200);
    expect((await http("GET", `/couples-sessions/${sessionId}`, ann)).j.session.status).toBe("ended");
    expect((await http("POST", `/couples-sessions/${sessionId}/moves`, ann, { move: 1 })).status).toBe(409);
    expect((await pool.query(`SELECT 1 FROM couples_session_moves WHERE session_id = $1`, [sessionId])).rowCount).toBe(0);
  });
});
