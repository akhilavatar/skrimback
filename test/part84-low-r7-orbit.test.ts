// -----------------------------------------------------------------------------
// PART 84 — Low round 7 (Orbit, Love, Discover): unknown Love answers and
// Vibe Check picks are refused (ORB-B26), the Orbit match score is the same
// both ways with no 20% floor (ORB-B16), and you never find yourself in
// People search (DIS-B10).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { computeCompatibility } from "../src/services/orbitService.js";

describe("Part 84 — Low round 7", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const me = `part84-me-${stamp}`;
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    const dob = new Date(Date.now() - 28 * 366 * 86400_000).toISOString().slice(0, 10);
    await http("PATCH", "/users/me", me, { username: `p84me${stamp}`.slice(0, 30), displayName: "Part84 Me", location: "Nellore, India", dateOfBirth: dob });
  });
  afterAll(async () => {
    await pool.query("DELETE FROM love_answers WHERE user_id LIKE 'part84-%'").catch(() => {});
    await pool.query("DELETE FROM love_profiles WHERE user_id LIKE 'part84-%'").catch(() => {});
  });

  it("refuses unknown Love answers and Vibe Check picks", async () => {
    expect((await http("POST", "/love/enable", me, { consent: true })).status).toBe(200);
    expect((await http("PUT", "/love/answers", me, { answers: [{ questionId: "nope", answer: "x" }] })).status).toBe(400);
    expect((await http("PUT", "/love/answers", me, { answers: [{ questionId: "v_faith", answer: "<b>" }] })).status).toBe(400);
    expect((await http("PUT", "/love/answers", me, { answers: [{ questionId: "v_faith", answer: "very" }] })).status).toBe(200);
    expect((await http("PUT", "/love/vibe-picks", me, { picks: { nope: "a" } })).status).toBe(400);
    expect((await http("PUT", "/love/vibe-picks", me, { picks: { chai_coffee: "a" } })).status).toBe(200);
  });

  it("gives the same match score both ways and no floor", () => {
    const sam = ["music", "cricket", "coding"];
    const ravi = ["Music", "cricket", "movies", "travel", "food"];
    const a = computeCompatibility(sam, "want_to_chat", { interests: ravi, mood: "busy" });
    const b = computeCompatibility(ravi, "busy", { interests: sam, mood: "want_to_chat" });
    expect(a.score).toBe(b.score);
    expect(a.sharedInterests.length).toBe(2);
    expect(computeCompatibility(["chess"], "busy", { interests: ["golf"], mood: "busy" }).score).toBe(0);
  });

  it("does not list you in your own People search", async () => {
    const r = await http("GET", `/discover/search?q=${encodeURIComponent(`p84me${stamp}`.slice(0, 20))}`, me);
    expect(r.status).toBe(200);
    expect((r.j.users || []).some((u: any) => u.userId === me)).toBe(false);
    const other = await http("GET", `/discover/search?q=${encodeURIComponent(`p84me${stamp}`.slice(0, 20))}`, `part84-other-${stamp}`);
    expect((other.j.users || []).some((u: any) => u.userId === me)).toBe(true);
  });
});
