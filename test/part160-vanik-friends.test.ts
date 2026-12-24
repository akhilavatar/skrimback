// -----------------------------------------------------------------------------
// PART 160 — Vanik round 7: games with friends. A host makes a room, a friend
// joins by code, empty seats get bots, only the player whose turn it is can
// move, moves the rules don't allow are refused, the season seed never reaches
// the phones, a turn that runs out of time is played by a fair bot (three in a
// row and the bot keeps the seat), and the friends rating moves at the end.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { catchUp, MISSES_TO_BOT, partyScenario, ratingChanges } from "../src/services/vanikPartyService.js";
import { newGame } from "../src/services/vanikParty/engine/sim.js";
import { playBots } from "../src/services/vanikParty/engine/bot.js";

describe("Part 160 — Vanik with friends", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const host = `part160-h-${stamp}`, friend = `part160-f-${stamp}`, stranger = `part160-s-${stamp}`;
  const http = async (method: string, path: string, body: unknown, who: string) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query(`DELETE FROM vanik_party_rooms WHERE host_id LIKE 'part160-%'`);
    await pool.query(`DELETE FROM vanik_ratings WHERE user_id LIKE 'part160-%'`);
  });

  it("a room: create, join by code, start with a bot, take turns", async () => {
    const c = await http("POST", "/party/vanik", { name: "Asha" }, host);
    expect(c.status).toBe(200);
    const room = c.j.room;
    expect(room.code).toMatch(/^[A-Z0-9]{6}$/);
    const j = await http("POST", "/party/vanik/join", { code: room.code, name: "Ravi" }, friend);
    expect(j.j.room.players.length).toBe(2);
    expect((await http("POST", `/party/vanik/${room.roomId}/start`, {}, friend)).status).toBe(403);
    const s = await http("POST", `/party/vanik/${room.roomId}/start`, { seats: 3, mode: "turns", hours: 1 }, host);
    expect(s.status).toBe(200);
    const g = s.j.room.game;
    expect(g.players.length).toBe(3);
    expect(g.players[2].bot).toBeTruthy();
    expect(g.def.seed).toBe(0);
    expect(g.def.cards).toBeUndefined();
    // the friend can't move on the host's turn; a move the rules don't allow is refused
    expect((await http("POST", `/party/vanik/${room.roomId}/act`, { action: { kind: "pass" } }, friend)).status).toBe(409);
    expect((await http("POST", `/party/vanik/${room.roomId}/act`, { action: { kind: "route", link: 999 } }, host)).status).toBe(409);
    await http("POST", `/party/vanik/${room.roomId}/act`, { action: { kind: "pass" } }, host);
    const after = await http("POST", `/party/vanik/${room.roomId}/act`, { action: { kind: "pass" } }, host);
    expect(after.j.room.game.current).toBe(1);
    expect((await http("GET", `/party/vanik/${room.roomId}`, null, stranger)).status).toBe(403);
  });

  it("a map the host hasn't opened can't be chosen", async () => {
    const r = await http("POST", "/party/vanik", { name: "Asha", region: 1, mapNo: 5 }, `part160-new-${stamp}`);
    expect(r.status).toBe(403);
  });

  it("a turn that runs out of time is played by a fair bot; three in a row and the bot keeps the seat", () => {
    const def = partyScenario(1, 1, ["A", "B"], 0, 12345);
    const st = { game: newGame(def), order: ["a", "b"], missed: [0, 0], mode: "turns" as const, turnMs: 1000, turnSince: 0 };
    expect(catchUp(st, 500)).toBe(false);
    let t = 2000;
    while (!st.game.players[0].bot && t < 100_000) { catchUp(st, t); t += 2000; }
    expect(st.missed[0]).toBeGreaterThanOrEqual(MISSES_TO_BOT);
    expect(st.game.players[0].bot).toBeTruthy();
  });

  it("the friends rating: the winner gains what the others lose", () => {
    const ch = ratingChanges([1200, 1200, 1200], [90, 60, 30]);
    expect(ch[0]).toBeGreaterThan(0);
    expect(ch[2]).toBeLessThan(0);
    expect(Math.abs(ch[0] + ch[1] + ch[2])).toBeLessThanOrEqual(1);
  });

  it("every party game can play to the end", () => {
    for (let m = 1; m <= 10; m++) {
      let g = newGame(partyScenario(1, m, ["A"], 3, m * 77));
      g = playBots({ ...g, players: g.players.map((p, i) => (i === 0 ? { ...p, bot: { style: "careful" as const, level: "easy" as const } } : p)) });
      expect(g.over).toBe(true);
    }
  });
});
