// -----------------------------------------------------------------------------
// PART 144 — Creator round 4: creator-made games. Any account can make a
// game and upload a zip; the zip is checked strictly; nothing is public
// until review (round 6), so only the owner can see the game.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildZip } from "./helpers/zipBuilder.js";
import { readZip, ZipRejectedError, safeEntryPath } from "../src/services/creatorGames/zipReader.js";

const LIMITS = { maxFiles: 50, maxUnzippedBytes: 1024 * 1024 };
const HTML = "<!doctype html><title>Tap</title><script src='game.js'></script>";

describe("Part 144 — creator games: zip checks", () => {
  it("reads a normal game zip", () => {
    const files = readZip(buildZip([{ name: "index.html", data: HTML }, { name: "game.js", data: "console.log(1)", deflate: false }]), LIMITS);
    expect(files.map((f) => f.path).sort()).toEqual(["game.js", "index.html"]);
    expect(files.find((f) => f.path === "index.html")!.data.toString()).toBe(HTML);
  });
  it("flattens a single top folder that holds index.html", () => {
    const files = readZip(buildZip([{ name: "mygame/index.html", data: HTML }, { name: "mygame/js/a.js", data: "x" }, { name: "__MACOSX/._x", data: "junk" }]), LIMITS);
    expect(files.map((f) => f.path).sort()).toEqual(["index.html", "js/a.js"]);
  });
  it("refuses paths that leave the game folder", () => {
    expect(safeEntryPath("../evil.js")).toBeNull();
    expect(safeEntryPath("/etc/passwd")).toBeNull();
    expect(safeEntryPath("a\\b.js")).toBeNull();
    expect(safeEntryPath("C:/x.js")).toBeNull();
    expect(() => readZip(buildZip([{ name: "index.html", data: HTML }, { name: "a/../../x.js", data: "x" }]), LIMITS)).toThrow(ZipRejectedError);
  });
  it("refuses links inside the zip", () => {
    expect(() => readZip(buildZip([{ name: "index.html", data: HTML }, { name: "link", data: "/etc", unixMode: 0o120777, deflate: false }]), LIMITS)).toThrow(/Links/);
  });
  it("stops a file that unzips bigger than it claims", () => {
    const big = Buffer.alloc(200_000, 65);
    expect(() => readZip(buildZip([{ name: "index.html", data: big, claimUncompressed: 100 }]), LIMITS)).toThrow(ZipRejectedError);
  });
  it("caps the unzipped total and the file count", () => {
    expect(() => readZip(buildZip([{ name: "index.html", data: Buffer.alloc(2 * 1024 * 1024, 66) }]), LIMITS)).toThrow(/too big/);
    const many = Array.from({ length: 51 }, (_, i) => ({ name: `f${i}.js`, data: "x" }));
    expect(() => readZip(buildZip([{ name: "index.html", data: HTML }, ...many]), LIMITS)).toThrow(/at most/);
  });
  it("refuses something that isn't a zip", () => {
    expect(() => readZip(Buffer.from("hello, not a zip at all"), LIMITS)).toThrow(ZipRejectedError);
  });
});

describe("Part 144 — creator games: make and upload", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [owner, other] = ["owner", "other"].map((n) => `p144-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const upload = async (gameId: string, u: string, zip: Buffer) => {
    const r = await fetch(`${server.baseUrl}/creator-games/${gameId}/versions`, { method: "POST", headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/zip" }, body: zip });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query("DELETE FROM creator_games WHERE owner_user_id LIKE 'p144-%'"); });

  it("any account makes a game, uploads a version, and only the owner sees it", async () => {
    const made = await http("POST", "/creator-games", owner, { title: "Tap Tap", description: "Tap fast", category: "classic", orientation: "portrait" });
    expect(made.status).toBe(201);
    expect(made.j.game).toMatchObject({ title: "Tap Tap", status: "draft", isOwner: true, playUrl: null });
    const id = made.j.game.gameId;

    const up = await upload(id, owner, buildZip([{ name: "index.html", data: HTML }, { name: "game.js", data: "1" }]));
    expect(up.status).toBe(201);
    expect(up.j.version).toMatchObject({ versionNumber: 1, status: "in_review", fileCount: 2 });
    expect(up.j.version.playUrl).toContain(`${id}/`);

    const mine = await http("GET", "/creator-games/mine", owner);
    expect(mine.j.games[0]).toMatchObject({ gameId: id, status: "in_review" });
    expect(mine.j.games[0].versions).toHaveLength(1);

    expect((await http("GET", `/creator-games/${id}`, other)).status).toBe(404);
    expect((await http("GET", `/creator-games/${id}`, owner)).j.game.status).toBe("in_review");
    expect((await upload(id, other, buildZip([{ name: "index.html", data: HTML }]))).status).toBe(404);
    expect((await http("PATCH", `/creator-games/${id}`, other, { title: "Mine now" })).status).toBe(404);
    expect((await http("PATCH", `/creator-games/${id}`, owner, { title: "Tap Tap 2" })).j.game.title).toBe("Tap Tap 2");
  });

  it("a newer upload replaces one still waiting for review", async () => {
    const id = (await http("POST", "/creator-games", owner, { title: "Again" })).j.game.gameId;
    await upload(id, owner, buildZip([{ name: "index.html", data: HTML }]));
    const second = await upload(id, owner, buildZip([{ name: "index.html", data: HTML + "<!-- v2 -->" }]));
    expect(second.j.version.versionNumber).toBe(2);
    const versions = (await http("GET", `/creator-games/${id}`, owner)).j.game.versions;
    expect(versions.map((v: any) => v.status)).toEqual(["in_review", "superseded"]);
  });

  it("says clearly what's wrong with a bad zip", async () => {
    const id = (await http("POST", "/creator-games", owner, { title: "Bad" })).j.game.gameId;
    const noIndex = await upload(id, owner, buildZip([{ name: "main.html", data: HTML }]));
    expect(noIndex.status).toBe(400);
    expect(noIndex.j.error).toContain("index.html");
    const exe = await upload(id, owner, buildZip([{ name: "index.html", data: HTML }, { name: "virus.exe", data: "MZ" }]));
    expect(exe.status).toBe(400);
    expect(exe.j.error).toContain("virus.exe");
    expect((await upload(id, owner, Buffer.from("nope"))).status).toBe(400);
  });

  it("deletes a game", async () => {
    const id = (await http("POST", "/creator-games", owner, { title: "Gone" })).j.game.gameId;
    expect((await http("DELETE", `/creator-games/${id}`, other)).status).toBe(404);
    expect((await http("DELETE", `/creator-games/${id}`, owner)).status).toBe(200);
    expect((await http("GET", `/creator-games/${id}`, owner)).status).toBe(404);
  });
});

describe("Part 144 — creator games: size limits (round 9)", () => {
  it("takes zips up to 50 MB and 120 MB unzipped by default", async () => {
    const { config } = await import("../src/config.js");
    expect(config.creatorGames.maxZipBytes).toBe(50 * 1024 * 1024);
    expect(config.creatorGames.maxUnzippedBytes).toBe(120 * 1024 * 1024);
  });
});
