// -----------------------------------------------------------------------------
// PART 58 — fix round 7 (SPK-B01): what's drawn on a Spark (text on the
// photo, filter, video trim, tagged people, Challenge, Add Yours, link and
// countdown stickers) is saved with it, so every viewer sees the same thing,
// and tagged people are told.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 58 — round 7: Spark decorations", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [ann, bob] = ["ann", "bob"].map((n) => `part58-${n}-${stamp}`);
  const uname = (u: string) => `${u.split("-")[1]}58_${stamp}`;
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    for (const u of [ann, bob]) await http("PATCH", "/users/me", u, { username: uname(u) });
  });
  afterAll(async () => {
    await pool.query("DELETE FROM sparks WHERE author_user_id LIKE 'part58-%'");
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'part58-%'");
  });

  const decorations = {
    textOverlay: { text: "Sunset!", x: 40, y: 60, color: "white" },
    filter: { preset: "warm", brightness: 110, contrast: 100, saturation: 120 },
    tags: [{ username: `bob58_${stamp}`, x: 20, y: 30 }],
    isChallenge: true,
    addYoursPrompt: "Show your view",
    link: { url: "https://example.com/menu", label: "Menu" },
    countdown: { label: "Launch", targetMs: Date.now() + 86_400_000 },
  };

  it("saves the decorations and shows them to other viewers", async () => {
    const r = await http("POST", "/sparks", ann, { type: "image", mediaUrl: "https://cdn.example/p.jpg", decorations });
    expect(r.status).toBe(201);
    expect(r.j.spark.decorations).toEqual(decorations);
    const seen = (await http("GET", `/sparks/${r.j.spark.id}`, bob)).j.spark;
    expect(seen.decorations).toEqual(decorations);
  });

  it("tells a person tagged on the photo", async () => {
    const r = await http("POST", "/sparks", ann, { type: "image", mediaUrl: "https://cdn.example/q.jpg", decorations: { tags: [{ username: uname(bob), x: 1, y: 1 }] } });
    const id = r.j.spark.id;
    let rows: any[] = [];
    for (let i = 0; i < 20 && !rows.length; i++) {
      rows = (await pool.query(`SELECT type FROM notifications WHERE recipient_user_id = $1 AND content_id = $2`, [bob, id])).rows;
      if (!rows.length) await new Promise((res) => setTimeout(res, 50));
    }
    expect(rows.map((x) => x.type)).toContain("mention");
  });

  it("refuses unsafe or oversized decorations", async () => {
    const bad = async (d: unknown) => (await http("POST", "/sparks", ann, { type: "image", mediaUrl: "https://cdn.example/x.jpg", decorations: d })).status;
    expect(await bad({ link: { url: "javascript:alert(1)", label: "x" } })).toBe(400);
    expect(await bad({ link: { url: "http://plain.example", label: "x" } })).toBe(400);
    expect(await bad({ trim: { startS: 5, endS: 2 } })).toBe(400);
    expect(await bad({ tags: Array.from({ length: 21 }, (_, i) => ({ username: `u${i}`, x: 0, y: 0 })) })).toBe(400);
    expect(await bad({ somethingElse: true })).toBe(400);
    expect(await bad({ textOverlay: { text: "x".repeat(201), x: 0, y: 0, color: "white" } })).toBe(400);
  });

  it("still works without decorations", async () => {
    const r = await http("POST", "/sparks", ann, { type: "text", textContent: "plain" });
    expect(r.status).toBe(201);
    expect(r.j.spark.decorations).toBeNull();
  });
});
