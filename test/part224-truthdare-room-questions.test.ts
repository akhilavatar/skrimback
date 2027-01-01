// -----------------------------------------------------------------------------
// PART 224 — Truth or Dare rooms: questions the players write (Jan 2027).
// Players add their own truths and dares (checked: length, links, adult
// words); others only see the count; a report removes the question and the
// rest of its writer's questions in the room; they're deleted when the room
// closes. An outsider can't read or add.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { checkRoomQuestion, CUSTOM_ID_BASE, ROOM_Q_PER_PLAYER } from "../src/services/truthdareParty/roomQuestions.js";

describe("Part 224 — Truth or Dare rooms: written questions", () => {
  let server: TestServerHandle;
  const tag = Date.now().toString(36);
  const [A, B, X] = ["a", "b", "x"].map((s) => `part224-${tag}-${s}`);
  const P = "/party/truthdare";
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query("DELETE FROM truthdare_party_rooms WHERE host_id LIKE 'part224-%'").catch(() => {});
  });

  it("checks what players write", () => {
    expect(checkRoomQuestion("  What is   your dream trip? ")).toEqual({ ok: true, text: "What is your dream trip?" });
    expect(checkRoomQuestion("hi").ok).toBe(false);
    expect(checkRoomQuestion("x".repeat(200)).ok).toBe(false);
    expect(checkRoomQuestion("Go to www.example.com right now").ok).toBe(false);
    expect(checkRoomQuestion("Send a nude photo to someone").ok).toBe(false);
  });

  it("adds, lists, reports and deletes written questions in a room", async () => {
    const room = (await http(A, "POST", P, { name: "Rajani" })).j.room;
    await http(B, "POST", `${P}/join`, { code: room.code, name: "Ravi" });
    const Q = `${P}/${room.roomId}/questions`;

    expect((await http(X, "GET", Q)).status).toBe(403);
    expect((await http(X, "POST", Q, { kind: "T", text: "What makes you happiest?" })).status).toBe(403);
    expect((await http(A, "POST", Q, { kind: "T", text: "Show us your nude side" })).status).toBe(400);
    expect((await http(A, "POST", Q, { kind: "X", text: "What makes you happiest?" })).status).toBe(400);

    const added = await http(A, "POST", Q, { kind: "T", text: "What makes you happiest?" });
    expect(added.status).toBe(200);
    expect(added.j.mine).toHaveLength(1);
    expect((await http(A, "POST", Q, { kind: "D", text: "what makes you HAPPIEST?" })).status).toBe(400); // same question
    await http(A, "POST", Q, { kind: "D", text: "Sing your favourite song loudly" });
    const forB = await http(B, "GET", Q);
    expect(forB.j.mine).toHaveLength(0);
    expect(forB.j.total).toBe(2);

    for (let i = 0; i < ROOM_Q_PER_PLAYER; i++) await http(B, "POST", Q, { kind: "D", text: `Dance like a star for ${i + 10} seconds` });
    expect((await http(B, "POST", Q, { kind: "D", text: "One more dare for the road" })).status).toBe(400); // limit

    const first = added.j.mine[0].id as number;
    expect((await http(B, "DELETE", `${Q}/${first}`)).status).toBe(404); // not B's
    expect((await http(B, "POST", `${P}/${room.roomId}/report`, { promptId: 12345 })).status).toBe(404); // a bank prompt
    expect((await http(B, "POST", `${P}/${room.roomId}/report`, { promptId: CUSTOM_ID_BASE + first })).status).toBe(200);
    expect((await http(A, "GET", Q)).j.mine).toHaveLength(0); // the report removed all of A's

    await http(A, "POST", `${P}/${room.roomId}/leave`);
    await http(B, "POST", `${P}/${room.roomId}/leave`);
    expect((await pool.query("SELECT 1 FROM truthdare_party_questions WHERE room_id=$1", [room.roomId])).rowCount).toBe(0);
  });
});
