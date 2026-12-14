// -----------------------------------------------------------------------------
// PART 46 — Tic Tac Toe party rooms: 2 friends online with a code. The server
// checks turns and squares, keeps the score over rematches, nudges idle
// players, handles leaving.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { levelConfig } from "../src/services/tttParty/engine.js";

describe("Part 46 — Tic Tac Toe party rooms", () => {
  let server: TestServerHandle;
  const tag = Date.now().toString(36);
  const users = ["a", "b", "c"].map((x) => `part46-${tag}-${x}`);
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query("DELETE FROM ttt_party_rooms WHERE host_id LIKE 'part46-%'").catch(() => {}); });

  it("2 players max; host picks the board; turns and squares are checked; rematch keeps the score and swaps who starts", async () => {
    const [A, B, C] = users;
    const room = (await http(A, "POST", "/party/tictactoe", { name: "Rajani" })).j.room;
    expect((await http(A, "POST", `/party/tictactoe/${room.roomId}/start`)).status).toBe(409); // alone
    await http(B, "POST", "/party/tictactoe/join", { code: room.code, name: "Ravi" });
    expect((await http(C, "POST", "/party/tictactoe/join", { code: room.code })).status).toBe(409); // full
    expect((await http(B, "POST", `/party/tictactoe/${room.roomId}/start`)).status).toBe(403);
    expect((await http(A, "POST", `/party/tictactoe/${room.roomId}/start`, { variant: "v9" })).status).toBe(400);
    let v = (await http(A, "POST", `/party/tictactoe/${room.roomId}/start`, { variant: "v3" })).j.room;
    expect(v.game.board).toHaveLength(9); expect(v.game.turn).toBe(1); expect(v.game.seed).toBeUndefined();
    expect((await http(B, "POST", `/party/tictactoe/${room.roomId}/move`, { action: "play", cell: 0 })).status).toBe(409); // not B's turn
    const playAs = async (who: string, cell: number) => (await http(who, "POST", `/party/tictactoe/${room.roomId}/move`, { action: "play", cell })).j.room;
    await playAs(A, 0);
    expect((await http(B, "POST", `/party/tictactoe/${room.roomId}/move`, { action: "play", cell: 0 })).status).toBe(409); // taken
    await playAs(B, 3); await playAs(A, 1); await playAs(B, 4);
    v = await playAs(A, 2);
    expect(v.status).toBe("ended"); expect(v.game.winner).toBe(1); expect(v.game.wins).toEqual([1, 0]); expect(v.game.winLine).toEqual([0, 1, 2]);
    const seenByB = (await http(B, "GET", `/party/tictactoe/${room.roomId}`)).j.room;
    expect(seenByB.events).toEqual(v.events); expect(seenByB.me).toBe(1);
    v = (await http(A, "POST", `/party/tictactoe/${room.roomId}/start`, { variant: "ult" })).j.room;
    expect(v.status).toBe("playing"); expect(v.game.board).toHaveLength(81); expect(v.game.turn).toBe(2); expect(v.game.wins).toEqual([1, 0]); expect(v.game.games).toBe(2);
    expect((await http(A, "POST", `/party/tictactoe/${room.roomId}/move`, { action: "jump" })).status).toBe(400);
  });

  it("an idle player can be nudged after 40 s; leaving hands the win to the other", async () => {
    const [A, B] = users;
    const room = (await http(A, "POST", "/party/tictactoe", { name: "A" })).j.room;
    await http(B, "POST", "/party/tictactoe/join", { code: room.code, name: "B" });
    await http(A, "POST", `/party/tictactoe/${room.roomId}/start`, { variant: "v5" });
    expect((await http(B, "POST", `/party/tictactoe/${room.roomId}/move`, { action: "nudge" })).status).toBe(409);
    await pool.query("UPDATE ttt_party_rooms SET updated_at = now() - interval '60 seconds' WHERE id=$1", [room.roomId]);
    const nudged = (await http(B, "POST", `/party/tictactoe/${room.roomId}/move`, { action: "nudge" })).j.room;
    expect(nudged.game.board.filter(Boolean)).toHaveLength(1); expect(nudged.game.turn).toBe(2);
    await http(A, "POST", `/party/tictactoe/${room.roomId}/leave`);
    const end = (await http(B, "GET", `/party/tictactoe/${room.roomId}`)).j.room;
    expect(end.status).toBe("ended"); expect(end.game.winner).toBe(2); expect(end.game.wins).toEqual([0, 1]);
    expect((await fetch(`${server.baseUrl}/party/tictactoe/${room.roomId}`)).status).toBe(401);
  });

  it("the server engine copy makes the same levels as the phone (fingerprint)", () => {
    let h = 0;
    for (const L of [1, 77, 1234, 5000, 9999]) { const c = levelConfig(L); const t = JSON.stringify([c.variant, c.goal, c.botSkill, c.youStart, c.blocks, c.bombs, c.locks, c.swaps, c.stars, c.maxMoves, c.par, c.star3, c.star2]); for (const ch of t) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0; }
    expect(h).toBe(672647213); // same number in main-app's src/lib/ttt/engine.test.ts — change both together
  }, 30_000);
});
