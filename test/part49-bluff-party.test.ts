// -----------------------------------------------------------------------------
// PART 49 — Bluff Quiz party rooms: 2–8 friends online with a code. The
// server runs the clock (write → vote → reveal), refuses a bluff that is the
// real answer, hides the truth / others' bluffs / who wrote which card until
// the reveal, scores truths (+100) and fooled friends (+50), keeps wins over
// rematches, handles leaving.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { levelConfig } from "../src/services/bluffParty/engine.js";
import { getBank } from "../src/services/bluffParty/bank.js";

describe("Part 49 — Bluff Quiz party rooms", () => {
  let server: TestServerHandle;
  const tag = Date.now().toString(36);
  const users = ["a", "b", "c", "d"].map((x) => `part49-${tag}-${x}`);
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const passTime = async (roomId: string, sec: number) => {
    const r = await pool.query("SELECT state FROM bluff_party_rooms WHERE id=$1", [roomId]);
    const st = r.rows[0].state; st.at -= sec * 1000;
    await pool.query("UPDATE bluff_party_rooms SET state=$2 WHERE id=$1", [roomId, JSON.stringify(st)]);
  };
  const truthOf = async (roomId: string) => {
    const r = await pool.query("SELECT state FROM bluff_party_rooms WHERE id=$1", [roomId]);
    const g = r.rows[0].state.game; return g.qs[g.qi].t as string;
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query("DELETE FROM bluff_party_rooms WHERE host_id LIKE 'part49-%'").catch(() => {}); });

  it("write → vote → reveal with hidden info, truth refused, scoring, timers, rematch", async () => {
    const [A, B, C] = users;
    const room = (await http(A, "POST", "/party/bluff", { name: "Rajani" })).j.room;
    await http(B, "POST", "/party/bluff/join", { code: room.code, name: "Ravi" });
    await http(C, "POST", "/party/bluff/join", { code: room.code, name: "Priya" });
    expect((await http(B, "POST", `/party/bluff/${room.roomId}/start`)).status).toBe(403);
    expect((await http(A, "POST", `/party/bluff/${room.roomId}/start`, { rounds: 5 })).status).toBe(400);
    let v = (await http(A, "POST", `/party/bluff/${room.roomId}/start`, { theme: "strange", rounds: 4 })).j.room;
    expect(v.status).toBe("playing"); expect(v.game.phase).toBe("write"); expect(v.game.rounds).toBe(4);
    expect(v.game.qs).toHaveLength(1); expect(v.game.qs[0].t).toBe(""); expect(v.game.qs[0].f).toEqual([]); expect(v.game.cards).toEqual([]);
    const truth = await truthOf(room.roomId);
    expect((await http(A, "POST", `/party/bluff/${room.roomId}/move`, { action: "bluff", text: "x", q: 0 })).status).toBe(409); // intro
    await passTime(room.roomId, 2);
    expect((await http(A, "POST", `/party/bluff/${room.roomId}/move`, { action: "bluff", text: truth.toLowerCase(), q: 0 })).status).toBe(422);
    v = (await http(A, "POST", `/party/bluff/${room.roomId}/move`, { action: "bluff", text: "Zorbulator Prime", q: 0 })).j.room;
    expect(v.game.players[0].bluff).toBe("Zorbulator Prime");
    expect((await http(A, "POST", `/party/bluff/${room.roomId}/move`, { action: "bluff", text: "Again", q: 0 })).status).toBe(409);
    v = (await http(B, "POST", `/party/bluff/${room.roomId}/move`, { action: "bluff", text: "Quantum Banana", q: 0 })).j.room;
    expect(v.game.players[0].bluff).toBe(""); // B can't read A's bluff
    expect((await http(B, "POST", `/party/bluff/${room.roomId}/move`, { action: "vote", card: 0, q: 0 })).status).toBe(409); // still writing
    v = (await http(C, "POST", `/party/bluff/${room.roomId}/move`, { action: "bluff", text: "Mango Tango", q: 0 })).j.room;
    expect(v.game.phase).toBe("vote"); // all written → vote at once
    expect(v.game.cards.length).toBeGreaterThanOrEqual(4);
    expect(v.game.cards.every((c: any) => c.truth === false)).toBe(true); // truth hidden
    const mine = v.game.cards.findIndex((c: any) => c.by.includes(2));
    expect(v.game.cards.filter((c: any) => c.by.length).length).toBe(1); // only my own card is marked
    expect((await http(C, "POST", `/party/bluff/${room.roomId}/move`, { action: "vote", card: mine, q: 0 })).status).toBe(409); // own card
    const ti = v.game.cards.findIndex((c: any) => c.text === truth);
    const zor = v.game.cards.findIndex((c: any) => c.text === "Zorbulator Prime");
    v = (await http(A, "POST", `/party/bluff/${room.roomId}/move`, { action: "vote", card: ti, q: 0 })).j.room;
    expect(v.game.players[0].vote).toBe(ti); // own vote visible
    v = (await http(B, "POST", `/party/bluff/${room.roomId}/move`, { action: "vote", card: zor, q: 0 })).j.room;
    expect(v.game.players[1].vote).toBe(zor); expect(v.game.players[0].vote).toBe(99); // others' votes hidden until the reveal
    v = (await http(C, "POST", `/party/bluff/${room.roomId}/move`, { action: "vote", card: zor, q: 0 })).j.room;
    expect(v.game.phase).toBe("reveal");
    expect(v.game.qs[0].t).toBe(truth);
    expect(v.game.cards.find((c: any) => c.truth).text).toBe(truth);
    expect(v.game.cards.find((c: any) => c.text === "Zorbulator Prime").by).toEqual([0]);
    expect(v.game.players[0].score).toBe(100 + 2 * 50);
    // round 2: nobody does anything — the timers run out
    await passTime(room.roomId, 6);
    v = (await http(B, "GET", `/party/bluff/${room.roomId}`)).j.room;
    expect(v.game.qi).toBe(1); expect(v.game.phase).toBe("write");
    await passTime(room.roomId, 62);
    v = (await http(B, "GET", `/party/bluff/${room.roomId}`)).j.room;
    expect(v.game.phase).toBe("vote");
    await passTime(room.roomId, 32);
    v = (await http(B, "GET", `/party/bluff/${room.roomId}`)).j.room;
    expect(["reveal", "write"]).toContain(v.game.phase);
    await passTime(room.roomId, 900);
    v = (await http(A, "GET", `/party/bluff/${room.roomId}`)).j.room;
    expect(v.status).toBe("ended"); expect(v.game.phase).toBe("over"); expect(v.game.wins[0]).toBe(1);
    v = (await http(A, "POST", `/party/bluff/${room.roomId}/start`, { theme: "filmy", rounds: 6 })).j.room;
    expect(v.game.games).toBe(2); expect(v.game.wins[0]).toBe(1);
    expect((await http(A, "POST", `/party/bluff/${room.roomId}/move`, { action: "guess" })).status).toBe(400);
    expect((await fetch(`${server.baseUrl}/party/bluff/${room.roomId}`)).status).toBe(401);
  });

  it("leaving mid-game: waiting ends when everyone left has acted; alone = game over", async () => {
    const [A, B, C] = users;
    const room = (await http(A, "POST", "/party/bluff", { name: "A" })).j.room;
    await http(B, "POST", "/party/bluff/join", { code: room.code, name: "B" });
    await http(C, "POST", "/party/bluff/join", { code: room.code, name: "C" });
    await http(A, "POST", `/party/bluff/${room.roomId}/start`, { rounds: 4 });
    await passTime(room.roomId, 2);
    await http(A, "POST", `/party/bluff/${room.roomId}/move`, { action: "bluff", text: "One fake", q: 0 });
    await http(B, "POST", `/party/bluff/${room.roomId}/move`, { action: "bluff", text: "Two fake", q: 0 });
    await http(C, "POST", `/party/bluff/${room.roomId}/leave`);
    let v = (await http(A, "GET", `/party/bluff/${room.roomId}`)).j.room;
    expect(v.game.phase).toBe("vote"); expect(v.game.players[2].left).toBe(true);
    await http(B, "POST", `/party/bluff/${room.roomId}/leave`);
    v = (await http(A, "GET", `/party/bluff/${room.roomId}`)).j.room;
    expect(v.status).toBe("ended"); expect(v.game.phase).toBe("over");
  });

  it("the server engine + bank copy match the phone (fingerprint)", () => {
    const bank = getBank();
    expect(bank.length).toBeGreaterThanOrEqual(10_000);
    let h = 0;
    const t = JSON.stringify([bank.length, bank[0].id, bank[bank.length - 1].id, ...[1, 77, 1234, 5000, 9999].map((L) => { const c = levelConfig(L); return [c.goal, c.theme, c.n, c.bots, c.cards, c.writeTime, c.voteTime, c.need, c.botSkill]; })]);
    for (const ch of t) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
    expect(h).toBe(FINGERPRINT); // same number in main-app's src/lib/bluff/engine.test.ts — change both together
  }, 30_000);
});
const FINGERPRINT = -1695035148;
