// -----------------------------------------------------------------------------
// PART 44 — Snakes & Ladders party rooms: 2–4 friends online with a code. The
// server owns the game (dice seed secret), checks turns, nudges idle players,
// handles leaving.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { levelConfig } from "../src/services/snlParty/engine.js";

describe("Part 44 — Snakes & Ladders party rooms", () => {
  let server: TestServerHandle;
  const tag = Date.now().toString(36);
  const users = ["a", "b", "c", "d", "e"].map((x) => `part44-${tag}-${x}`);
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query("DELETE FROM snl_party_rooms WHERE host_id LIKE 'part44-%'").catch(() => {});
  });

  it("create, join by code (max 4), only the host starts, needs 2+", async () => {
    const [A, B, C, D, E] = users;
    const created = await http(A, "POST", "/party/snakesladders", { name: "Rajani" });
    expect(created.status).toBe(200);
    const room = created.j.room;
    expect(room.code).toMatch(/^[A-Z2-9]{6}$/);
    expect(room.players).toEqual([{ userId: A, name: "Rajani", seat: 0, left: false }]);
    // host alone can't start
    expect((await http(A, "POST", `/party/snakesladders/${room.roomId}/start`)).status).toBe(409);
    expect((await http(B, "POST", "/party/snakesladders/join", { code: "ZZZZZZ", name: "Ravi" })).status).toBe(404);
    expect((await http(B, "POST", "/party/snakesladders/join", { code: room.code.toLowerCase(), name: "Ravi" })).j.room.players).toHaveLength(2);
    // joining twice is fine (same seat)
    expect((await http(B, "POST", "/party/snakesladders/join", { code: room.code, name: "Ravi" })).j.room.players).toHaveLength(2);
    await http(C, "POST", "/party/snakesladders/join", { code: room.code, name: "Priya" });
    await http(D, "POST", "/party/snakesladders/join", { code: room.code, name: "<b>Kiran</b>" });
    expect((await http(E, "POST", "/party/snakesladders/join", { code: room.code, name: "Late" })).status).toBe(409); // full
    // outsiders can't peek, non-hosts can't start
    expect((await http(E, "GET", `/party/snakesladders/${room.roomId}`)).status).toBe(403);
    expect((await http(B, "POST", `/party/snakesladders/${room.roomId}/start`)).status).toBe(403);
    const started = (await http(A, "POST", `/party/snakesladders/${room.roomId}/start`)).j.room;
    expect(started.status).toBe("playing");
    expect(started.game.players).toHaveLength(4);
    expect(started.game.seed).toBeUndefined(); // the dice seed is never sent
    expect(started.players.find((p: any) => p.userId === D).name).toBe("bKiran/b");
    expect((await http(E, "POST", "/party/snakesladders/join", { code: room.code })).status).toBe(409); // started
  });

  it("turns are enforced, the server rolls, everyone sees the same events", async () => {
    const [A, B] = users;
    const room = (await http(A, "POST", "/party/snakesladders", { name: "A" })).j.room;
    await http(B, "POST", "/party/snakesladders/join", { code: room.code, name: "B" });
    let v = (await http(A, "POST", `/party/snakesladders/${room.roomId}/start`)).j.room;
    expect(v.me).toBe(0);
    expect((await http(B, "POST", `/party/snakesladders/${room.roomId}/move`, { action: "roll" })).status).toBe(409); // not B's turn
    expect((await http(A, "POST", `/party/snakesladders/${room.roomId}/move`, { action: "choose", index: 0 })).status).toBe(409); // roll first
    v = (await http(A, "POST", `/party/snakesladders/${room.roomId}/move`, { action: "roll" })).j.room;
    const twoDice = v.game.dice.length === 2;
    expect(v.game.phase).toBe("choose");
    v = (await http(A, "POST", `/party/snakesladders/${room.roomId}/move`, { action: "choose", index: twoDice ? 1 : 0 })).j.room;
    expect(v.evTotal).toBeGreaterThan(0);
    expect(v.game.players[0].pos).toBeGreaterThan(0);
    const seenByB = (await http(B, "GET", `/party/snakesladders/${room.roomId}`)).j.room;
    expect(seenByB.evTotal).toBe(v.evTotal); expect(seenByB.me).toBe(1);
    expect(seenByB.events).toEqual(v.events);
    expect((await http(A, "POST", `/party/snakesladders/${room.roomId}/move`, { action: "jump" })).status).toBe(400);
  });

  it("an idle player can be nudged after 40 s; leaving hands the win to the last one left", async () => {
    const [A, B, C] = users;
    const room = (await http(A, "POST", "/party/snakesladders", { name: "A" })).j.room;
    await http(B, "POST", "/party/snakesladders/join", { code: room.code, name: "B" });
    await http(C, "POST", "/party/snakesladders/join", { code: room.code, name: "C" });
    await http(A, "POST", `/party/snakesladders/${room.roomId}/start`);
    expect((await http(B, "POST", `/party/snakesladders/${room.roomId}/move`, { action: "nudge" })).status).toBe(409); // too soon
    await pool.query("UPDATE snl_party_rooms SET updated_at = now() - interval '60 seconds' WHERE id=$1", [room.roomId]);
    expect((await http(B, "GET", `/party/snakesladders/${room.roomId}`)).j.room.canNudge).toBe(true);
    const nudged = (await http(B, "POST", `/party/snakesladders/${room.roomId}/move`, { action: "nudge" })).j.room;
    expect(nudged.game.players[0].pos).toBeGreaterThan(0); // A's turn was played for them
    // A and B leave → C wins
    await http(A, "POST", `/party/snakesladders/${room.roomId}/leave`);
    await http(B, "POST", `/party/snakesladders/${room.roomId}/leave`);
    const end = (await http(C, "GET", `/party/snakesladders/${room.roomId}`)).j.room;
    expect(end.status).toBe("ended"); expect(end.game.winner).toBe(2);
    expect(end.players.filter((p: any) => p.left)).toHaveLength(2);
  });

  it("leaving the lobby passes host on; a host's new room closes their old lobby", async () => {
    const [A, B] = users;
    const r1 = (await http(A, "POST", "/party/snakesladders", { name: "A" })).j.room;
    await http(B, "POST", "/party/snakesladders/join", { code: r1.code, name: "B" });
    await http(A, "POST", `/party/snakesladders/${r1.roomId}/leave`);
    const after = (await http(B, "GET", `/party/snakesladders/${r1.roomId}`)).j.room;
    expect(after.hostId).toBe(B); expect(after.players).toHaveLength(1);
    const r2 = (await http(B, "POST", "/party/snakesladders", { name: "B" })).j.room;
    expect((await http(B, "GET", `/party/snakesladders/${r1.roomId}`)).j.room.status).toBe("ended");
    expect(r2.status).toBe("lobby");
    expect((await fetch(`${server.baseUrl}/party/snakesladders/${r2.roomId}`)).status).toBe(401);
  });

  it("the server's engine copy makes the same boards as the phone's (fingerprint)", () => {
    let h = 0;
    for (const L of [1, 77, 1234, 5000, 9999]) { const t = JSON.stringify(levelConfig(L).board) + levelConfig(L).par; for (const c of t) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0; }
    expect(h).toBe(1130594884); // same number in main-app's src/lib/snl/engine.test.ts — change both together
  });
});
