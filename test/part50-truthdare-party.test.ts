// -----------------------------------------------------------------------------
// PART 50 — Truth or Dare party rooms: 2–8 friends online with a code. The
// server runs the clock (spin → choose → do → vote → result), only the
// picked friend may choose / finish / chicken out, everyone else votes, votes
// stay hidden until the result, the Couples pack is 18+ (date of birth on
// file), wins carry over rematches, leaving is handled.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { levelConfig } from "../src/services/truthdareParty/engine.js";
import { getBank } from "../src/services/truthdareParty/bank.js";

describe("Part 50 — Truth or Dare party rooms", () => {
  let server: TestServerHandle;
  const tag = Date.now().toString(36);
  const users = ["a", "b", "c", "d"].map((x) => `part50-${tag}-${x}`);
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const passTime = async (roomId: string, sec: number) => {
    const r = await pool.query("SELECT state FROM truthdare_party_rooms WHERE id=$1", [roomId]);
    const st = r.rows[0].state; st.at -= sec * 1000;
    await pool.query("UPDATE truthdare_party_rooms SET state=$2 WHERE id=$1", [roomId, JSON.stringify(st)]);
  };
  const P = "/party/truthdare";
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query("DELETE FROM truthdare_party_rooms WHERE host_id LIKE 'part50-%'").catch(() => {});
    await pool.query("DELETE FROM users WHERE user_id LIKE 'part50-%'").catch(() => {});
  });

  it("spin → choose → do → vote → result, hidden votes, turn checks, timers, rematch", async () => {
    const [A, B, C] = users;
    const room = (await http(A, "POST", P, { name: "Rajani" })).j.room;
    await http(B, "POST", `${P}/join`, { code: room.code, name: "Ravi" });
    await http(C, "POST", `${P}/join`, { code: room.code, name: "Priya" });
    expect((await http(B, "POST", `${P}/${room.roomId}/start`)).status).toBe(403);
    expect((await http(A, "POST", `${P}/${room.roomId}/start`, { rounds: 7 })).status).toBe(400);
    let v = (await http(A, "POST", `${P}/${room.roomId}/start`, { theme: "friends", rounds: 10 })).j.room;
    expect(v.status).toBe("playing"); expect(v.game.phase).toBe("spin"); expect(v.game.theme).toBe("friends"); expect(v.game.rounds).toBe(10);
    expect(v.game.seed).toBeUndefined(); expect(v.game.used).toBeUndefined(); expect(v.game.players[0].skill).toBeUndefined();
    await passTime(room.roomId, 3);
    v = (await http(A, "GET", `${P}/${room.roomId}`)).j.room;
    expect(v.game.phase).toBe("choose");
    const who = v.game.who, ids = [A, B, C], picked = ids[who], others = ids.filter((_, i) => i !== who);
    expect((await http(others[0], "POST", `${P}/${room.roomId}/move`, { action: "choose", kind: "D", turn: 1 })).status).toBe(409); // not your turn
    expect((await http(picked, "POST", `${P}/${room.roomId}/move`, { action: "choose", kind: "D", turn: 5 })).status).toBe(409); // wrong turn
    v = (await http(picked, "POST", `${P}/${room.roomId}/move`, { action: "choose", kind: "D", turn: 1 })).j.room;
    expect(v.game.phase).toBe("do"); expect(v.game.kind).toBe("D");
    expect(v.game.prompt.text.length).toBeGreaterThan(10);
    const fromBank = getBank().find((p) => p.id === v.game.prompt.id)!;
    expect(fromBank.mode).toBe("friends"); expect(fromBank.kind).toBe("D"); expect(fromBank.spice).toBe(1); // early spins: mild
    expect((await http(others[0], "POST", `${P}/${room.roomId}/move`, { action: "vote", yes: true, turn: 1 })).status).toBe(409); // not voting yet
    v = (await http(picked, "POST", `${P}/${room.roomId}/move`, { action: "done", turn: 1 })).j.room;
    expect(v.game.phase).toBe("vote");
    expect((await http(picked, "POST", `${P}/${room.roomId}/move`, { action: "vote", yes: true, turn: 1 })).status).toBe(409); // no self-vote
    v = (await http(others[0], "POST", `${P}/${room.roomId}/move`, { action: "vote", yes: true, turn: 1 })).j.room;
    expect(v.game.votes[ids.indexOf(others[0])]).toBe(1); // own vote visible
    v = (await http(others[1], "GET", `${P}/${room.roomId}`)).j.room;
    expect(v.game.votes[ids.indexOf(others[0])]).toBe(2); // others' only "has voted"
    expect((await http(others[0], "POST", `${P}/${room.roomId}/move`, { action: "vote", yes: false, turn: 1 })).status).toBe(409); // once
    v = (await http(others[1], "POST", `${P}/${room.roomId}/move`, { action: "vote", yes: false, turn: 1 })).j.room;
    expect(v.game.phase).toBe("result");
    expect(v.game.players[who].score).toBe(150); // 1 yes vs 1 no → counts
    const res = v.events.filter((e: any) => e.k === "result").pop();
    expect(res).toMatchObject({ who, kind: "D", ok: true, yes: 1, no: 1, gained: 150 });
    // spin 2: the bottle never picks the same friend twice in a row; they chicken out
    await passTime(room.roomId, 3);
    v = (await http(A, "GET", `${P}/${room.roomId}`)).j.room;
    expect(v.game.turn).toBe(2); expect(v.game.phase).toBe("spin");
    await passTime(room.roomId, 3);
    v = (await http(A, "GET", `${P}/${room.roomId}`)).j.room;
    expect(v.game.phase).toBe("choose"); expect(v.game.who).not.toBe(who);
    const w2 = v.game.who;
    v = (await http(ids[w2], "POST", `${P}/${room.roomId}/move`, { action: "chicken", turn: 2 })).j.room;
    expect(v.game.phase).toBe("result"); expect(v.game.players[w2].skipsLeft).toBe(2);
    // spin 3: nobody does anything — too slow to choose = a truth; then time runs out to the vote
    await passTime(room.roomId, 6);
    await passTime(room.roomId, 16);
    v = (await http(A, "GET", `${P}/${room.roomId}`)).j.room;
    expect(v.game.phase).toBe("do"); expect(v.game.kind).toBe("T");
    await passTime(room.roomId, 61);
    v = (await http(A, "GET", `${P}/${room.roomId}`)).j.room;
    expect(v.game.phase).toBe("vote");
    for (let k = 0; k < 3; k++) { await passTime(room.roomId, 600); v = (await http(A, "GET", `${P}/${room.roomId}`)).j.room; } // the clock moves at most 10 min per request
    expect(v.status).toBe("ended"); expect(v.game.phase).toBe("over");
    expect(v.game.wins.reduce((a: number, b: number) => a + b, 0)).toBeGreaterThanOrEqual(1);
    const wins = v.game.wins;
    v = (await http(A, "POST", `${P}/${room.roomId}/start`, { theme: "family", rounds: 15 })).j.room;
    expect(v.game.games).toBe(2); expect(v.game.wins).toEqual(wins); expect(v.game.theme).toBe("family");
    expect((await http(A, "POST", `${P}/${room.roomId}/move`, { action: "dance" })).status).toBe(400);
    expect((await fetch(`${server.baseUrl}${P}/${room.roomId}`)).status).toBe(401);
  });

  it("Couples pack is 18+ only: everyone needs a date of birth showing 18 or over", async () => {
    const [, , C, D] = users;
    const room = (await http(C, "POST", P, { name: "C" })).j.room;
    await http(D, "POST", `${P}/join`, { code: room.code, name: "D" });
    expect((await http(C, "GET", `${P}/age`)).j).toMatchObject({ success: true, adult: false }); // no date of birth → Couples not offered
    let r = await http(C, "POST", `${P}/${room.roomId}/start`, { theme: "couples" });
    expect(r.status).toBe(409); expect(r.j.error).toMatch(/18\+/); // no date of birth on file
    await pool.query(`INSERT INTO users (user_id, date_of_birth) VALUES ($1, current_date - interval '25 years'), ($2, current_date - interval '17 years') ON CONFLICT (user_id) DO UPDATE SET date_of_birth=EXCLUDED.date_of_birth`, [C, D]);
    expect((await http(C, "POST", `${P}/${room.roomId}/start`, { theme: "couples" })).status).toBe(409); // D is 17
    expect((await http(C, "GET", `${P}/age`)).j.adult).toBe(true);
    expect((await http(D, "GET", `${P}/age`)).j.adult).toBe(false); // 17
    await pool.query(`UPDATE users SET date_of_birth = current_date - interval '19 years' WHERE user_id=$1`, [D]);
    r = await http(C, "POST", `${P}/${room.roomId}/start`, { theme: "couples" });
    expect(r.status).toBe(200); expect(r.j.room.game.theme).toBe("couples");
  });

  it("leaving mid-game: the picked friend leaving moves on; alone = game over", async () => {
    const [A, B, C] = users;
    const room = (await http(A, "POST", P, { name: "A" })).j.room;
    await http(B, "POST", `${P}/join`, { code: room.code, name: "B" });
    await http(C, "POST", `${P}/join`, { code: room.code, name: "C" });
    await http(A, "POST", `${P}/${room.roomId}/start`, {});
    await passTime(room.roomId, 3);
    let v = (await http(A, "GET", `${P}/${room.roomId}`)).j.room;
    const ids = [A, B, C], who = v.game.who;
    await http(ids[who], "POST", `${P}/${room.roomId}/leave`);
    const stay = ids.filter((_, i) => i !== who);
    v = (await http(stay[0], "GET", `${P}/${room.roomId}`)).j.room;
    expect(v.game.players[who].left).toBe(true); expect(["result", "spin"]).toContain(v.game.phase);
    await http(stay[1], "POST", `${P}/${room.roomId}/leave`);
    v = (await http(stay[0], "GET", `${P}/${room.roomId}`)).j.room;
    expect(v.status).toBe("ended"); expect(v.game.phase).toBe("over");
  });

  it("the server engine + bank copy match the phone (fingerprint)", () => {
    const bank = getBank();
    expect(bank.length).toBeGreaterThanOrEqual(3000);
    let h = 0;
    const counts = ["fun", "friends", "family", "couples"].map((m) => [bank.filter((p) => p.mode === m && p.kind === "T").length, bank.filter((p) => p.mode === m && p.kind === "D").length]);
    const t = JSON.stringify([bank.length, bank[0].id, bank[bank.length - 1].id, counts, ...[1, 77, 1234, 5000, 9999].map((L) => { const c = levelConfig(L); return [c.goal, c.n, c.mine, c.bots, c.hearts, c.skips, c.need, c.target, c.types.length, c.botSkill]; })]);
    for (const ch of t) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
    expect(h).toBe(FINGERPRINT); // same number in main-app's src/lib/truthdare/engine.test.ts — change both together
  }, 30_000);
});
const FINGERPRINT = -2070102518;
