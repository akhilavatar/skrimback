// -----------------------------------------------------------------------------
// PART 80 — Low round 3 (groups): Group Info shows who made the group by name
// (CON-B95) and the join-by-link page shows the group's description (CON-B121).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 80 — Low round 3: groups", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [a, b, c] = ["a", "b", "c"].map((n) => `part80-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    for (const [u, name] of [[a, "Asha"], [b, "Bala"], [c, "Chitra"]] as const) {
      await http("PATCH", "/users/me", u, { username: `p80${name.toLowerCase()}${stamp}`.slice(0, 30), displayName: name });
    }
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM conversations WHERE created_by LIKE 'part80-%'`);
  });

  it("names the person who made the group", async () => {
    const made = await http("POST", "/groups", a, { name: "Chai club", memberIds: [b] });
    expect(made.status).toBe(201);
    const seen = await http("GET", `/groups/${made.j.group.conversationId}`, b);
    expect(seen.j.group.createdBy).toBe(a);
    expect(seen.j.group.createdByName).toBe("Asha");
  });

  it("shows the group's description on the invite link page", async () => {
    const made = await http("POST", "/groups", a, { name: "Hike crew", memberIds: [b], description: "Sunday hikes" });
    const id = made.j.group.conversationId;
    const token = (await http("POST", `/groups/${id}/invite-link`, a, {})).j.token as string;
    const preview = await http("GET", `/group-invites/${token}`, c);
    expect(preview.status).toBe(200);
    expect(preview.j.group).toMatchObject({ name: "Hike crew", description: "Sunday hikes", memberCount: 2, alreadyMember: false });
  });
});
