// -----------------------------------------------------------------------------
// PART 94 — Improvement round 5 (CALL-I04): live cards show the host's photo
// and how many people are watching right now.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { connectClient, type TestClient } from "./helpers/wsClient.js";
import { pool } from "../src/db/pool.js";

describe("Part 94 — live cards carry host photo and viewer count", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = (n: string) => `part94-${n}-${stamp}`;
  const clients: TestClient[] = [];
  const http = async (method: string, path: string, user: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: user })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
  });
  afterAll(async () => {
    for (const c of clients) c.close();
    await pool.query("DELETE FROM room_members WHERE user_id LIKE 'part94-%'");
    await pool.query("DELETE FROM rooms WHERE created_by LIKE 'part94-%'");
    await pool.query("DELETE FROM users WHERE user_id LIKE 'part94-%'");
  });

  it("lists the host's photo, and counts a viewer who joined", async () => {
    const [host, viewer] = [u("host"), u("viewer")];
    await pool.query(
      `INSERT INTO users (user_id, display_name, username, avatar_url) VALUES ($1, 'Host Person', $2, 'https://cdn.example.com/h.jpg')
       ON CONFLICT (user_id) DO UPDATE SET avatar_url = EXCLUDED.avatar_url`,
      [host, `p94h${stamp}`],
    );
    const made = await http("POST", "/streams", host, { title: "Cooking", category: `cat94${stamp}` });
    expect(made.status).toBe(201);
    const roomId = made.j.stream.room_id as string;

    const c = await connectClient(server.wsUrl, signAccessToken({ subject: viewer }), viewer);
    clients.push(c);
    c.send({ type: "join", roomId, role: "viewer" });
    await c.waitFor((m) => m.type === "joined" || m.type === "error");

    const list = await http("GET", `/streams?status=live&category=cat94${stamp}`, viewer);
    expect(list.status).toBe(200);
    const card = list.j.streams.find((s: any) => s.room_id === roomId);
    expect(card).toMatchObject({ host_name: "Host Person", host_avatar: "https://cdn.example.com/h.jpg" });
    expect(card.viewer_count).toBeGreaterThanOrEqual(1);
  });

  it("scheduled streams list with zero viewers", async () => {
    const host = u("sched");
    const when = new Date(Date.now() + 3600_000).toISOString();
    const made = await http("POST", "/streams", host, { title: "Later", category: `sch94${stamp}`, scheduledAt: when });
    expect(made.status).toBe(201);
    const list = await http("GET", `/streams?status=scheduled&category=sch94${stamp}`, host);
    const card = list.j.streams.find((s: any) => s.room_id === made.j.stream.room_id);
    expect(card).toMatchObject({ status: "scheduled", viewer_count: 0, host_avatar: null });
  });
});
