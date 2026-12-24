// -----------------------------------------------------------------------------
// PART 161 — Vanik rounds 11 to 19: games with friends on every region. The
// server's copy of the rules knows all 10 regions and their 34 goods, a room
// can be made on any of them, and a game of bots plays to the end on each.
// -----------------------------------------------------------------------------
import { describe, expect, it } from "vitest";
import { partyScenario } from "../src/services/vanikPartyService.js";
import { newGame } from "../src/services/vanikParty/engine/sim.js";
import { playBots } from "../src/services/vanikParty/engine/bot.js";
import { REGIONS, regionsBuilt } from "../src/services/vanikParty/engine/regions.js";
import { ALL_GOODS, GOODS } from "../src/services/vanikParty/engine/goods.js";

describe("Part 161 — Vanik regions for friends' games", () => {
  it("knows all 10 regions, each with 4 goods the rules have", () => {
    expect(regionsBuilt()).toBe(10);
    for (const r of REGIONS) {
      expect(r.goods).toHaveLength(4);
      for (const g of r.goods) expect(GOODS[g]).toBeTruthy();
    }
    expect(ALL_GOODS.length).toBe(34);
  });

  it("a game of two friends and two bots plays to the end on a map of every region", () => {
    for (const r of REGIONS) for (const m of [1, 6, 10]) {
      const def = partyScenario(r.id, m, ["Asha", "Ravi"], 2, 1234 + r.id * 10 + m);
      expect(def.region).toBe(r.id);
      for (const t of def.towns) for (const g of t.makes) expect(r.goods).toContain(g);
      // let a fair bot play the two friends' seats too, so the game runs to its end
      const g0 = newGame(def);
      for (const p of g0.players) if (!p.bot) p.bot = { style: "guild", level: "medium" };
      const s = playBots(g0);
      expect(s.over).toBe(true);
    }
  });
});
