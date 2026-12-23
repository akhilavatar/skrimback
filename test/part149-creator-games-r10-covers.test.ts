// -----------------------------------------------------------------------------
// PART 149 — Creator round 10: game covers. cover.png / cover.jpg at the top
// of a game's zip becomes its picture once that version is live; it goes
// through the automatic check like any picture. Without one, coverUrl is
// null and the app draws a coloured card.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildZip } from "./helpers/zipBuilder.js";

describe("Part 149 — creator games: covers from the zip", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const owner = `p149-owner-${stamp}`;
  const other = `p149-other-${stamp}`;
  const picture = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(4096, 3)]);
  const INDEX = { name: "index.html", data: "<!doctype html><p>Cover test</p>" };
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const makeAndUpload = async (title: string, files: { name: string; data: string | Buffer }[]) => {
    const gameId = (await http("POST", "/creator-games", owner, { title })).j.game.gameId as string;
    const r = await fetch(`${server.baseUrl}/creator-games/${gameId}/versions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${signAccessToken({ subject: owner })}`, "Content-Type": "application/zip" },
      body: buildZip(files),
    });
    return { gameId, status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    process.env.CREATOR_GAMES_AUTO_CHECK = "on";
    process.env.CREATOR_GAMES_PHOTO_CHECK = "test";
  });
  afterAll(async () => {
    process.env.CREATOR_GAMES_AUTO_CHECK = "off";
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'p149-%'");
    await pool.query("DELETE FROM creator_games WHERE owner_user_id LIKE 'p149-%'");
  });

  it("uses cover.png from the top of the zip as the game's picture", async () => {
    const up = await makeAndUpload("Covered Game", [INDEX, { name: "cover.png", data: picture }]);
    expect(up.status).toBe(201);
    expect(up.j.version.coverUrl).toMatch(/\/cover\.png$/);
    const page = await http("GET", `/creator-games/${up.gameId}`, other);
    expect(page.j.game.coverUrl).toBe(up.j.version.coverUrl);
    const list = await http("GET", "/creator-games?sort=new&limit=50", other);
    expect(list.j.games.find((g: any) => g.gameId === up.gameId)?.coverUrl).toBe(up.j.version.coverUrl);
    // The file is served like the game's other files.
    expect((await fetch(`${server.baseUrl}${up.j.version.coverUrl}`)).status).toBe(200);
  });

  it("has no cover without one at the top (a cover in a folder doesn't count)", async () => {
    const up = await makeAndUpload("Plain Game", [INDEX, { name: "art/cover.png", data: picture }]);
    expect(up.j.version.coverUrl).toBeNull();
    expect((await http("GET", `/creator-games/${up.gameId}`, other)).j.game.coverUrl).toBeNull();
  });

  it("a cover never lets a bad picture through: the upload is still blocked", async () => {
    const up = await makeAndUpload("Bad Cover", [INDEX, { name: "cover.png", data: picture }, { name: "nsfw-test.png", data: picture }]);
    expect(up.status).toBe(400);
  });
});
