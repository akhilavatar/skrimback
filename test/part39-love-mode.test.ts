// -----------------------------------------------------------------------------
// PART 39 — Orbit → Love mode. Serious first: 18+ gate, opt-in consent,
// anonymous until a match, blocks both ways, women-only / liked-only safety,
// rejected photos never shown, private answers, delete-my-data. Then the
// Compatibility / Vibe Check scoring, likes → match → chat, and The Experiment.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { __setModerationOverride } from "../src/services/loveModeration.js";
import { computeCompatibility, computeVibe, loveMatrix } from "../src/services/loveService.js";

describe("Part 39 — Love mode", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const id = (n: string) => `part39-${n}-${stamp}`;
  const [ravi, priya, meena, kid, nodob] = ["ravi", "priya", "meena", "kid", "nodob"].map(id);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const photo = (u: string, n = 1) => `https://cdn.example.com/love/p${u.split("-")[1]}-${n}.jpg`;
  const setup = async (u: string, gender: string, interestedIn: string[], extra: Record<string, unknown> = {}) => {
    expect((await http("POST", "/love/enable", u, { consent: true })).status).toBe(200);
    expect((await http("PUT", "/love/me", u, { firstName: u.split("-")[1], gender, interestedIn, distance: "india", ...extra })).status).toBe(200);
    expect((await http("POST", "/love/photos", u, { url: photo(u) })).status).toBe(201);
  };
  const discoverIds = async (u: string) => ((await http("GET", "/love/discover", u)).j.cards || []).map((c: any) => c.publicId);
  const publicIdOf = async (u: string) => (await http("GET", "/love/me", u)).j.profile.publicId as string;

  beforeAll(async () => {
    server = await getTestServer();
    const dob = (years: number) => new Date(Date.now() - years * 366 * 86400_000).toISOString().slice(0, 10);
    for (const [u, y] of [[ravi, 27], [priya, 25], [meena, 30], [kid, 16]] as const) {
      await http("PATCH", "/users/me", u, { username: `p39${u.split("-")[1]}${stamp}`.slice(0, 30), displayName: u.split("-")[1], location: "Nellore, India", dateOfBirth: dob(y) });
    }
    await http("PATCH", "/users/me", nodob, { username: `p39nodob${stamp}`.slice(0, 30), displayName: "NoDob" });
  });
  afterAll(async () => {
    __setModerationOverride(null);
    for (const t of ["love_likes", "love_passes"]) await pool.query(`DELETE FROM ${t} WHERE from_user_id LIKE 'part39-%'`).catch(() => {});
    for (const q of [
      "DELETE FROM love_matches WHERE user_a LIKE 'part39-%' OR user_b LIKE 'part39-%'",
      "DELETE FROM love_answers WHERE user_id LIKE 'part39-%'",
      "DELETE FROM love_reports WHERE reporter_user_id LIKE 'part39-%'",
      "DELETE FROM love_profiles WHERE user_id LIKE 'part39-%'",
      "DELETE FROM blocked_users WHERE blocker_id LIKE 'part39-%'",
      "DELETE FROM notifications WHERE recipient_user_id LIKE 'part39-%'",
      "DELETE FROM conversations WHERE conversation_id LIKE '%part39-%'",
    ]) await pool.query(q).catch(() => {});
  });

  it("18+ only: under-18 and no-DOB accounts are blocked on the server", async () => {
    const k = await http("GET", "/love/me", kid);
    expect(k.j.eligibility).toMatchObject({ eligible: false, age: 16 });
    expect(k.j.profile).toBeNull();
    expect((await http("POST", "/love/enable", kid, { consent: true })).status).toBe(403);
    expect((await http("GET", "/love/me", nodob)).j.eligibility).toMatchObject({ hasDateOfBirth: false, eligible: false });
    expect((await http("POST", "/love/enable", nodob, { consent: true })).status).toBe(403);
    expect((await http("GET", "/love/discover", nodob)).status).toBe(403);
  });

  it("opt-in: no consent, no profile; incomplete profiles can't browse", async () => {
    expect((await http("POST", "/love/enable", ravi, {})).status).toBe(400);
    expect((await http("GET", "/love/me", ravi)).j.profile).toBeNull();
    await http("POST", "/love/enable", ravi, { consent: true });
    const d = await http("GET", "/love/discover", ravi);
    expect(d.j.cards).toEqual([]);
    expect(d.j.missing).toEqual(expect.arrayContaining(["gender", "interested_in", "photo"]));
  });

  it("rejected photos are never shown; pending stays hidden", async () => {
    __setModerationOverride(async (url) => (url.includes("bad") ? { status: "rejected", reason: "This photo can't be used on a dating profile." } : { status: "approved" }));
    await setup(ravi, "man", ["woman"]);
    const bad = await http("POST", "/love/photos", ravi, { url: "https://cdn.example.com/love/bad.jpg" });
    expect(bad.j.photo.status).toBe("rejected");
    await setup(priya, "woman", ["man"]);
    const disc = await http("GET", "/love/discover", priya)
    const card = disc.j.cards.find((c: any) => c.firstName === "ravi");
    expect(card.photos.map((p: any) => p.url)).toEqual([photo(ravi)]);
    // Anonymous: no userId / username anywhere on the card.
    expect(JSON.stringify(card)).not.toContain(ravi);
  });

  it("mutual like → match → chat; likes are anonymous, matches reveal the person", async () => {
    const priyaPid = await publicIdOf(priya);
    const raviPid = await publicIdOf(ravi);
    const l1 = await http("POST", "/love/likes", ravi, { publicId: priyaPid, targetKind: "photo", comment: "Nice smile!" });
    expect(l1.j).toMatchObject({ success: true, matched: false });
    const n = await pool.query(`SELECT actor_user_id FROM notifications WHERE recipient_user_id = $1 AND type = 'love_like'`, [priya]);
    expect(n.rows[0].actor_user_id).toBeNull();
    const incoming = (await http("GET", "/love/likes", priya)).j.incoming;
    expect(incoming[0]).toMatchObject({ kind: "photo", comment: "Nice smile!" });
    expect(JSON.stringify(incoming)).not.toContain(ravi);
    const l2 = await http("POST", "/love/likes", priya, { publicId: raviPid });
    expect(l2.j).toMatchObject({ matched: true });
    expect(l2.j.conversationId).toBe([ravi, priya].sort().join(":").replace(/^/, "dm-"));
    const m = (await http("GET", "/love/matches", ravi)).j.matches;
    expect(m[0].person.userId).toBe(priya);
    expect((await pool.query(`SELECT 1 FROM conversation_members WHERE conversation_id = $1`, [l2.j.conversationId])).rowCount).toBe(2);
    expect(await discoverIds(ravi)).not.toContain(priyaPid);
  });

  it("women-only and liked-only hide you from the wrong people", async () => {
    await setup(meena, "woman", ["man", "woman"], { safetyMode: "women_only" });
    const meenaPid = await publicIdOf(meena);
    expect(await discoverIds(ravi)).not.toContain(meenaPid);
    await http("PUT", "/love/me", meena, { safetyMode: "liked_only" });
    expect(await discoverIds(ravi)).not.toContain(meenaPid);
    await http("POST", "/love/likes", meena, { publicId: await publicIdOf(ravi) });
    expect(await discoverIds(ravi)).toContain(meenaPid);
    await http("PUT", "/love/me", meena, { paused: true });
    expect(await discoverIds(ravi)).not.toContain(meenaPid);
    await http("PUT", "/love/me", meena, { paused: false });
  });

  it("block hides both ways and ends the match", async () => {
    const meenaPid = await publicIdOf(meena);
    expect((await http("POST", "/love/block", ravi, { publicId: meenaPid })).status).toBe(200);
    expect(await discoverIds(ravi)).not.toContain(meenaPid);
    expect(await discoverIds(meena)).not.toContain(await publicIdOf(ravi));
    expect((await http("POST", "/love/likes", meena, { publicId: await publicIdOf(ravi) })).status).not.toBe(200);
  });

  it("answers stay private; scores need enough info", async () => {
    const answers = ["g_looking:long_term", "g_kids:yes", "l_food:veg", "p_social:both", "c_conflict:talk_now"].map((s) => ({ questionId: s.split(":")[0], answer: s.split(":")[1], importance: 3 }));
    await http("PUT", "/love/answers", ravi, { answers });
    const card = (await http("GET", "/love/matches", priya)).j.matches[0].card;
    expect(card.compatibility.score).toBeNull(); // Priya hasn't answered yet
    await http("PUT", "/love/answers", priya, { answers });
    const card2 = (await http("GET", "/love/matches", priya)).j.matches[0].card;
    expect(card2.compatibility.score).toBe(100);
    expect(card2.compatibility.reasons.length).toBeGreaterThan(0);
    expect(JSON.stringify(card2)).not.toContain("long_term");
    expect((await http("PUT", "/love/answers", ravi, { answers: [{ questionId: "caste", answer: "x" }] })).status).toBe(400); // Low round 7: unknown questions are refused, not dropped
    expect((await pool.query(`SELECT 1 FROM love_answers WHERE question_id = 'caste'`)).rowCount).toBe(0);
  });

  it("scoring helpers: unknown is never treated as low; matrix labels", () => {
    expect(loveMatrix(null, null).key).toBe("discovery_zone");
    expect(loveMatrix(80, null).key).toBe("deep_connection");
    expect(loveMatrix(40, 85).key).toBe("unexpected_spark");
    expect(loveMatrix(75, 90).key).toBe("perfect_balance");
    expect(computeVibe({ myPicks: {}, theirPicks: {}, iLiked: null, theyLiked: null, matched: false, chatting: false }).score).toBeNull();
    expect(computeCompatibility(new Map(), new Map(), [], []).score).toBeNull();
  });

  it("The Experiment: invite → steps → reveal → choice", async () => {
    const matchId = (await http("GET", "/love/matches", ravi)).j.matches[0].matchId;
    const inv = await http("POST", `/love/matches/${matchId}/experiment`, ravi);
    expect(inv.status).toBe(201);
    const expId = inv.j.experiment.id;
    expect((await http("POST", `/love/experiments/${expId}/mind`, ravi, { x_partner: "kind", x_love: "choice", x_home: "people" })).status).toBe(409);
    expect((await http("POST", `/love/experiments/${expId}/respond`, priya, { accept: true })).j.experiment.status).toBe("active");
    for (const [u, partner] of [[ravi, "kind"], [priya, "humour"]] as const) {
      await http("POST", `/love/experiments/${expId}/mind`, u, { x_partner: partner, x_love: "choice", x_home: "people" });
      await http("POST", `/love/experiments/${expId}/spark`, u, { s_date: "chai by the lake", s_song: "Tum Hi Ho", s_smile: "rain" });
      const g = { chai_coffee: "a", mount_beach: "a", biryani_pizza: "a", text_call: "b", movie_out: "a" };
      const last = await http("POST", `/love/experiments/${expId}/game`, u, { mine: g, guess: g });
      if (u === priya) {
        expect(last.j.experiment.status).toBe("revealed");
        expect(last.j.experiment.reveal.mindAlignment).toBe(67);
        expect(last.j.experiment.reveal.game.myCorrectGuesses).toBe(5);
      }
    }
    await http("POST", `/love/experiments/${expId}/choice`, ravi, { choice: "continue" });
    const done = await http("POST", `/love/experiments/${expId}/choice`, priya, { choice: "stop" });
    expect(done.j.experiment).toMatchObject({ status: "done", outcome: "ended" });
  });

  it("delete my dating data removes everything", async () => {
    expect((await http("DELETE", "/love/me", priya)).status).toBe(200);
    for (const t of ["love_profiles WHERE user_id", "love_answers WHERE user_id", "love_likes WHERE from_user_id"]) {
      expect((await pool.query(`SELECT 1 FROM ${t} = $1`, [priya])).rowCount).toBe(0);
    }
    expect((await http("GET", "/love/matches", ravi)).j.matches).toEqual([]);
    expect((await http("GET", "/love/me", priya)).j.profile).toBeNull();
  });
});
