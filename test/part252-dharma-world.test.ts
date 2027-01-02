// -----------------------------------------------------------------------------
// PART 252 — Sanatana Dharma world, round 1: the official World with its
// Yuga Yatra experience, and saved progress (item ids only).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

const WORLD = "skrim-sanatana-dharma";

describe("Part 252 — Sanatana Dharma world", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part252-asha-${stamp}`;
  const ravi = `part252-ravi-${stamp}`;
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query(`DELETE FROM dharma_progress WHERE user_id LIKE 'part252-%'`).catch(() => {});
    await pool.query(`DELETE FROM world_members WHERE world_id = $1 AND user_id LIKE 'part252-%'`, [WORLD]).catch(() => {});
  });

  it("the official World is listed and carries its experience; others don't", async () => {
    const list = (await call("GET", "/skrimchat-world-members/communities", asha)).j as any[];
    const dharma = list.find((w) => w.id === WORLD);
    expect(dharma).toBeTruthy();
    expect(dharma.experience).toBe("dharma");
    expect(dharma.category).toBe("spirituality");
    expect(dharma.isOwner).toBe(false);
    for (const w of list.filter((x) => x.id !== WORLD)) expect(w.experience).toBeNull();
    const summary = await call("GET", `/worlds/${WORLD}`, asha);
    expect(summary.status).toBe(200);
    expect(summary.j.world.experience).toBe("dharma");
  });

  it("saves finished items per person, ignores repeats, refuses bad ids", async () => {
    expect((await call("GET", "/dharma/progress", asha)).j.progress.done).toEqual([]);
    const first = await call("POST", "/dharma/progress", asha, { items: ["story:satya.matsya", "gita:2.47", "gita:2.47"] });
    expect(first.status).toBe(200);
    expect(first.j.added).toBe(2);
    const again = await call("POST", "/dharma/progress", asha, { items: ["gita:2.47", "quiz:satya.matsya"] });
    expect(again.j.added).toBe(1);
    expect(again.j.progress.done.sort()).toEqual(["gita:2.47", "quiz:satya.matsya", "story:satya.matsya"]);
    expect((await call("GET", "/dharma/progress", ravi)).j.progress.done).toEqual([]);
    expect((await call("POST", "/dharma/progress", asha, { items: ["note:hello there"] })).status).toBe(400);
    expect((await call("POST", "/dharma/progress", asha, { items: [] })).status).toBe(400);
    expect((await call("POST", "/dharma/progress", asha, { items: ["gita:1.1"], userId: ravi })).status).toBe(400);
    expect((await call("DELETE", "/dharma/progress", asha)).j.progress.done).toEqual([]);
    expect((await call("GET", "/dharma/progress", asha)).j.progress.done).toEqual([]);
  });

  it("the official World can't be deleted, even by an owner", async () => {
    await pool.query(`INSERT INTO world_members (world_id, user_id, role) VALUES ($1, $2, 'owner') ON CONFLICT DO NOTHING`, [WORLD, asha]);
    const del = await call("DELETE", `/skrimchat-world-members/${WORLD}`, asha);
    expect(del.status).toBe(403);
    const { rows } = await pool.query(`SELECT 1 FROM worlds WHERE world_id = $1`, [WORLD]);
    expect(rows).toHaveLength(1);
  });
});
