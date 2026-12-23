// -----------------------------------------------------------------------------
// PART 146 — Creator round 6: review and reports. Only reviewers see the
// queue and decide; approving makes a game public; rejecting keeps it
// private with a note; reports are kept for reviewers (round 9 removes a
// game after enough counted reports, see part148); the
// owner hears about every decision in Signal.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildZip } from "./helpers/zipBuilder.js";

describe("Part 146 — creator games: review and reports", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const reviewer = "test-game-reviewer";
  const [owner, p1, p2, p3] = ["owner", "p1", "p2", "p3"].map((n) => `p146-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const makeGameWithVersion = async (title: string) => {
    const gameId = (await http("POST", "/creator-games", owner, { title })).j.game.gameId;
    const r = await fetch(`${server.baseUrl}/creator-games/${gameId}/versions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${signAccessToken({ subject: owner })}`, "Content-Type": "application/zip" },
      body: buildZip([{ name: "index.html", data: `<!doctype html><p>${title}</p>` }]),
    });
    return { gameId, versionId: ((await r.json()) as any).version.versionId as string };
  };
  const notes = async () => (await pool.query(`SELECT type, metadata FROM notifications WHERE recipient_user_id = $1 ORDER BY created_at`, [owner])).rows;

  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'p146-%'");
    await pool.query("DELETE FROM creator_games WHERE owner_user_id LIKE 'p146-%'");
  });

  it("only reviewers can see the queue or decide", async () => {
    expect((await http("GET", "/creator-games/review/me", owner)).j.isReviewer).toBe(false);
    expect((await http("GET", "/creator-games/review/me", reviewer)).j.isReviewer).toBe(true);
    expect((await http("GET", "/creator-games/review/queue", owner)).status).toBe(404);
    const { versionId } = await makeGameWithVersion("Gatekeeper");
    expect((await http("POST", `/creator-games/review/versions/${versionId}/approve`, owner)).status).toBe(404);
  });

  it("approving makes the game public and tells the owner", async () => {
    const { gameId, versionId } = await makeGameWithVersion("Approve Me");
    const queue = await http("GET", "/creator-games/review/queue", reviewer);
    expect(queue.j.waiting.some((w: any) => w.version.versionId === versionId)).toBe(true);
    expect((await http("GET", `/creator-games/${gameId}`, p1)).status).toBe(404);
    const ok = await http("POST", `/creator-games/review/versions/${versionId}/approve`, reviewer, {});
    expect(ok.j.game).toMatchObject({ status: "live" });
    const seen = await http("GET", `/creator-games/${gameId}`, p1);
    expect(seen.j.game.playUrl).toContain(versionId);
    expect((await http("POST", `/creator-games/review/versions/${versionId}/approve`, reviewer, {})).status).toBe(404);
    expect((await notes()).some((n: any) => n.type === "creator_game_review" && n.metadata.decision === "approved" && n.metadata.gameId === gameId)).toBe(true);
  });

  it("rejecting needs a note, keeps the game private and tells the owner what to fix", async () => {
    const { gameId, versionId } = await makeGameWithVersion("Reject Me");
    expect((await http("POST", `/creator-games/review/versions/${versionId}/reject`, reviewer, { note: "" })).status).toBe(400);
    const no = await http("POST", `/creator-games/review/versions/${versionId}/reject`, reviewer, { note: "The game doesn't start on phones." });
    expect(no.j.game.status).toBe("rejected");
    expect((await http("GET", `/creator-games/${gameId}`, p1)).status).toBe(404);
    expect((await http("GET", `/creator-games/${gameId}`, owner)).j.game.reviewNote).toBe("The game doesn't start on phones.");
  });

  it("reports are kept for reviewers, who can hide a game and put it back", async () => {
    const { gameId, versionId } = await makeGameWithVersion("Report Me");
    await http("POST", `/creator-games/review/versions/${versionId}/approve`, reviewer, {});
    expect((await http("POST", `/creator-games/${gameId}/report`, owner, { reason: "other" })).status).toBe(400);
    expect((await http("POST", `/creator-games/${gameId}/report`, p1, { reason: "made_up" })).status).toBe(400);
    expect((await http("POST", `/creator-games/${gameId}/report`, p1, { reason: "not_working" })).status).toBe(201);
    expect((await http("POST", `/creator-games/${gameId}/report`, p1, { reason: "not_working" })).status).toBe(409);
    await http("POST", `/creator-games/${gameId}/report`, p2, { reason: "scam_or_ads", details: "full of ads" });
    const third = await http("POST", `/creator-games/${gameId}/report`, p3, { reason: "scary_or_violent" });
    // Round 9: these reporters never played the game, so their reports don't count toward removal.
    expect(third.j.removed).toBe(false);
    expect((await http("GET", `/creator-games/${gameId}`, p3)).status).toBe(200);
    const reports = await http("GET", `/creator-games/review/games/${gameId}/reports`, reviewer);
    expect(reports.j.reports).toHaveLength(3);
    expect(JSON.stringify(reports.j.reports)).not.toContain("p146-");
    expect((await http("POST", `/creator-games/review/games/${gameId}/hide`, reviewer, { note: "Checking a complaint." })).j.game.status).toBe("hidden");
    expect((await http("GET", `/creator-games/${gameId}`, p3)).status).toBe(404);
    expect((await http("POST", `/creator-games/review/games/${gameId}/unhide`, reviewer)).j.game.status).toBe("live");
    expect((await http("GET", `/creator-games/${gameId}`, p3)).status).toBe(200);
  });
});
