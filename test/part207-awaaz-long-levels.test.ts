// -----------------------------------------------------------------------------
// Awaaz Uchhal long levels (improvement round 3, December 2026): levels now
// take 3 to 5 minutes with voice, with pauses and rest spots, so the game's
// score sessions last 30 minutes instead of the usual 10. Other games keep 10.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import { sessionTtlFor } from "../src/services/gamesService.js";
import { config } from "../src/config.js";

describe("Awaaz Uchhal long levels — session time", () => {
  it("Awaaz Uchhal sessions last at least 30 minutes by default; other games keep the usual time", () => {
    for (const t of ["awaaz_voice", "awaaz_touch", "awaaz_daily"]) {
      expect(sessionTtlFor(t)).toBe(Math.max(config.gamesSessionTtlSeconds, config.gamesAwaazSessionTtlSeconds));
      expect(sessionTtlFor(t)).toBeGreaterThanOrEqual(1800);
    }
    expect(sessionTtlFor("snake")).toBe(config.gamesSessionTtlSeconds);
    expect(sessionTtlFor("vanara_play")).toBe(config.gamesSessionTtlSeconds);
  });
});
