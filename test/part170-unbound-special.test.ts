// -----------------------------------------------------------------------------
// PART 170 — India Unbound round 19: the daily case and the weekly city
// challenge. The server makes the same case as the app from the date, replays
// the actions a player recorded with the same rules, times the case with its
// own clock, keeps the best closed case, writes the board score itself and
// pays coins for the first closed case of the day (or week).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { caseDay, caseFor, caseWeek, dailyCaseNo, decodeActs, fastest, replayRun, weeklyCaseNo } from "../src/data/unbound/special.js";
import { accuse, answer, ask, askSuspect, calm, culprit, find, newCase, readClue, setEvidence, setRecorder, show, visit, fightOver, rescueAll, defuseOne, chaseOver, canAsk, canAskSuspect, canFind, type Act, type CaseState } from "../src/data/unbound/engine.js";
import type { CaseDef } from "../src/data/unbound/types.js";

/** Plays a case to the end the plain way (every place, clue and question), recording the actions. */
function solve(def: CaseDef): Act[] {
  const acts: Act[] = [];
  setRecorder((a) => acts.push(a));
  let s: CaseState = newCase(def);
  for (let round = 0; round < 40 && !s.done; round++) {
    for (const p of def.places) if (s.known.includes(p.id)) s = visit(def, s, p.id)[0];
    for (const c of def.clues) if (canFind(def, s, c)) { s = find(def, s, c.id)[0]; s = readClue(def, s, c.id)[0]; }
    for (const w of def.witnesses) { s = calm(def, s, w.id); if (canAsk(def, s, w.id)) for (const q of w.questions) s = ask(def, s, w.id, q.id)[0]; }
    for (const sp of def.suspects) {
      if (canAskSuspect(def, s, sp.id)) for (const q of sp.questions ?? []) s = askSuspect(def, s, sp.id, q.id)[0];
      for (const c of s.found) s = show(def, s, sp.id, c)[0];
    }
    if (s.stage === 3 || s.stage === 2) s = accuse(def, s, culprit(def).id)[0];
    if (s.stage === 4) {
      for (let i = 0; i < def.move.fights.length; i++) s = fightOver(def, s, true)[0];
      if (def.move.rescue) s = rescueAll(def, s)[0];
      for (let i = 0; i < (def.move.defuse ?? 0); i++) s = defuseOne(def, s)[0];
      if (def.move.chase) s = chaseOver(def, s, true)[0];
    }
    if (s.stage === 5) {
      s = setEvidence(def, s, def.evidence);
      for (const q of def.court) s = answer(def, s, q.id, q.answer);
    }
  }
  setRecorder(null);
  return acts;
}

describe("Part 170 — India Unbound daily case and weekly challenge", () => {
  let server: TestServerHandle;
  const me = `part170-a-${Date.now().toString(36)}`;
  const http = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: me })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query(`DELETE FROM unbound_special WHERE user_id LIKE 'part170-%'`);
    await pool.query(`DELETE FROM game_scores WHERE user_id LIKE 'part170-%'`);
    await pool.query(`DELETE FROM coin_transactions WHERE user_id LIKE 'part170-%'`).catch(() => {});
  });

  it("picks the same ordinary case for a day and a boss case for a week; both change at 6 AM IST", () => {
    const before6 = Date.parse("2027-01-05T00:20:00Z"), after6 = Date.parse("2027-01-05T00:40:00Z");
    expect(caseDay(before6)).toBe("2027-01-04");
    expect(caseDay(after6)).toBe("2027-01-05");
    expect(caseWeek(after6)).toBe("2027-01-04");
    for (let d = 1; d <= 28; d++) {
      const day = `2027-02-${String(d).padStart(2, "0")}`;
      const n = dailyCaseNo(day), local = ((n - 1) % 1000) + 1;
      expect(n).toBe(dailyCaseNo(day));
      expect(local % 10).not.toBe(0);
      expect(local).toBeGreaterThan(20);
      const w = weeklyCaseNo(day);
      expect(w % 100).toBe(0);
      expect(w % 1000).not.toBe(0);
    }
  });

  it("replays a recorded case to the end, and scores time with the server's clock", () => {
    const def = caseFor(dailyCaseNo("2027-02-10"));
    const acts = decodeActs(JSON.stringify(solve(def)))!;
    const slow = replayRun(def, acts, 4 * 3600), quick = replayRun(def, acts, fastest(def) + 60);
    expect(slow.done).toBe(true);
    expect(quick.score).toBeGreaterThan(slow.score);
    expect(replayRun(def, acts.slice(0, 3), 1800).done).toBe(false);
    expect(decodeActs("not json")).toBeNull();
    expect(decodeActs(JSON.stringify([["toolong"]]))).toBeNull();
  });

  it("the app can't submit daily or weekly scores itself", async () => {
    expect((await http("POST", "/games/unbound_daily/start", {})).status).toBeGreaterThanOrEqual(400);
  });

  it("refuses a case closed faster than it can be played, then keeps a real one and pays once", async () => {
    const o = await http("POST", "/games/unbound/special/daily/open");
    expect(o.status).toBe(200);
    const def = caseFor(o.j.today.caseNo);
    const acts = JSON.stringify(solve(def));
    const tooFast = await http("POST", "/games/unbound/special/daily/close", { period: o.j.today.period, acts });
    expect(tooFast.status).toBe(422);
    await pool.query(`UPDATE unbound_special SET started_at = now() - interval '25 minutes' WHERE user_id = $1 AND kind = 'daily'`, [me]);
    const ok = await http("POST", "/games/unbound/special/daily/close", { period: o.j.today.period, acts });
    expect(ok.status).toBe(200);
    expect(ok.j.result.closed).toBe(true);
    expect(ok.j.result.coinsAwarded).toBeGreaterThan(0);
    expect(ok.j.result.rank).toBe(1);
    const again = await http("POST", "/games/unbound/special/daily/close", { period: o.j.today.period, acts });
    expect(again.j.result.coinsAwarded).toBe(0);
    const rows = await pool.query(`SELECT score FROM game_scores WHERE user_id = $1 AND game_type = 'unbound_daily'`, [me]);
    expect(rows.rowCount).toBe(1);
  });

  it("asks to open the case before closing it", async () => {
    const r = await http("POST", "/games/unbound/special/weekly/close", { period: caseWeek(Date.now()), acts: "[]" });
    expect(r.status).toBe(409);
  });
});
