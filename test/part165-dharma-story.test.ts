// -----------------------------------------------------------------------------
// PART 165 — Dharmakshetra round 7: the app asks which story scenes it may
// show. Story text is a draft, so each scene stays hidden on the live site
// until a Mahabharata scholar has checked it (DHARMA_STORY_CHECKED); test
// servers show the drafts too (DHARMA_STORY_SHOW_DRAFTS, default outside
// production).
// -----------------------------------------------------------------------------
import { beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { config } from "../src/config.js";

describe("Part 165 — Dharmakshetra story setting", () => {
  let server: TestServerHandle;
  beforeAll(async () => { server = await getTestServer(); });

  it("needs a signed-in player", async () => {
    const r = await fetch(`${server.baseUrl}/games/dharma/story`);
    expect(r.status).toBe(401);
  });

  it("returns the checked scenes and whether drafts show", async () => {
    const before = { ...config.gamesReward };
    config.gamesReward.dharmaStoryChecked = ["p1_school", "gita"];
    config.gamesReward.dharmaStoryShowDrafts = false;
    try {
      const r = await fetch(`${server.baseUrl}/games/dharma/story`, { headers: { Authorization: `Bearer ${signAccessToken({ subject: `part165-${Date.now()}` })}` } });
      expect(r.status).toBe(200);
      const j = (await r.json()) as any;
      expect(j.checked).toEqual(["p1_school", "gita"]);
      expect(j.showDrafts).toBe(false);
    } finally {
      config.gamesReward.dharmaStoryChecked = before.dharmaStoryChecked;
      config.gamesReward.dharmaStoryShowDrafts = before.dharmaStoryShowDrafts;
    }
  });

  it("shows drafts by default outside production", () => {
    expect(config.gamesReward.dharmaStoryShowDrafts).toBe(!config.isProduction);
  });
});
