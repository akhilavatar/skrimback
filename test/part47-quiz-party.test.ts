// -----------------------------------------------------------------------------
// PART 47 — Quiz Battle party rooms: 2–8 friends online with a code. The
// server runs the clock, hides choices while a question is open, scores
// right + fast answers, keeps wins over rematches, handles leaving.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { levelConfig } from "../src/services/quizParty/engine.js";
import { getBank } from "../src/services/quizParty/bank.js";

describe("Part 47 — Quiz Battle party rooms", () => {
  let server: TestServerHandle;
  const tag = Date.now().toString(36);
  const users = ["a", "b", "c", "d"].map((x) => `part47-${tag}-${x}`);
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  /** move the room's game clock back by `sec` seconds (as if that time passed) */
  const passTime = async (roomId: string, sec: number) => {
    const r = await pool.query("SELECT state FROM quiz_party_rooms WHERE id=$1", [roomId]);
    const st = r.rows[0].state; st.at -= sec * 1000;
    await pool.query("UPDATE quiz_party_rooms SET state=$2 WHERE id=$1", [roomId, JSON.stringify(st)]);
  };
  const right = (g: any) => { const q = g.qs[g.qi]; return q.order.indexOf(0); };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query("DELETE FROM quiz_party_rooms WHERE host_id LIKE 'part47-%'").catch(() => {}); });

  it("host starts with a theme; answers are hidden until the reveal; right + fast answers score; the clock runs out", async () => {
    const [A, B, C] = users;
    const room = (await http(A, "POST", "/party/quiz", { name: "Rajani" })).j.room;
    expect((await http(A, "POST", `/party/quiz/${room.roomId}/start`)).status).toBe(409); // alone
    await http(B, "POST", "/party/quiz/join", { code: room.code, name: "Ravi" });
    await http(C, "POST", "/party/quiz/join", { code: room.code, name: "Priya" });
    expect((await http(B, "POST", `/party/quiz/${room.roomId}/start`)).status).toBe(403);
    expect((await http(A, "POST", `/party/quiz/${room.roomId}/start`, { rounds: 7 })).status).toBe(400);
    let v = (await http(A, "POST", `/party/quiz/${room.roomId}/start`, { theme: "filmy", rounds: 5 })).j.room;
    expect(v.status).toBe("playing"); expect(v.game.theme).toBe("filmy"); expect(v.game.rounds).toBe(5);
    expect(v.game.qs).toHaveLength(1); expect(v.game.seed).toBeUndefined(); expect(v.game.players).toHaveLength(3);
    expect(v.game.players[1].planPick).toBeUndefined();
    // the intro delay: too early to answer
    expect((await http(A, "POST", `/party/quiz/${room.roomId}/move`, { action: "answer", pick: 0, q: 0 })).status).toBe(409);
    await passTime(room.roomId, 3);
    v = (await http(A, "GET", `/party/quiz/${room.roomId}`)).j.room;
    expect(v.game.phase).toBe("ask"); expect(v.game.t).toBeGreaterThan(1);
    const ans = right(v.game);
    v = (await http(A, "POST", `/party/quiz/${room.roomId}/move`, { action: "answer", pick: ans, q: 0 })).j.room;
    expect(v.game.players[0].pick).toBe(ans);
    expect((await http(A, "POST", `/party/quiz/${room.roomId}/move`, { action: "answer", pick: ans, q: 0 })).status).toBe(409); // once only
    const seenByB = (await http(B, "GET", `/party/quiz/${room.roomId}`)).j.room;
    expect(seenByB.game.players[0].locked).toBe(true); expect(seenByB.game.players[0].pick).toBe(-1); // hidden while open
    await http(B, "POST", `/party/quiz/${room.roomId}/move`, { action: "answer", pick: (ans + 1) % 4, q: 0 });
    v = (await http(C, "POST", `/party/quiz/${room.roomId}/move`, { action: "answer", pick: ans, q: 0 })).j.room;
    expect(v.game.phase).toBe("reveal"); // everyone answered → reveal at once
    expect(v.game.players[1].pick).toBe((ans + 1) % 4); // shown after the reveal
    expect(v.game.players[0].score).toBeGreaterThan(100); expect(v.game.players[1].score).toBe(0);
    expect(v.events.some((e: any) => e.k === "reveal")).toBe(true);
    // nobody answers question 2: the timer runs out on the server
    await passTime(room.roomId, 3 + 1 + 16);
    v = (await http(B, "GET", `/party/quiz/${room.roomId}`)).j.room;
    expect(v.game.asked).toBe(2); expect(["reveal", "ask"]).toContain(v.game.phase);
    expect(v.game.players.every((p: any) => p.right <= 1)).toBe(true);
    expect((await http(A, "POST", `/party/quiz/${room.roomId}/move`, { action: "answer", pick: 0, q: 0 })).status).toBe(409); // old question
    // let the rest of the game time out → over, wins counted
    await passTime(room.roomId, 200);
    v = (await http(A, "GET", `/party/quiz/${room.roomId}`)).j.room;
    expect(v.status).toBe("ended"); expect(v.game.phase).toBe("over"); expect(v.game.asked).toBe(5);
    expect(v.game.wins[0]).toBeGreaterThanOrEqual(1); expect(v.game.wins[1]).toBe(0);
    // rematch keeps the wins
    v = (await http(A, "POST", `/party/quiz/${room.roomId}/start`, { theme: "brain", rounds: 10 })).j.room;
    expect(v.game.games).toBe(2); expect(v.game.wins[0]).toBeGreaterThanOrEqual(1); expect(v.game.rounds).toBe(10);
    expect((await http(A, "POST", `/party/quiz/${room.roomId}/move`, { action: "jump" })).status).toBe(400);
    expect((await fetch(`${server.baseUrl}/party/quiz/${room.roomId}`)).status).toBe(401);
  });

  it("8 players max; leaving mid-game: the rest carry on, alone = game over", async () => {
    const [A, B] = users;
    const room = (await http(A, "POST", "/party/quiz", { name: "A" })).j.room;
    for (let i = 0; i < 7; i++) await http(`part47-${tag}-x${i}`, "POST", "/party/quiz/join", { code: room.code, name: `P${i}` });
    expect((await http(B, "POST", "/party/quiz/join", { code: room.code })).status).toBe(409); // full
    for (let i = 1; i < 7; i++) await http(`part47-${tag}-x${i}`, "POST", `/party/quiz/${room.roomId}/leave`);
    let v = (await http(A, "POST", `/party/quiz/${room.roomId}/start`, { rounds: 5 })).j.room;
    expect(v.game.players).toHaveLength(2);
    await passTime(room.roomId, 3);
    await http(A, "POST", `/party/quiz/${room.roomId}/move`, { action: "answer", pick: 1, q: 0 });
    await http(`part47-${tag}-x0`, "POST", `/party/quiz/${room.roomId}/leave`);
    v = (await http(A, "GET", `/party/quiz/${room.roomId}`)).j.room;
    expect(v.status).toBe("ended"); expect(v.game.phase).toBe("over"); expect(v.game.players[1].left).toBe(true);
  });

  it("the server engine + bank copy match the phone (fingerprint)", () => {
    const bank = getBank();
    expect(bank.length).toBeGreaterThanOrEqual(10_000);
    let h = 0;
    const t = JSON.stringify([bank.length, bank[0].id, bank[bank.length - 1].id, ...[1, 77, 1234, 5000, 9999].map((L) => { const c = levelConfig(L); return [c.goal, c.theme, c.n, c.time, c.bots, c.botSkill, c.target, c.streak]; })]);
    for (const ch of t) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
    expect(h).toBe(1246109620); // same number in main-app's src/lib/quiz/engine.test.ts — change both together
  }, 30_000);
});
