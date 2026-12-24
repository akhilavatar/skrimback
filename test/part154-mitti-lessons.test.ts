// -----------------------------------------------------------------------------
// PART 154 — Mitti round 8: the app asks which Kheti Pathshala lessons it may
// show. Lessons are farming advice, so each stays hidden on the live site
// until an agriculture expert has checked it (MITTI_LESSONS_CHECKED); test
// servers show the drafts too (MITTI_LESSONS_SHOW_DRAFTS, default outside
// production).
// -----------------------------------------------------------------------------
import { beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { config } from "../src/config.js";

describe("Part 154 — Mitti lessons setting", () => {
  let server: TestServerHandle;
  beforeAll(async () => { server = await getTestServer(); });

  it("needs a signed-in player", async () => {
    const r = await fetch(`${server.baseUrl}/games/mitti/lessons`);
    expect(r.status).toBe(401);
  });

  it("returns the checked lessons and whether drafts show", async () => {
    const before = { ...config.gamesReward };
    config.gamesReward.mittiLessonsChecked = ["mulch", "compost"];
    config.gamesReward.mittiLessonsShowDrafts = false;
    try {
      const r = await fetch(`${server.baseUrl}/games/mitti/lessons`, { headers: { Authorization: `Bearer ${signAccessToken({ subject: `part154-${Date.now()}` })}` } });
      expect(r.status).toBe(200);
      const j = (await r.json()) as any;
      expect(j.checked).toEqual(["mulch", "compost"]);
      expect(j.showDrafts).toBe(false);
    } finally {
      config.gamesReward.mittiLessonsChecked = before.mittiLessonsChecked;
      config.gamesReward.mittiLessonsShowDrafts = before.mittiLessonsShowDrafts;
    }
  });

  it("shows drafts by default outside production", () => {
    expect(config.gamesReward.mittiLessonsShowDrafts).toBe(!config.isProduction);
  });
});
