// -----------------------------------------------------------------------------
// PART 202 — 3D round S1: Sparks can carry up to 3 of SkrimChat's own 3D
// stickers and a 3D frame. They are saved with the decorations and shown to
// every viewer; unknown stickers, too many, or bad sizes are refused.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 202 — 3D round S1: 3D stickers and frames on Sparks", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [ann, bob] = ["ann", "bob"].map((n) => `part202-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    for (const u of [ann, bob]) await http("PATCH", "/users/me", u, { username: `${u.split("-")[1]}202_${stamp}` });
  });
  afterAll(async () => {
    await pool.query("DELETE FROM sparks WHERE author_user_id LIKE 'part202-%'");
  });

  const decorations = {
    sticker3d: [
      { id: "diya", x: 30, y: 70, size: 1.2, spin: true },
      { id: "kite", x: 70, y: 20, size: 0.8 },
    ],
    frame3d: "festival",
  };

  it("saves 3D stickers and the frame, and shows them to another viewer", async () => {
    const r = await http("POST", "/sparks", ann, { type: "image", mediaUrl: "https://cdn.example/s.jpg", decorations });
    expect(r.status).toBe(201);
    expect(r.j.spark.decorations).toEqual(decorations);
    const seen = (await http("GET", `/sparks/${r.j.spark.id}`, bob)).j.spark;
    expect(seen.decorations).toEqual(decorations);
  });

  it("refuses an unknown sticker, more than 3, a bad size or an unknown frame", async () => {
    const bad = [
      { sticker3d: [{ id: "rocket-from-elsewhere", x: 1, y: 1, size: 1 }] },
      { sticker3d: Array.from({ length: 4 }, () => ({ id: "heart", x: 1, y: 1, size: 1 })) },
      { sticker3d: [{ id: "heart", x: 1, y: 1, size: 9 }] },
      { sticker3d: [{ id: "heart", x: 1, y: 1, size: 1, url: "https://x" }] },
      { frame3d: "glitter" },
    ];
    for (const d of bad) {
      const r = await http("POST", "/sparks", ann, { type: "image", mediaUrl: "https://cdn.example/t.jpg", decorations: d });
      expect(r.status).toBe(400);
    }
  });
});
