// -----------------------------------------------------------------------------
// PART 45 — Ludo party rooms: 2–4 friends online with a code. The server owns
// the game (dice seed secret), checks turns and moves, auto-moves a roll with
// no real choice, nudges idle players, handles leaving.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { levelConfig } from "../src/services/ludoParty/engine.js";

describe("Part 45 — Ludo party rooms", () => {
  let server: TestServerHandle;
  const tag = Date.now().toString(36);
  const users = ["a", "b", "c", "d", "e"].map((x) => `part45-${tag}-${x}`);
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query("DELETE FROM ludo_party_rooms WHERE host_id LIKE 'part45-%'").catch(() => {}); });

  it("create, join by code (max 4), only the host starts with 2 or 4 tokens, needs 2+", async () => {
    const [A, B, C, D, E] = users;
    const room = (await http(A, "POST", "/party/ludo", { name: "Rajani" })).j.room;
    expect(room.code).toMatch(/^[A-Z2-9]{6}$/);
    expect((await http(A, "POST", `/party/ludo/${room.roomId}/start`)).status).toBe(409);
    expect((await http(B, "POST", "/party/ludo/join", { code: room.code.toLowerCase(), name: "Ravi" })).j.room.players).toHaveLength(2);
    await http(C, "POST", "/party/ludo/join", { code: room.code, name: "Priya" });
    await http(D, "POST", "/party/ludo/join", { code: room.code, name: "Kiran" });
    expect((await http(E, "POST", "/party/ludo/join", { code: room.code })).status).toBe(409); // full
    expect((await http(E, "GET", `/party/ludo/${room.roomId}`)).status).toBe(403);
    expect((await http(B, "POST", `/party/ludo/${room.roomId}/start`)).status).toBe(403);
    expect((await http(A, "POST", `/party/ludo/${room.roomId}/start`, { tokens: 3 })).status).toBe(400);
    const started = (await http(A, "POST", `/party/ludo/${room.roomId}/start`, { tokens: 2 })).j.room;
    expect(started.status).toBe("playing");
    expect(started.game.players.map((p: any) => p.color)).toEqual(["red", "green", "yellow", "blue"]);
    expect(started.game.players[0].tokens).toEqual([-1, -1]); expect(started.game.tokens).toBe(2);
    expect(started.game.seed).toBeUndefined();
  });

  it("turns and moves are enforced by the server; everyone sees the same events", async () => {
    const [A, B] = users;
    const room = (await http(A, "POST", "/party/ludo", { name: "A" })).j.room;
    await http(B, "POST", "/party/ludo/join", { code: room.code, name: "B" });
    let v = (await http(A, "POST", `/party/ludo/${room.roomId}/start`)).j.room;
    expect(v.game.players.map((p: any) => p.color)).toEqual(["red", "yellow"]);
    expect((await http(B, "POST", `/party/ludo/${room.roomId}/move`, { action: "roll" })).status).toBe(409);
    expect((await http(A, "POST", `/party/ludo/${room.roomId}/move`, { action: "move", token: 0 })).status).toBe(409); // roll first
    // roll until someone gets a token out (a 6 = all four in the yard → it moves by itself)
    let rolls = 0;
    while (rolls++ < 60 && v.game.players.every((p: any) => p.tokens.every((t: number) => t < 0))) {
      const who = v.game.cur === 0 ? A : B;
      if (v.game.phase === "choose") v = (await http(who, "POST", `/party/ludo/${room.roomId}/move`, { action: "move", token: 0 })).j.room;
      else v = (await http(who, "POST", `/party/ludo/${room.roomId}/move`, { action: "roll" })).j.room;
    }
    expect(v.game.rollNo).toBeGreaterThan(0);
    expect(v.events.some((e: any) => e.k === "enter")).toBe(true);
    const seenByB = (await http(B, "GET", `/party/ludo/${room.roomId}`)).j.room;
    expect(seenByB.evTotal).toBe(v.evTotal); expect(seenByB.me).toBe(1); expect(seenByB.events).toEqual(v.events);
    expect((await http(A, "POST", `/party/ludo/${room.roomId}/move`, { action: "jump" })).status).toBe(400);
    expect((await http(A, "POST", `/party/ludo/${room.roomId}/move`, { action: "move", token: 7 })).status).toBe(400);
  });

  it("an idle player can be nudged after 40 s; leaving hands the win to the last one left", async () => {
    const [A, B, C] = users;
    const room = (await http(A, "POST", "/party/ludo", { name: "A" })).j.room;
    await http(B, "POST", "/party/ludo/join", { code: room.code, name: "B" });
    await http(C, "POST", "/party/ludo/join", { code: room.code, name: "C" });
    await http(A, "POST", `/party/ludo/${room.roomId}/start`);
    expect((await http(B, "POST", `/party/ludo/${room.roomId}/move`, { action: "nudge" })).status).toBe(409);
    await pool.query("UPDATE ludo_party_rooms SET updated_at = now() - interval '60 seconds' WHERE id=$1", [room.roomId]);
    expect((await http(B, "GET", `/party/ludo/${room.roomId}`)).j.room.canNudge).toBe(true);
    const nudged = (await http(B, "POST", `/party/ludo/${room.roomId}/move`, { action: "nudge" })).j.room;
    expect(nudged.game.rollNo).toBeGreaterThan(0); // A's turn was played for them
    await http(A, "POST", `/party/ludo/${room.roomId}/leave`);
    await http(B, "POST", `/party/ludo/${room.roomId}/leave`);
    const end = (await http(C, "GET", `/party/ludo/${room.roomId}`)).j.room;
    expect(end.status).toBe("ended"); expect(end.game.winner).toBe(2);
    expect((await fetch(`${server.baseUrl}/party/ludo/${room.roomId}`)).status).toBe(401);
  });

  it("the server engine copy makes the same levels as the phone (fingerprint)", () => {
    let h = 0;
    for (const L of [1, 77, 1234, 5000, 9999]) { const c = levelConfig(L); const t = JSON.stringify([c.goal, c.tokens, c.bots, c.botSkill, c.boosts, c.target, c.maxTurns, c.par, c.star3, c.star2]); for (const ch of t) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0; }
    expect(h).toBe(28633315); // same number in the other repo — change both together
  });
});
