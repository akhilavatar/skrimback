// -----------------------------------------------------------------------------
// PART 203 — 3D round S3: a Pulse photo post can carry a frame with depth.
// Saved on create, shown to other viewers, changeable and removable by the
// author, ignored for posts without a photo, unknown frames refused.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 203 — 3D round S3: frames on Pulse posts", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [ann, bob] = ["ann", "bob"].map((n) => `part203-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    for (const u of [ann, bob]) await http("PATCH", "/users/me", u, { username: `${u.split("-")[1]}203_${stamp}` });
  });
  afterAll(async () => {
    await pool.query("DELETE FROM pulse_posts WHERE author_user_id LIKE 'part203-%'");
  });

  it("saves a frame on a photo post and shows it to another viewer", async () => {
    const r = await http("POST", "/posts", ann, { caption: "Diwali", mediaUrl: "https://cdn.example/p.jpg", mediaKind: "image", frame3d: "festival" });
    expect(r.status).toBe(201);
    const post = r.j.post ?? r.j;
    expect(post.frame3d).toBe("festival");
    const seen = await http("GET", `/posts/${post.id}`, bob);
    expect((seen.j.post ?? seen.j).frame3d).toBe("festival");
  });

  it("ignores a frame on a text post and refuses an unknown frame", async () => {
    const t = await http("POST", "/posts", ann, { caption: "Just words", frame3d: "gold" });
    expect(t.status).toBe(201);
    expect((t.j.post ?? t.j).frame3d).toBeNull();
    const bad = await http("POST", "/posts", ann, { caption: "x", mediaUrl: "https://cdn.example/q.jpg", mediaKind: "image", frame3d: "glitter" });
    expect(bad.status).toBe(400);
  });

  it("lets the author change and remove the frame", async () => {
    const r = await http("POST", "/posts", ann, { caption: "Edit me", mediaUrl: "https://cdn.example/e.jpg", mediaKind: "image", frame3d: "neon" });
    const id = (r.j.post ?? r.j).id;
    const changed = await http("PATCH", `/posts/${id}`, ann, { caption: "Edit me", frame3d: "polaroid" });
    expect(changed.status).toBe(200);
    expect((changed.j.post ?? changed.j).frame3d).toBe("polaroid");
    const removed = await http("PATCH", `/posts/${id}`, ann, { caption: "Edit me", frame3d: null });
    expect((removed.j.post ?? removed.j).frame3d).toBeNull();
  });
});
