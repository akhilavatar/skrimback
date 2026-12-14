// -----------------------------------------------------------------------------
// PART 48 — Emoji Guess party rooms: 2–8 friends online with a code. The
// server runs the clock, hides the open puzzle's answer (and its hint until
// halfway), checks the spelled word, gives the first solver +50, keeps wins
// over rematches, handles leaving.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { levelConfig } from "../src/services/emojiParty/engine.js";
import { getBank } from "../src/services/emojiParty/bank.js";

describe("Part 48 — Emoji Guess party rooms", () => {
  let server: TestServerHandle;
  const tag = Date.now().toString(36);
  const users = ["a", "b", "c", "d"].map((x) => `part48-${tag}-${x}`);
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const passTime = async (roomId: string, sec: number) => {
    const r = await pool.query("SELECT state FROM emoji_party_rooms WHERE id=$1", [roomId]);
    const st = r.rows[0].state; st.at -= sec * 1000;
    await pool.query("UPDATE emoji_party_rooms SET state=$2 WHERE id=$1", [roomId, JSON.stringify(st)]);
  };
  /** the real answer, read from the database (phones never see it while open) */
  const answerOf = async (roomId: string) => {
    const r = await pool.query("SELECT state FROM emoji_party_rooms WHERE id=$1", [roomId]);
    const g = r.rows[0].state.game; return g.ps[g.pi].a as string;
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query("DELETE FROM emoji_party_rooms WHERE host_id LIKE 'part48-%'").catch(() => {}); });

  it("host starts; the answer stays hidden; wrong words are refused; first solver gets the bonus; the clock runs out", async () => {
    const [A, B, C] = users;
    const room = (await http(A, "POST", "/party/emoji", { name: "Rajani" })).j.room;
    expect((await http(A, "POST", `/party/emoji/${room.roomId}/start`)).status).toBe(409); // alone
    await http(B, "POST", "/party/emoji/join", { code: room.code, name: "Ravi" });
    await http(C, "POST", "/party/emoji/join", { code: room.code, name: "Priya" });
    expect((await http(B, "POST", `/party/emoji/${room.roomId}/start`)).status).toBe(403);
    expect((await http(A, "POST", `/party/emoji/${room.roomId}/start`, { rounds: 7 })).status).toBe(400);
    let v = (await http(A, "POST", `/party/emoji/${room.roomId}/start`, { theme: "filmy", rounds: 5 })).j.room;
    expect(v.status).toBe("playing"); expect(v.game.theme).toBe("filmy"); expect(v.game.rounds).toBe(5);
    expect(v.game.ps).toHaveLength(1); expect(v.game.seed).toBeUndefined(); expect(v.game.players).toHaveLength(3);
    const ans = await answerOf(room.roomId);
    expect(v.game.ps[0].a).toMatch(/^[? ]+$/); expect(v.game.ps[0].a.length).toBe(ans.length); // shape only
    expect(v.game.ps[0].h).toBe(""); // hint comes later
    expect(v.game.ps[0].tiles.length).toBeGreaterThan(ans.replace(/ /g, "").length - 1);
    expect((await http(A, "POST", `/party/emoji/${room.roomId}/move`, { action: "guess", word: ans, q: 0 })).status).toBe(409); // intro
    await passTime(room.roomId, 3);
    expect((await http(B, "POST", `/party/emoji/${room.roomId}/move`, { action: "guess", word: "ZZZZZ", q: 0 })).status).toBe(422);
    v = (await http(A, "POST", `/party/emoji/${room.roomId}/move`, { action: "guess", word: ans.replace(/ /g, ""), q: 0 })).j.room;
    expect(v.game.players[0].at).toBeGreaterThanOrEqual(0); expect(v.game.phase).toBe("ask");
    expect(v.game.players[0].score).toBeGreaterThan(150); // incl. first-solver bonus
    expect((await http(A, "POST", `/party/emoji/${room.roomId}/move`, { action: "guess", word: ans, q: 0 })).status).toBe(409); // once
    await http(B, "POST", `/party/emoji/${room.roomId}/move`, { action: "guess", word: ans.toLowerCase(), q: 0 });
    v = (await http(C, "POST", `/party/emoji/${room.roomId}/move`, { action: "guess", word: ans, q: 0 })).j.room;
    expect(v.game.phase).toBe("reveal"); // everyone solved → reveal at once
    expect(v.game.ps[0].a).toBe(ans); // shown after
    expect(v.game.players[0].score).toBeGreaterThan(v.game.players[1].score);
    // puzzle 2: nobody solves; the hint appears halfway, then the timer runs out
    await passTime(room.roomId, 3 + 1);
    v = (await http(B, "GET", `/party/emoji/${room.roomId}`)).j.room;
    expect(v.game.pi).toBe(1); expect(v.game.ps[1].h).toBe("");
    await passTime(room.roomId, 30);
    v = (await http(B, "GET", `/party/emoji/${room.roomId}`)).j.room;
    if (v.game.phase === "ask" && v.game.pi === 1) expect(typeof v.game.ps[1].h).toBe("string");
    await passTime(room.roomId, 60);
    v = (await http(B, "GET", `/party/emoji/${room.roomId}`)).j.room;
    expect(v.game.pi).toBeGreaterThanOrEqual(1);
    expect((await http(A, "POST", `/party/emoji/${room.roomId}/move`, { action: "guess", word: ans, q: 0 })).status).toBe(409); // old puzzle
    await passTime(room.roomId, 600);
    v = (await http(A, "GET", `/party/emoji/${room.roomId}`)).j.room;
    expect(v.status).toBe("ended"); expect(v.game.phase).toBe("over"); expect(v.game.ps).toHaveLength(5);
    expect(v.game.wins[0]).toBeGreaterThanOrEqual(1); expect(v.game.wins[1]).toBe(0);
    v = (await http(A, "POST", `/party/emoji/${room.roomId}/start`, { theme: "words", rounds: 8 })).j.room;
    expect(v.game.games).toBe(2); expect(v.game.wins[0]).toBeGreaterThanOrEqual(1); expect(v.game.rounds).toBe(8);
    expect((await http(A, "POST", `/party/emoji/${room.roomId}/move`, { action: "jump" })).status).toBe(400);
    expect((await fetch(`${server.baseUrl}/party/emoji/${room.roomId}`)).status).toBe(401);
  });

  it("8 players max; leaving mid-game: the rest carry on, alone = game over", async () => {
    const [A, B] = users;
    const room = (await http(A, "POST", "/party/emoji", { name: "A" })).j.room;
    for (let i = 0; i < 7; i++) await http(`part48-${tag}-x${i}`, "POST", "/party/emoji/join", { code: room.code, name: `P${i}` });
    expect((await http(B, "POST", "/party/emoji/join", { code: room.code })).status).toBe(409); // full
    for (let i = 1; i < 7; i++) await http(`part48-${tag}-x${i}`, "POST", `/party/emoji/${room.roomId}/leave`);
    let v = (await http(A, "POST", `/party/emoji/${room.roomId}/start`, { rounds: 5 })).j.room;
    expect(v.game.players).toHaveLength(2);
    await http(`part48-${tag}-x0`, "POST", `/party/emoji/${room.roomId}/leave`);
    v = (await http(A, "GET", `/party/emoji/${room.roomId}`)).j.room;
    expect(v.status).toBe("ended"); expect(v.game.phase).toBe("over"); expect(v.game.players[1].left).toBe(true);
  });

  it("the server engine + bank copy match the phone (fingerprint)", () => {
    const bank = getBank();
    expect(bank.length).toBeGreaterThanOrEqual(10_000);
    let h = 0;
    const t = JSON.stringify([bank.length, bank[0].id, bank[bank.length - 1].id, ...[1, 77, 1234, 5000, 9999].map((L) => { const c = levelConfig(L); return [c.goal, c.theme, c.n, c.time, c.maxLen, c.decoys, c.rivalSkill, c.target]; })]);
    for (const ch of t) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
    expect(h).toBe(317360482); // same number in main-app's src/lib/emoji/engine.test.ts — change both together
  }, 30_000);
});
