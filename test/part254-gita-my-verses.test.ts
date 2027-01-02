// -----------------------------------------------------------------------------
// PART 254 — Speaking Krishna round 5: "My verses" and the private reflection line.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { GITA_VERSES, isGitaVerse } from "../src/services/dharmaVersesService.js";

describe("Part 254 — verse numbers", () => {
  it("knows the 701 verses of the Gita", () => {
    expect(GITA_VERSES.reduce((a, b) => a + b, 0)).toBe(701);
    expect(isGitaVerse(2, 47)).toBe(true);
    expect(isGitaVerse(18, 78)).toBe(true);
    expect(isGitaVerse(12, 21)).toBe(false);
    expect(isGitaVerse(19, 1)).toBe(false);
    expect(isGitaVerse(1.5, 1)).toBe(false);
  });
});

describe("Part 254 — routes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const call = async (who: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: `part254-${who}-${stamp}` })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query(`DELETE FROM dharma_saved_verses WHERE user_id LIKE 'part254-%'`).catch(() => {});
    await pool.query(`DELETE FROM dharma_reflections WHERE user_id LIKE 'part254-%'`).catch(() => {});
  });

  it("keeps and removes verses, once each", async () => {
    expect((await call("meera", "GET", "/dharma/mine")).body).toMatchObject({ success: true, verses: [], reflections: [] });
    await call("meera", "PUT", "/dharma/verses/2/47");
    const twice = await call("meera", "PUT", "/dharma/verses/2/47");
    expect(twice.body.verses).toHaveLength(1);
    expect(twice.body.verses[0]).toMatchObject({ chapter: 2, verse: 47 });
    const gone = await call("meera", "DELETE", "/dharma/verses/2/47");
    expect(gone.body.verses).toHaveLength(0);
  });

  it("refuses verses that aren't in the Gita", async () => {
    expect((await call("meera", "PUT", "/dharma/verses/12/21")).status).toBe(400);
    expect((await call("meera", "PUT", "/dharma/verses/0/1")).status).toBe(400);
  });

  it("keeps a private line per chapter, seen only by its writer", async () => {
    const saved = await call("meera", "PUT", "/dharma/reflections/2", { text: "  Do the work, let go of the fruit.  " });
    expect(saved.body.reflection).toMatchObject({ chapter: 2, text: "Do the work, let go of the fruit." });
    expect((await call("meera", "GET", "/dharma/mine")).body.reflections).toHaveLength(1);
    expect((await call("ravi", "GET", "/dharma/mine")).body.reflections).toHaveLength(0);
    expect((await call("meera", "PUT", "/dharma/reflections/2", { text: "x".repeat(281) })).status).toBe(400);
    const cleared = await call("meera", "PUT", "/dharma/reflections/2", { text: "" });
    expect(cleared.body.reflection).toBeNull();
    expect((await call("meera", "GET", "/dharma/mine")).body.reflections).toHaveLength(0);
  });
});
