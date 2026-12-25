// -----------------------------------------------------------------------------
// PART 181 — Indus Seal Decoder round 4: the app asks which city notes it may
// show. Notes are drafts, so each note stays hidden on the live site
// until an archaeologist has checked it (INDUS_NOTES_CHECKED); test
// servers show the drafts too (INDUS_NOTES_SHOW_DRAFTS, default outside
// production).
// -----------------------------------------------------------------------------
import { beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { config } from "../src/config.js";

describe("Part 181 — Indus Seal Decoder notes setting", () => {
  let server: TestServerHandle;
  beforeAll(async () => { server = await getTestServer(); });

  it("needs a signed-in player", async () => {
    const r = await fetch(`${server.baseUrl}/games/indus/notes`);
    expect(r.status).toBe(401);
  });

  it("returns the checked notes and whether drafts show", async () => {
    const before = { ...config.gamesReward };
    config.gamesReward.indusNotesChecked = ["w1_story", "w1_h1"];
    config.gamesReward.indusNotesShowDrafts = false;
    try {
      const r = await fetch(`${server.baseUrl}/games/indus/notes`, { headers: { Authorization: `Bearer ${signAccessToken({ subject: `part181-${Date.now()}` })}` } });
      expect(r.status).toBe(200);
      const j = (await r.json()) as any;
      expect(j.checked).toEqual(["w1_story", "w1_h1"]);
      expect(j.showDrafts).toBe(false);
    } finally {
      config.gamesReward.indusNotesChecked = before.indusNotesChecked;
      config.gamesReward.indusNotesShowDrafts = before.indusNotesShowDrafts;
    }
  });

  it("shows drafts by default outside production", () => {
    expect(config.gamesReward.indusNotesShowDrafts).toBe(!config.isProduction);
  });
});
