// -----------------------------------------------------------------------------
// PART 226 — Couples round 4: Truth or Dare with your partner and Memory Match
// can be played online. Both are Skrim's own Couples games ("skrim:truthdare",
// "skrim:memory"), with the same rules as the others: a 1:1 chat, both 18+,
// and moves passed both ways in order once the partner joins.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { SKRIM_COUPLES_GAMES } from "../src/services/couplesGames/couplesSessionsService.js";

describe("Part 226 — couples: Truth or Dare and Memory Match online", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const ann = `p226-ann-${stamp}`, bob = `p226-bob-${stamp}`, kid = `p226-kid-${stamp}`;
  const dm = `dm-${[ann, bob].sort().join(":")}`, kidDm = `dm-${[ann, kid].sort().join(":")}`;
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    await pool.query(
      `INSERT INTO users (user_id, date_of_birth) VALUES ($1, current_date - interval '25 years'), ($2, current_date - interval '27 years'), ($3, current_date - interval '16 years')
       ON CONFLICT (user_id) DO UPDATE SET date_of_birth = EXCLUDED.date_of_birth`, [ann, bob, kid]);
    for (const [id, a, b] of [[dm, ann, bob], [kidDm, ann, kid]]) {
      await pool.query(`INSERT INTO conversations (conversation_id, is_group) VALUES ($1, false) ON CONFLICT DO NOTHING`, [id]);
      await pool.query(`INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1,$2),($1,$3) ON CONFLICT DO NOTHING`, [id, a, b]);
    }
  });
  afterAll(async () => {
    await pool.query("DELETE FROM couples_sessions WHERE host_user_id LIKE 'p226-%'");
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'p226-%'");
    await pool.query("DELETE FROM conversation_members WHERE conversation_id IN ($1, $2)", [dm, kidDm]);
    await pool.query("DELETE FROM conversations WHERE conversation_id IN ($1, $2)", [dm, kidDm]);
    await pool.query("DELETE FROM users WHERE user_id LIKE 'p226-%'");
  });

  it("knows the two new games by name", () => {
    expect(SKRIM_COUPLES_GAMES.truthdare).toBe("Truth or Dare: Couples");
    expect(SKRIM_COUPLES_GAMES.memory).toBe("Memory Match");
  });

  for (const game of ["truthdare", "memory"]) {
    it(`${game}: invite, join and pass moves; not with an under-18 partner`, async () => {
      expect((await http("POST", "/couples-sessions", ann, { gameRef: `skrim:${game}`, conversationId: kidDm })).status).toBe(400);
      const made = await http("POST", "/couples-sessions", ann, { gameRef: `skrim:${game}`, conversationId: dm });
      expect(made.status).toBe(201);
      expect(made.j.session.title).toBe(SKRIM_COUPLES_GAMES[game]);
      const id = made.j.session.sessionId;
      expect((await http("POST", `/couples-sessions/${id}/accept`, bob)).status).toBe(200);
      expect((await http("POST", `/couples-sessions/${id}/moves`, ann, { move: { t: "start", r: 1 } })).j.seq).toBe(1);
      expect((await http("POST", `/couples-sessions/${id}/moves`, bob, { move: { t: "flip", i: 3, r: 1 } })).j.seq).toBe(2);
      expect((await http("GET", `/couples-sessions/${id}/moves?after=0`, bob)).j.moves).toHaveLength(2);
      expect((await http("POST", `/couples-sessions/${id}/leave`, ann)).status).toBeLessThan(300);
    });
  }
});
