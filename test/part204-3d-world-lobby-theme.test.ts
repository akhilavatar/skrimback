// -----------------------------------------------------------------------------
// PART 204 — 3D round W3: a World's owner or admins can pick the look of its
// 3D lobby (plaza, garden, night). Members see it; others can't change it;
// unknown looks are refused.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 204 — 3D round W3: World lobby theme", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const owner = `part204-owner-${stamp}`;
  const other = `part204-other-${stamp}`;
  let worldId = "";
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    const r = await http("POST", "/worlds", owner, { name: `part204 ${stamp}`, isPrivate: false });
    worldId = r.j.world.worldId;
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM world_members WHERE world_id IN (SELECT world_id FROM worlds WHERE owner_user_id LIKE 'part204-%')`);
    await pool.query(`DELETE FROM worlds WHERE owner_user_id LIKE 'part204-%'`);
  });

  it("starts with no theme (the default plaza)", async () => {
    const r = await http("GET", `/worlds/${worldId}`, owner);
    expect(r.status).toBe(200);
    expect(r.j.world.lobbyTheme).toBeNull();
  });

  it("lets the owner pick a theme, and others see it in the list and on the World", async () => {
    const r = await http("POST", `/skrimchat-world-members/${worldId}/branding`, owner, { lobbyTheme: "garden" });
    expect(r.status).toBe(200);
    expect(r.j.world.lobbyTheme).toBe("garden");
    const list = await http("GET", "/skrimchat-world-members/communities", other);
    expect(list.j.find((w: any) => w.id === worldId)?.lobbyTheme).toBe("garden");
    const one = await http("GET", `/worlds/${worldId}`, other);
    expect(one.j.world.lobbyTheme).toBe("garden");
  });

  it("keeps the theme when only the colours change", async () => {
    await http("POST", `/skrimchat-world-members/${worldId}/branding`, owner, { atmosphere: "ocean" });
    const one = await http("GET", `/worlds/${worldId}`, owner);
    expect(one.j.world.lobbyTheme).toBe("garden");
  });

  it("refuses an unknown theme and a non-manager", async () => {
    expect((await http("POST", `/skrimchat-world-members/${worldId}/branding`, owner, { lobbyTheme: "lava" })).status).toBe(400);
    expect((await http("POST", `/skrimchat-world-members/${worldId}/branding`, other, { lobbyTheme: "night" })).status).toBe(403);
  });
});
