// -----------------------------------------------------------------------------
// PART 251 — sidebar NEW badges: the sections a person has already opened are
// kept in their app settings (prefs.newBadgesSeen), so NEW hides on every
// device. Schema-only checks; the save itself is the existing
// PATCH /users/me/settings merge.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import { appPrefsSchema } from "../src/services/accountSettingsService.js";

describe("Part 251 — NEW badges seen", () => {
  it("keeps a short list of section ids", () => {
    const r = appPrefsSchema.safeParse({ newBadgesSeen: ["orbit", "vibes", "jyotish", "rail"] });
    expect(r.success).toBe(true);
    expect(r.success && r.data.newBadgesSeen).toEqual(["orbit", "vibes", "jyotish", "rail"]);
  });

  it("refuses odd ids and over-long lists", () => {
    expect(appPrefsSchema.safeParse({ newBadgesSeen: ["Orbit Page!"] }).success).toBe(false);
    expect(appPrefsSchema.safeParse({ newBadgesSeen: ["x".repeat(41)] }).success).toBe(false);
    expect(appPrefsSchema.safeParse({ newBadgesSeen: Array.from({ length: 51 }, (_, i) => `s${i}`) }).success).toBe(false);
  });
});
