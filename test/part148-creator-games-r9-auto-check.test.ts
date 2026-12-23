// -----------------------------------------------------------------------------
// PART 148 — Creator round 9: the automatic check and automatic removal.
//
// Upload: adult words in the name or description, or a picture that looks
// like nudity, block the upload (nothing stored); anything the check can't
// judge waits for a reviewer; a clean game goes live at once. The photo
// check runs in its local test mode here ("nsfw-test" / "unsure-test" in a
// picture's file name).
//
// Reports: only reports from people who played the game with an account at
// least 7 days old count. 10 counted reports that are at least 5% of the
// players, or 5 counted sexual-content reports, remove the game (deleted, no
// appeal); the creator is told; reviewers see it in the removed list. After
// 3 removed games a creator can't add games for 30 days.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildZip } from "./helpers/zipBuilder.js";
import { findAdultWord } from "../src/services/creatorGames/gameCheck.js";

const stamp = Date.now().toString(36);
const reviewer = "test-game-reviewer";
let server: TestServerHandle;

const http = async (method: string, path: string, u: string, body?: unknown) => {
  const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
};
const upload = async (owner: string, gameId: string, files: { name: string; data: string | Buffer }[]) => {
  const r = await fetch(`${server.baseUrl}/creator-games/${gameId}/versions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${signAccessToken({ subject: owner })}`, "Content-Type": "application/zip" },
    body: buildZip(files),
  });
  return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
};
/** A picture big enough to be checked (the check skips files under 2 KB). */
const picture = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(4096, 7)]);
const INDEX = { name: "index.html", data: "<!doctype html><title>Tap</title><p>Tap fast!</p>" };

beforeAll(async () => {
  server = await getTestServer();
  process.env.CREATOR_GAMES_AUTO_CHECK = "on";
  process.env.CREATOR_GAMES_PHOTO_CHECK = "test";
});
afterAll(async () => {
  process.env.CREATOR_GAMES_AUTO_CHECK = "off";
  await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'p148-%'");
  await pool.query("DELETE FROM creator_games WHERE owner_user_id LIKE 'p148-%'");
  await pool.query("DELETE FROM creator_game_removals WHERE owner_user_id LIKE 'p148-%'");
  await pool.query("DELETE FROM users WHERE user_id LIKE 'p148-%'");
});

describe("Part 148 — creator games: adult words", () => {
  it("finds whole adult words only", () => {
    expect(findAdultWord("A sexy game")).toBe("sexy");
    expect(findAdultWord("Visit Essex and Sussex, unisex shirts")).toBeNull();
    expect(findAdultWord("id xxxxxxxx-xxxx-4xxx")).toBeNull();
    expect(findAdultWord("NUDE beach")).toBe("nude");
    expect(findAdultWord("Kiss the frog, strip of land")).toBeNull();
  });
});

describe("Part 148 — creator games: automatic check on upload", () => {
  const owner = `p148-maker-${stamp}`;
  const other = `p148-viewer-${stamp}`;
  const newGame = async (title: string, description?: string) =>
    (await http("POST", "/creator-games", owner, { title, ...(description ? { description } : {}) })).j.game.gameId as string;

  it("a clean game goes live at once and the owner is told", async () => {
    const gameId = await newGame("Clean Tap");
    const up = await upload(owner, gameId, [INDEX, { name: "art/hero.png", data: picture }]);
    expect(up.status).toBe(201);
    expect(up.j.version.status).toBe("approved");
    expect(up.j.version.checkResult).toBe("clean");
    const seen = await http("GET", `/creator-games/${gameId}`, other);
    expect(seen.status).toBe(200);
    expect(seen.j.game.status).toBe("live");
    const n = await pool.query(`SELECT metadata FROM notifications WHERE recipient_user_id = $1 AND type = 'creator_game_review'`, [owner]);
    expect(n.rows.some((r) => r.metadata?.gameId === gameId && r.metadata?.decision === "approved")).toBe(true);
  });

  it("a picture that looks like nudity blocks the upload and stores nothing", async () => {
    const gameId = await newGame("Blocked Tap");
    const up = await upload(owner, gameId, [INDEX, { name: "art/nsfw-test.png", data: picture }]);
    expect(up.status).toBe(400);
    expect(JSON.stringify(up.j)).toContain("nudity or sexual content");
    const v = await pool.query(`SELECT count(*)::int AS n FROM creator_game_versions WHERE game_id = $1`, [gameId]);
    expect(v.rows[0].n).toBe(0);
    expect((await http("GET", `/creator-games/${gameId}`, other)).status).toBe(404);
  });

  it("adult words in the name block the upload", async () => {
    const gameId = await newGame("Sexy Tap");
    const up = await upload(owner, gameId, [INDEX]);
    expect(up.status).toBe(400);
    expect(JSON.stringify(up.j)).toContain("adult words");
  });

  it("anything the check can't judge waits for a reviewer, with the reason", async () => {
    const a = await newGame("Unsure Picture");
    const ua = await upload(owner, a, [INDEX, { name: "art/unsure-test.png", data: picture }]);
    expect(ua.j.version.status).toBe("in_review");
    expect(ua.j.version.checkResult).toBe("unsure");
    expect(ua.j.version.checkNote).toContain("needs a person");

    const b = await newGame("Gif Game");
    const ub = await upload(owner, b, [INDEX, { name: "art/run.gif", data: "GIF89a" }]);
    expect(ub.j.version.status).toBe("in_review");
    expect(ub.j.version.checkNote).toContain("GIF");

    const c = await newGame("Wordy Game");
    const uc = await upload(owner, c, [INDEX, { name: "story.txt", data: "Chapter one: the porn shop" }]);
    expect(uc.j.version.status).toBe("in_review");
    expect(uc.j.version.checkNote).toContain("story.txt");

    expect((await http("GET", `/creator-games/${a}`, other)).status).toBe(404);
    const queue = await http("GET", "/creator-games/review/queue", reviewer);
    expect(queue.j.waiting.some((w: any) => w.game.gameId === a && w.version.checkNote)).toBe(true);
  });
});

describe("Part 148 — creator games: removal after reports", () => {
  const owner = `p148-owner-${stamp}`;
  const oldUser = (n: number) => `p148-old-${n}-${stamp}`;

  const liveGame = async (title: string) =>
    (await pool.query(`INSERT INTO creator_games (owner_user_id, title, status, published_at) VALUES ($1, $2, 'live', now()) RETURNING game_id`, [owner, title])).rows[0].game_id as string;
  const makeUsers = async (ids: string[], daysOld: number) => {
    for (const id of ids) {
      await pool.query(
        `INSERT INTO users (user_id, created_at) VALUES ($1, now() - make_interval(days => $2))
         ON CONFLICT (user_id) DO UPDATE SET created_at = EXCLUDED.created_at`,
        [id, daysOld],
      );
    }
  };
  const addPlays = async (gameId: string, ids: string[]) => {
    for (const id of ids) await pool.query(`INSERT INTO creator_game_plays (game_id, user_id) VALUES ($1, $2)`, [gameId, id]);
  };

  it("10 counted reports remove a game; new accounts and non-players don't count", async () => {
    const gameId = await liveGame("Report Target");
    const reporters = Array.from({ length: 10 }, (_, i) => oldUser(i));
    await makeUsers(reporters, 30);
    await addPlays(gameId, reporters);
    const newbie = `p148-new-${stamp}`;
    await makeUsers([newbie], 1);
    await addPlays(gameId, [newbie]);
    const stranger = `p148-stranger-${stamp}`;
    await makeUsers([stranger], 30);

    expect((await http("POST", `/creator-games/${gameId}/report`, newbie, { reason: "copied" })).j.removed).toBe(false);
    expect((await http("POST", `/creator-games/${gameId}/report`, stranger, { reason: "copied" })).j.removed).toBe(false);
    for (let i = 0; i < 9; i++) {
      const r = await http("POST", `/creator-games/${gameId}/report`, reporters[i], { reason: i < 6 ? "scam_or_ads" : "not_working" });
      expect(r.status).toBe(201);
      expect(r.j.removed).toBe(false);
    }
    const last = await http("POST", `/creator-games/${gameId}/report`, reporters[9], { reason: "scam_or_ads" });
    expect(last.j.removed).toBe(true);

    expect((await http("GET", `/creator-games/${gameId}`, owner)).status).toBe(404);
    const rec = await pool.query(`SELECT * FROM creator_game_removals WHERE game_id = $1`, [gameId]);
    expect(rec.rows).toHaveLength(1);
    expect(rec.rows[0].reason).toBe("scam_or_ads");
    expect(rec.rows[0].counted_reports).toBe(10);
    const n = await pool.query(`SELECT metadata FROM notifications WHERE recipient_user_id = $1 AND type = 'creator_game_review'`, [owner]);
    const note = n.rows.find((r) => r.metadata?.gameId === gameId);
    expect(note?.metadata?.decision).toBe("removed");
    expect(note?.metadata?.note).toContain("scams or too many ads");
  });

  it("a popular game needs reports from at least 5% of its players", async () => {
    const gameId = await liveGame("Popular Game");
    const reporters = Array.from({ length: 10 }, (_, i) => oldUser(100 + i));
    await makeUsers(reporters, 30);
    await addPlays(gameId, reporters);
    await addPlays(gameId, Array.from({ length: 390 }, (_, i) => `p148-player-${i}-${stamp}`));
    for (const u of reporters) await http("POST", `/creator-games/${gameId}/report`, u, { reason: "not_working" });
    // 10 of 400 players is 2.5%, under 5%.
    expect((await http("GET", `/creator-games/${gameId}`, owner)).status).toBe(200);
  });

  it("5 counted sexual-content reports remove a game, however popular", async () => {
    const gameId = await liveGame("Bad Pictures");
    const reporters = Array.from({ length: 5 }, (_, i) => oldUser(200 + i));
    await makeUsers(reporters, 30);
    await addPlays(gameId, reporters);
    await addPlays(gameId, Array.from({ length: 300 }, (_, i) => `p148-fan-${i}-${stamp}`));
    let removed = false;
    for (const u of reporters) removed = (await http("POST", `/creator-games/${gameId}/report`, u, { reason: "sexual" })).j.removed;
    expect(removed).toBe(true);
    const rec = await pool.query(`SELECT reason FROM creator_game_removals WHERE game_id = $1`, [gameId]);
    expect(rec.rows[0].reason).toBe("sexual");
  });

  it("reviewers see removed games; others can't", async () => {
    const list = await http("GET", "/creator-games/review/removed", reviewer);
    expect(list.status).toBe(200);
    expect(list.j.removed.some((r: any) => r.title === "Report Target" && r.countedReports === 10)).toBe(true);
    expect((await http("GET", "/creator-games/review/removed", owner)).status).toBe(404);
  });

  it("after 3 removed games the creator can't add games for 30 days", async () => {
    // Two removals above; a third makes three.
    await pool.query(`INSERT INTO creator_game_removals (game_id, owner_user_id, title, reason) VALUES (gen_random_uuid(), $1, 'Old One', 'other')`, [owner]);
    const blocked = await http("POST", "/creator-games", owner, { title: "One More" });
    expect(blocked.status).toBe(409);
    expect(blocked.j.error).toContain("can't add games until");
    await pool.query(`UPDATE creator_game_removals SET removed_at = now() - interval '31 days' WHERE owner_user_id = $1`, [owner]);
    expect((await http("POST", "/creator-games", owner, { title: "Back Again" })).status).toBe(201);
  });
});
