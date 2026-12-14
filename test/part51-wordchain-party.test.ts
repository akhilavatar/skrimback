// -----------------------------------------------------------------------------
// PART 51 — Word Chain party rooms: 2–8 friends online with a code. Players
// take turns round the circle; the server checks every word (right letter,
// real word, 3+ letters, not used, in the category), refuses bad ones with a
// reason (422) without ending the turn, runs the fuse (out of time = chain
// broken), keeps scores and wins over rematches, handles leaving.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { getDict } from "../src/services/wordchainPartyService.js";
import { levelConfig } from "../src/services/wordchainParty/engine.js";
import { CATEGORY_WORDS } from "../src/services/wordchainParty/categories.js";

describe("Part 51 — Word Chain party rooms", () => {
  let server: TestServerHandle;
  const tag = Date.now().toString(36);
  const users = ["a", "b", "c"].map((x) => `part51-${tag}-${x}`);
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const passTime = async (roomId: string, sec: number) => {
    const r = await pool.query("SELECT state FROM wordchain_party_rooms WHERE id=$1", [roomId]);
    const st = r.rows[0].state; st.at -= sec * 1000;
    await pool.query("UPDATE wordchain_party_rooms SET state=$2 WHERE id=$1", [roomId, JSON.stringify(st)]);
  };
  const P = "/party/wordchain";
  /** a real word for this turn (not used yet) */
  const goodWord = (g: any) => {
    const used = new Set(g.used);
    if (g.theme !== "any") return (CATEGORY_WORDS as any)[g.theme].find((w: string) => w[0] === g.letter && w.length >= 3 && !used.has(w));
    return getDict().common.get(g.letter)!.find((w) => w.length >= 4 && w.length <= 7 && !used.has(w))!;
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query("DELETE FROM wordchain_party_rooms WHERE host_id LIKE 'part51-%'").catch(() => {}); });

  it("turns round the circle, word checks, 422 keeps the turn, fuse, scores, over, rematch", async () => {
    const [A, B, C] = users, ids = [A, B, C];
    const room = (await http(A, "POST", P, { name: "Rajani" })).j.room;
    await http(B, "POST", `${P}/join`, { code: room.code, name: "Ravi" });
    await http(C, "POST", `${P}/join`, { code: room.code, name: "Priya" });
    expect((await http(B, "POST", `${P}/${room.roomId}/start`)).status).toBe(403);
    expect((await http(A, "POST", `${P}/${room.roomId}/start`, { rounds: 4 })).status).toBe(400);
    let v = (await http(A, "POST", `${P}/${room.roomId}/start`, { theme: "any", rounds: 3 })).j.room;
    expect(v.status).toBe("playing"); expect(v.game.phase).toBe("turn"); expect(v.game.rounds).toBe(3); expect(v.game.fuse).toBe(25);
    expect(v.game.seed).toBeUndefined(); expect(v.game.t).toBeLessThan(0); // countdown
    let g = v.game, who = g.who;
    expect((await http(ids[who], "POST", `${P}/${room.roomId}/move`, { action: "word", word: goodWord(g), turn: 1 })).status).toBe(422); // still counting down
    await passTime(room.roomId, 3.2);
    const other = ids[(who + 1) % 3];
    expect((await http(other, "POST", `${P}/${room.roomId}/move`, { action: "word", word: goodWord(g), turn: 1 })).status).toBe(409); // not your turn
    let r = await http(ids[who], "POST", `${P}/${room.roomId}/move`, { action: "word", word: (g.letter === "z" ? "a" : "z") + "ebra", turn: 1 });
    expect(r.status).toBe(422); expect(r.j.error).toMatch(/start with/);
    r = await http(ids[who], "POST", `${P}/${room.roomId}/move`, { action: "word", word: g.letter + "qqzx", turn: 1 });
    expect(r.status).toBe(422); expect(r.j.error).toMatch(/real word/);
    r = await http(ids[who], "POST", `${P}/${room.roomId}/move`, { action: "word", word: g.letter + "x", turn: 1 });
    expect(r.status).toBe(422); expect(r.j.error).toMatch(/3 letters/);
    const w1 = goodWord(g);
    v = (await http(ids[who], "POST", `${P}/${room.roomId}/move`, { action: "word", word: w1, turn: 1 })).j.room;
    g = v.game;
    expect(g.chain[0]).toMatchObject({ word: w1, by: who }); expect(g.players[who].score).toBeGreaterThan(30);
    expect(g.turn).toBe(2); expect(g.who).toBe((who + 1) % 3); // round the circle
    expect(v.events.some((e: any) => e.k === "word" && e.word === w1)).toBe(true);
    // the same word again is refused
    r = await http(ids[g.who], "POST", `${P}/${room.roomId}/move`, { action: "word", word: w1, turn: 2 });
    expect(r.status).toBe(422);
    // next player runs out of time → chain broken, no points, next player
    const slow = g.who;
    await passTime(room.roomId, 26);
    v = (await http(A, "GET", `${P}/${room.roomId}`)).j.room;
    expect(v.game.turn).toBe(3); expect(v.game.chain.at(-1)).toMatchObject({ broke: true, by: slow }); expect(v.game.players[slow].score).toBe(0);
    expect((await http(ids[slow], "POST", `${P}/${room.roomId}/move`, { action: "word", word: goodWord(v.game), turn: 2 })).status).toBe(409); // too late
    // play the rest quickly with real words
    for (let k = 0; k < 20 && v.game.phase === "turn"; k++) {
      g = v.game;
      const res = await http(ids[g.who], "POST", `${P}/${room.roomId}/move`, { action: "word", word: goodWord(g), turn: g.turn });
      expect(res.status).toBe(200); v = res.j.room;
    }
    expect(v.status).toBe("ended"); expect(v.game.phase).toBe("over");
    expect(v.game.players.every((p: any) => p.turns === 3)).toBe(true);
    expect(v.game.wins.reduce((a: number, b: number) => a + b, 0)).toBeGreaterThanOrEqual(1);
    const wins = v.game.wins;
    v = (await http(A, "POST", `${P}/${room.roomId}/start`, { theme: "animals", rounds: 5 })).j.room;
    expect(v.game.games).toBe(2); expect(v.game.wins).toEqual(wins); expect(v.game.theme).toBe("animals"); expect(v.game.fuse).toBe(30);
    await passTime(room.roomId, 3.2);
    g = v.game;
    r = await http(ids[g.who], "POST", `${P}/${room.roomId}/move`, { action: "word", word: getDict().common.get(g.letter)!.find((w) => w.length >= 4 && !(CATEGORY_WORDS.animals as string[]).includes(w)), turn: g.turn });
    expect(r.status).toBe(422); expect(r.j.error).toMatch(/animals/);
    expect((await http(ids[g.who], "POST", `${P}/${room.roomId}/move`, { action: "word", word: goodWord(g), turn: g.turn })).status).toBe(200);
    expect((await http(A, "POST", `${P}/${room.roomId}/move`, { action: "dance" })).status).toBe(400);
    expect((await fetch(`${server.baseUrl}${P}/${room.roomId}`)).status).toBe(401);
  });

  it("leaving mid-game: the player whose turn it is leaving moves on; alone = game over", async () => {
    const [A, B, C] = users, ids = [A, B, C];
    const room = (await http(A, "POST", P, { name: "A" })).j.room;
    await http(B, "POST", `${P}/join`, { code: room.code, name: "B" });
    await http(C, "POST", `${P}/join`, { code: room.code, name: "C" });
    let v = (await http(A, "POST", `${P}/${room.roomId}/start`, {})).j.room;
    await passTime(room.roomId, 4);
    v = (await http(A, "GET", `${P}/${room.roomId}`)).j.room;
    const who = v.game.who;
    await http(ids[who], "POST", `${P}/${room.roomId}/leave`);
    const stay = ids.filter((_, i) => i !== who);
    v = (await http(stay[0], "GET", `${P}/${room.roomId}`)).j.room;
    expect(v.game.players[who].left).toBe(true); expect(v.game.who).not.toBe(who); expect(v.game.phase).toBe("turn");
    await http(stay[1], "POST", `${P}/${room.roomId}/leave`);
    v = (await http(stay[0], "GET", `${P}/${room.roomId}`)).j.room;
    expect(v.status).toBe("ended"); expect(v.game.phase).toBe("over");
  });

  it("the server rules + dictionary copy match the phone (fingerprint)", () => {
    const d = getDict();
    let h = 0;
    const t = JSON.stringify([d.size, [...d.common.keys()].sort().map((k) => d.common.get(k)!.length), ...[1, 77, 1234, 5000, 9999].map((L) => { const c = levelConfig(L); return [c.goal, c.minLen, c.fuse, c.target, c.turns, c.category, c.botSkill]; })]);
    for (const ch of t) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
    expect(h).toBe(FINGERPRINT); // same number in main-app's src/lib/wordchain/party.test.ts — change both together
  }, 30_000);
});
const FINGERPRINT = -119613069;
