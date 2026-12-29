// -----------------------------------------------------------------------------
// PART 183 — Chandrayaan Rover Run: the app asks which Moon notes it may
// show. Notes are drafts, so each note stays hidden on the live site
// until someone who knows spaceflight has checked it (SPACE_NOTES_CHECKED); test
// servers show the drafts too (SPACE_NOTES_SHOW_DRAFTS, default outside
// production).
// -----------------------------------------------------------------------------
import { beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { config } from "../src/config.js";

describe("Part 183 — space notes setting (Chandrayaan Rover Run)", () => {
  let server: TestServerHandle;
  beforeAll(async () => { server = await getTestServer(); });

  it("needs a signed-in player", async () => {
    const r = await fetch(`${server.baseUrl}/games/space/notes`);
    expect(r.status).toBe(401);
  });

  it("returns the checked notes and whether drafts show", async () => {
    const before = { ...config.gamesReward };
    config.gamesReward.spaceNotesChecked = ["w1_story", "w1_h1"];
    config.gamesReward.spaceNotesShowDrafts = false;
    try {
      const r = await fetch(`${server.baseUrl}/games/space/notes`, { headers: { Authorization: `Bearer ${signAccessToken({ subject: `part181-${Date.now()}` })}` } });
      expect(r.status).toBe(200);
      const j = (await r.json()) as any;
      expect(j.checked).toEqual(["w1_story", "w1_h1"]);
      expect(j.showDrafts).toBe(false);
    } finally {
      config.gamesReward.spaceNotesChecked = before.spaceNotesChecked;
      config.gamesReward.spaceNotesShowDrafts = before.spaceNotesShowDrafts;
    }
  });

  it("shows drafts by default outside production", () => {
    expect(config.gamesReward.spaceNotesShowDrafts).toBe(!config.isProduction);
  });
});
