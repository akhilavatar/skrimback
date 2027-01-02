// -----------------------------------------------------------------------------
// PART 255 — Gyana Kosha round 5: saved library entries and visited temples.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { checkKoshaMark, KoshaError } from "../src/services/dharmaKoshaService.js";

describe("Part 255 — mark checks", () => {
  it("accepts saved entries and visited temples only", () => {
    expect(checkKoshaMark("saved", "scripture.rigveda")).toBe("saved");
    expect(checkKoshaMark("visited", "temple.somnath")).toBe("visited");
    expect(() => checkKoshaMark("visited", "deity.shiva")).toThrow(KoshaError);
    expect(() => checkKoshaMark("liked", "deity.shiva")).toThrow(KoshaError);
    expect(() => checkKoshaMark("saved", "DROP TABLE")).toThrow(KoshaError);
    expect(() => checkKoshaMark("saved", "deity.")).toThrow(KoshaError);
  });
});

describe("Part 255 — routes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const call = async (who: string, method: string, path: string) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: `part255-${who}-${stamp}` })}` },
    });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM dharma_kosha_marks WHERE user_id LIKE 'part255-%'`).catch(() => {}); });

  it("saves, visits and removes, once each, privately", async () => {
    expect((await call("asha", "GET", "/dharma/kosha")).body).toMatchObject({ success: true, marks: [] });
    await call("asha", "PUT", "/dharma/kosha/saved/deity.shiva");
    await call("asha", "PUT", "/dharma/kosha/saved/deity.shiva");
    const v = await call("asha", "PUT", "/dharma/kosha/visited/temple.somnath");
    expect(v.body.marks).toHaveLength(2);
    expect(v.body.marks.map((m: any) => `${m.mark}:${m.entryId}`).sort()).toEqual(["saved:deity.shiva", "visited:temple.somnath"]);
    expect((await call("ravi", "GET", "/dharma/kosha")).body.marks).toHaveLength(0);
    const gone = await call("asha", "DELETE", "/dharma/kosha/saved/deity.shiva");
    expect(gone.body.marks).toHaveLength(1);
  });

  it("refuses marks that don't make sense", async () => {
    expect((await call("asha", "PUT", "/dharma/kosha/visited/deity.shiva")).status).toBe(400);
    expect((await call("asha", "PUT", "/dharma/kosha/liked/deity.shiva")).status).toBe(400);
    expect((await call("asha", "PUT", "/dharma/kosha/saved/Not-An-Id")).status).toBe(400);
  });

  it("needs sign-in", async () => {
    const res = await fetch(`${server.baseUrl}/dharma/kosha`);
    expect(res.status).toBe(401);
  });
});
