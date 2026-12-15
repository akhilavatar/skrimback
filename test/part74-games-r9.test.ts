// -----------------------------------------------------------------------------
// PART 74 — Medium round 9 (Games): level scores can't be faked into "best score",
// online matches hide the other player's account id, idle matches end, and
// stale matchmaking entries are never matched.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { OPPONENT_ALIAS } from "../src/services/multiplayerGamesService.js";
import { LEVEL_SCORE_CEILING as LEVEL_CEILING } from "../src/services/gameLevelsService.js";

describe("Part 74 — games round 9", () => {
  let server: TestServerHandle;
  const tag = `part74-${Date.now().toString(36)}`;
  const a = `${tag}-a`;
  const b = `${tag}-b`;
  const c = `${tag}-c`;
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query("DELETE FROM game_level_progress WHERE user_id LIKE 'part74-%'").catch(() => {});
    await pool.query("DELETE FROM multiplayer_matchmaking_queue WHERE user_id LIKE 'part74-%'").catch(() => {});
    await pool.query(`DELETE FROM multiplayer_room_players WHERE user_id LIKE 'part74-%'`).catch(() => {});
  });

  it("a score above the ceiling is not counted as best score", async () => {
    expect(LEVEL_CEILING).toBe(1_000_000);
    const r = await http(a, "POST", "/games/bubbleshooter/levels/1/complete", { stars: 3, score: 5_000_000 });
    expect(r.status).toBe(200);
    expect(r.j.progress).toMatchObject({ highestLevel: 1, stars: "3", bestScore: 0 });
  });

  it("a new level finished seconds after the last one keeps its stars but not its score", async () => {
    await http(b, "POST", "/games/snake/levels/1/complete", { stars: 2, score: 100 });
    const r = await http(b, "POST", "/games/snake/levels/2/complete", { stars: 3, score: 900 });
    expect(r.j.progress).toMatchObject({ highestLevel: 2, stars: "23", bestScore: 100 });
    // after a normal gap, the score counts
    await pool.query("UPDATE game_level_progress SET updated_at = now() - interval '1 minute' WHERE user_id=$1 AND game_type='snake'", [b]);
    const r2 = await http(b, "POST", "/games/snake/levels/3/complete", { stars: 1, score: 900 });
    expect(r2.j.progress).toMatchObject({ highestLevel: 3, bestScore: 900 });
  });

  it("catching up levels finished offline (no score) still works quickly", async () => {
    for (let lvl = 1; lvl <= 3; lvl++) {
      expect((await http(c, "POST", `/games/lagori/levels/${lvl}/complete`, { stars: 2 })).status).toBe(200);
    }
    expect((await http(c, "GET", "/games/lagori/levels")).j.progress.highestLevel).toBe(3);
  });

  it("a match shows the other player only as 'opponent'", async () => {
    expect(OPPONENT_ALIAS).toBe("opponent");
    expect((await http(a, "POST", "/multiplayer/tic_tac_toe/queue")).j.outcome).toBe("queued");
    const m = await http(b, "POST", "/multiplayer/tic_tac_toe/queue");
    expect(m.j.outcome).toBe("matched");
    const room = m.j.room;
    const ids = room.players.map((p: any) => p.userId).sort();
    expect(ids).toEqual([b, "opponent"].sort());
    expect(JSON.stringify(room)).not.toContain(a);
    const viewA = (await http(a, "GET", `/multiplayer/rooms/${room.roomId}`)).j.room;
    expect(viewA.players.map((p: any) => p.userId).sort()).toEqual([a, "opponent"].sort());
    expect(JSON.stringify(viewA)).not.toContain(b);
    const status = (await http(a, "GET", "/multiplayer/queue-status")).j;
    expect(status.activeRooms.find((r: any) => r.roomId === room.roomId)?.opponentUserId).toBe("opponent");

    // a room nobody moves in for 15 minutes ends as abandoned, with no winner
    await pool.query("UPDATE multiplayer_rooms SET created_at = now() - interval '20 minutes', last_move_at = NULL WHERE id = $1", [room.roomId]);
    const after = (await http(a, "GET", `/multiplayer/rooms/${room.roomId}`)).j.room;
    expect(after.status).toBe("abandoned");
    expect(after.winnerUserId).toBeNull();
  });

  it("a stale waiting entry is never matched", async () => {
    expect((await http(c, "POST", "/multiplayer/snakes_ladders/queue")).j.outcome).toBe("queued");
    await pool.query("UPDATE multiplayer_matchmaking_queue SET queued_at = now() - interval '5 minutes' WHERE user_id = $1", [c]);
    expect((await http(a, "POST", "/multiplayer/snakes_ladders/queue")).j.outcome).toBe("queued");
    const left = await pool.query("SELECT user_id FROM multiplayer_matchmaking_queue WHERE user_id = $1", [c]);
    expect(left.rowCount).toBe(0);
    await http(a, "DELETE", "/multiplayer/snakes_ladders/queue");
  });
});
