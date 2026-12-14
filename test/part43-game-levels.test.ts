// -----------------------------------------------------------------------------
// PART 43 — level progress (Bubble Shooter, Snake and Lagori, 10,000 levels each): no skipping
// ahead, stars only go up, unknown games/levels refused.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 43 — game level progress", () => {
  let server: TestServerHandle;
  const me = `part43-${Date.now().toString(36)}`;
  const http = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: me })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  // a second player for the newer games, so the shared rate-limit bucket isn't used up
  const httpB = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: `${me}-b` })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query("DELETE FROM game_level_progress WHERE user_id LIKE 'part43-%'").catch(() => {});
    await pool.query("DELETE FROM game_level_saves WHERE user_id LIKE 'part43-%'").catch(() => {});
  });

  it("starts at zero, levels must be finished in order, stars only go up", async () => {
    expect((await http("GET", "/games/bubbleshooter/levels")).j.progress).toMatchObject({ highestLevel: 0, totalStars: 0, maxLevel: 10000 });
    expect((await http("POST", "/games/bubbleshooter/levels/2/complete", { stars: 3 })).status).toBe(409);
    expect((await http("POST", "/games/bubbleshooter/levels/1/complete", { stars: 2, score: 900 })).j.progress).toMatchObject({ highestLevel: 1, stars: "2", totalStars: 2, bestScore: 900 });
    expect((await http("POST", "/games/bubbleshooter/levels/2/complete", { stars: 1 })).j.progress).toMatchObject({ highestLevel: 2, stars: "21", totalStars: 3 });
    // replaying level 1 with worse stars keeps the best; better stars upgrade
    expect((await http("POST", "/games/bubbleshooter/levels/1/complete", { stars: 1 })).j.progress.stars).toBe("21");
    expect((await http("POST", "/games/bubbleshooter/levels/1/complete", { stars: 3 })).j.progress).toMatchObject({ stars: "31", totalStars: 4, highestLevel: 2 });
  });

  it("snake has its own separate progress", async () => {
    expect((await http("GET", "/games/snake/levels")).j.progress).toMatchObject({ gameType: "snake", highestLevel: 0, maxLevel: 10000 });
    expect((await http("POST", "/games/snake/levels/2/complete", { stars: 3 })).status).toBe(409);
    expect((await http("POST", "/games/snake/levels/1/complete", { stars: 3, score: 125 })).j.progress).toMatchObject({ highestLevel: 1, stars: "3", totalStars: 3, bestScore: 125 });
    // bubble shooter progress is untouched
    expect((await http("GET", "/games/bubbleshooter/levels")).j.progress.highestLevel).toBe(2);
    expect((await http("POST", "/games/snake/levels/10001/complete", { stars: 1 })).status).toBe(400);
  });

  it("lagori has its own separate progress", async () => {
    expect((await http("GET", "/games/lagori/levels")).j.progress).toMatchObject({ gameType: "lagori", highestLevel: 0, maxLevel: 10000 });
    expect((await http("POST", "/games/lagori/levels/3/complete", { stars: 2 })).status).toBe(409);
    expect((await http("POST", "/games/lagori/levels/1/complete", { stars: 2, score: 375 })).j.progress).toMatchObject({ highestLevel: 1, stars: "2", bestScore: 375 });
    expect((await http("GET", "/games/snake/levels")).j.progress.highestLevel).toBe(1);
  });

  it("kancha has its own separate progress", async () => {
    expect((await http("GET", "/games/kancha/levels")).j.progress).toMatchObject({ gameType: "kancha", highestLevel: 0, maxLevel: 10000 });
    expect((await http("POST", "/games/kancha/levels/2/complete", { stars: 3 })).status).toBe(409);
    expect((await http("POST", "/games/kancha/levels/1/complete", { stars: 3, score: 950 })).j.progress).toMatchObject({ highestLevel: 1, stars: "3", bestScore: 950 });
    expect((await http("GET", "/games/lagori/levels")).j.progress.highestLevel).toBe(1);
  });

  it("gilli danda has its own separate progress", async () => {
    expect((await http("GET", "/games/gilli/levels")).j.progress).toMatchObject({ gameType: "gilli", highestLevel: 0, maxLevel: 10000 });
    expect((await http("POST", "/games/gilli/levels/2/complete", { stars: 3 })).status).toBe(409);
    expect((await http("POST", "/games/gilli/levels/1/complete", { stars: 2, score: 1200 })).j.progress).toMatchObject({ highestLevel: 1, stars: "2", bestScore: 1200 });
    expect((await http("GET", "/games/kancha/levels")).j.progress.highestLevel).toBe(1);
  });

  it("word chain has its own separate progress", async () => {
    expect((await http("GET", "/games/wordchain/levels")).j.progress).toMatchObject({ gameType: "wordchain", highestLevel: 0, maxLevel: 10000 });
    expect((await http("POST", "/games/wordchain/levels/2/complete", { stars: 3 })).status).toBe(409);
    expect((await http("POST", "/games/wordchain/levels/1/complete", { stars: 3, score: 1500 })).j.progress).toMatchObject({ highestLevel: 1, stars: "3", bestScore: 1500 });
    expect((await http("GET", "/games/gilli/levels")).j.progress.highestLevel).toBe(1);
  });

  it("tic tac toe has its own progress and save", async () => {
    expect((await httpB("GET", "/games/tictactoe/levels")).j.progress).toMatchObject({ gameType: "tictactoe", highestLevel: 0, maxLevel: 10000 });
    expect((await httpB("POST", "/games/tictactoe/levels/1/complete", { stars: 3, score: 1900 })).j.progress).toMatchObject({ highestLevel: 1, stars: "3" });
    expect((await httpB("PUT", "/games/tictactoe/levels/save", { level: 2, state: { board: Array(81).fill(0), kinds: Array(81).fill(0) } })).status).toBe(200);
    expect((await httpB("DELETE", "/games/tictactoe/levels/save")).status).toBe(200);
  });

  it("quiz battle has its own progress and save", async () => {
    expect((await httpB("GET", "/games/quiz/levels")).j.progress).toMatchObject({ gameType: "quiz", highestLevel: 0, maxLevel: 10000 });
    expect((await httpB("POST", "/games/quiz/levels/1/complete", { stars: 3, score: 1450 })).j.progress).toMatchObject({ highestLevel: 1, stars: "3", bestScore: 1450 });
    expect((await httpB("PUT", "/games/quiz/levels/save", { level: 2, state: { qi: 3, asked: 3, qs: [{ id: 123, d: 1, cat: "gk", order: [2, 0, 1, 3] }] } })).status).toBe(200);
    expect((await httpB("GET", "/games/quiz/levels/save")).j.save).toMatchObject({ level: 2 });
    expect((await httpB("DELETE", "/games/quiz/levels/save")).status).toBe(200);
  });

  it("emoji guess has its own progress and save", async () => {
    expect((await httpB("GET", "/games/emoji_guess/levels")).j.progress).toMatchObject({ gameType: "emoji_guess", highestLevel: 0, maxLevel: 10000 });
    expect((await httpB("POST", "/games/emoji_guess/levels/1/complete", { stars: 3, score: 1200 })).j.progress).toMatchObject({ highestLevel: 1, stars: "3", bestScore: 1200 });
    expect((await httpB("PUT", "/games/emoji_guess/levels/save", { level: 2, state: { pi: 1, ps: [{ id: 9, d: 1, cat: "kids", e: "🐶", a: "DOG", h: "", tiles: ["D", "O", "G", "E"] }], slots: [-1, -1, -1] } })).status).toBe(200);
    expect((await httpB("GET", "/games/emoji_guess/levels/save")).j.save).toMatchObject({ level: 2 });
    expect((await httpB("DELETE", "/games/emoji_guess/levels/save")).status).toBe(200);
  });

  it("bluff quiz has its own progress and save", async () => {
    expect((await httpB("GET", "/games/bluff/levels")).j.progress).toMatchObject({ gameType: "bluff", highestLevel: 0, maxLevel: 10000 });
    expect((await httpB("POST", "/games/bluff/levels/1/complete", { stars: 2, score: 800 })).j.progress).toMatchObject({ highestLevel: 1, stars: "2", bestScore: 800 });
    expect((await httpB("PUT", "/games/bluff/levels/save", { level: 2, state: { qi: 1, qs: [{ id: 5, d: 1, cat: "animals", q: "Q?", t: "T", f: ["a", "b", "c"], strange: true }], cards: [] } })).status).toBe(200);
    expect((await httpB("DELETE", "/games/bluff/levels/save")).status).toBe(200);
  });

  it("truth or dare has its own progress and save", async () => {
    expect((await httpB("GET", "/games/truthdare/levels")).j.progress).toMatchObject({ gameType: "truthdare", highestLevel: 0, maxLevel: 10000 });
    expect((await httpB("POST", "/games/truthdare/levels/1/complete", { stars: 3, score: 420 })).j.progress).toMatchObject({ highestLevel: 1, stars: "3", bestScore: 420 });
    expect((await httpB("PUT", "/games/truthdare/levels/save", { level: 2, state: { turn: 3, phase: "choose" } })).status).toBe(200);
    expect((await httpB("DELETE", "/games/truthdare/levels/save")).status).toBe(200);
  });

  it("ludo has its own progress and save", async () => {
    expect((await httpB("GET", "/games/ludo/levels")).j.progress).toMatchObject({ gameType: "ludo", highestLevel: 0, maxLevel: 10000 });
    expect((await httpB("POST", "/games/ludo/levels/1/complete", { stars: 2, score: 2400 })).j.progress).toMatchObject({ highestLevel: 1, stars: "2", bestScore: 2400 });
    expect((await httpB("PUT", "/games/ludo/levels/save", { level: 2, state: { players: [{ tokens: [3, -1] }] } })).status).toBe(200);
    expect((await httpB("GET", "/games/ludo/levels/save")).j.save).toMatchObject({ level: 2 });
    expect((await httpB("DELETE", "/games/ludo/levels/save")).status).toBe(200);
  });

  it("snakes & ladders: progress + a half-played level saved on the server", async () => {
    expect((await http("GET", "/games/snakesladders/levels")).j.progress).toMatchObject({ gameType: "snakesladders", highestLevel: 0, maxLevel: 10000 });
    expect((await http("GET", "/games/snakesladders/levels/save")).j.save).toBeNull();
    // can't save a level that is still locked
    expect((await http("PUT", "/games/snakesladders/levels/save", { level: 2, state: { pos: [5] } })).status).toBe(409);
    expect((await http("PUT", "/games/snakesladders/levels/save", { level: 1, state: { pos: [5, 9], turn: 3 } })).status).toBe(200);
    expect((await http("GET", "/games/snakesladders/levels/save")).j.save).toMatchObject({ level: 1, state: { pos: [5, 9], turn: 3 } });
    // a newer save replaces the old one
    expect((await http("PUT", "/games/snakesladders/levels/save", { level: 1, state: { pos: [40, 22], turn: 9 } })).status).toBe(200);
    expect((await http("GET", "/games/snakesladders/levels/save")).j.save.state).toEqual({ pos: [40, 22], turn: 9 });
    // bad saves are refused
    expect((await http("PUT", "/games/snakesladders/levels/save", { level: 1, state: [1, 2] })).status).toBe(400);
    expect((await http("PUT", "/games/snakesladders/levels/save", { level: 1, state: { big: "x".repeat(9000) } })).status).toBe(413);
    expect((await http("PUT", "/games/nosuchgame/levels/save", { level: 1, state: {} })).status).toBe(404);
    // other games have no save; clearing removes it
    expect((await http("GET", "/games/wordchain/levels/save")).j.save).toBeNull();
    expect((await http("DELETE", "/games/snakesladders/levels/save")).status).toBe(200);
    expect((await http("GET", "/games/snakesladders/levels/save")).j.save).toBeNull();
    expect((await http("POST", "/games/snakesladders/levels/1/complete", { stars: 2, score: 900 })).j.progress).toMatchObject({ highestLevel: 1, stars: "2" });
  });

  it("refuses bad input", async () => {
    expect((await http("POST", "/games/bubbleshooter/levels/0/complete", { stars: 1 })).status).toBe(400);
    expect((await http("POST", "/games/bubbleshooter/levels/10001/complete", { stars: 1 })).status).toBe(400);
    expect((await http("POST", "/games/bubbleshooter/levels/3/complete", { stars: 5 })).status).toBe(400);
    expect((await http("GET", "/games/chess/levels")).status).toBe(404);
    expect((await fetch(`${server.baseUrl}/games/bubbleshooter/levels`)).status).toBe(401);
  });
});
