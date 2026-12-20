// -----------------------------------------------------------------------------
// Jyotish Mitra round 24 — a Nadi-style reading.
//
// LABEL: this is a reading in the style of the Nadi texts (Bhrigu Nandi
// Nadi way of linking planets by sign). It is NOT a palm-leaf (Nadi leaf)
// reading and the app must never say it is.
//
// How it works:
//   - each planet stands for people and matters (its karakatva): Jupiter the
//     native (for a man), Venus the wife and comforts, Mars the husband,
//     brothers and land, Saturn work, the Moon the mother, the Sun the father,
//     Mercury learning and friends, Rahu foreign things, Ketu detachment
//   - two planets are linked when they sit in the same sign, in trine (5th
//     or 9th from each other), opposite (7th), or one sign apart (the 2nd
//     sign is "in front", the 12th "behind")
//   - a retrograde planet also acts from the sign behind it
//   - the running year: Jupiter's sign today links to natal planets the
//     same ways, which shows what the year brings forward
// Every link has a text key (nadi.<a>.<b>.<link>) for the astrologer to
// write. Round 30 adds starter drafts for these keys (starterService.ts);
// users see a text only after the astrologer approves it.
// -----------------------------------------------------------------------------
import { GRAHA_ORDER, siderealBodyLongitude, type GrahaId } from "./astro.js";
import type { BirthChart } from "./chartService.js";
import { registerCatalogEntries } from "./textCatalog.js";

export const NADI_LINKS = ["together", "trine", "opposite", "front", "behind"] as const;
export type NadiLink = (typeof NADI_LINKS)[number];

export const NADI_KARAKA: Record<GrahaId, string> = {
  sun: "Father, soul, government",
  moon: "Mother, mind, travel",
  mars: "Husband, brothers, land, courage",
  mercury: "Learning, friends, trade",
  jupiter: "The native (for a man), children, wisdom",
  venus: "Wife, comforts, vehicles, the native (for a woman)",
  saturn: "Work, servants, long life",
  rahu: "Foreign things, sudden events",
  ketu: "Detachment, spiritual matters",
};

const PAIRS: Array<[GrahaId, GrahaId]> = GRAHA_ORDER.flatMap((a, i) => GRAHA_ORDER.slice(i + 1).map((b) => [a, b] as [GrahaId, GrahaId]));

registerCatalogEntries({ id: "nadi", label: "Nadi-style reading" }, [
  { key: "nadi.intro", label: "Nadi-style reading: what it is (not a palm-leaf reading)", hasTone: false },
  ...GRAHA_ORDER.map((g) => ({ key: `nadi.karaka.${g}`, label: `Nadi-style: what ${g} stands for`, hasTone: false })),
  ...PAIRS.flatMap(([a, b]) => NADI_LINKS.map((l) => ({ key: `nadi.${a}.${b}.${l}`, label: `Nadi-style: ${a} and ${b}, ${l}`, hasTone: true }))),
  ...GRAHA_ORDER.map((g) => ({ key: `nadi.year.jupiter.${g}`, label: `Nadi-style year: Jupiter now linked to natal ${g}`, hasTone: true })),
]);

/** How sign b sits from sign a (both 1–12), or null when not linked. */
export function linkBetween(a: number, b: number): NadiLink | null {
  const d = ((b - a + 12) % 12) + 1;
  if (d === 1) return "together";
  if (d === 5 || d === 9) return "trine";
  if (d === 7) return "opposite";
  if (d === 2) return "front";
  if (d === 12) return "behind";
  return null;
}

export interface NadiCombination {
  a: GrahaId;
  b: GrahaId;
  link: NadiLink;
  /** True when the link only exists because a retrograde planet also acts from the sign behind. */
  viaRetrograde: boolean;
  key: string;
}

export interface NadiReading {
  combinations: NadiCombination[];
  /** Jupiter's sign today and the natal planets it links to. */
  year: { jupiterSign: number; links: Array<{ planet: GrahaId; link: NadiLink; key: string }> };
  karakas: Array<{ planet: GrahaId; stands: string; key: string }>;
  keys: string[];
}

export function nadiReading(chart: BirthChart, now = new Date()): NadiReading {
  const g = Object.fromEntries(chart.grahas.map((x) => [x.id, x])) as Record<GrahaId, BirthChart["grahas"][number]>;
  // Signs a planet acts from: its own, and (retrograde, not the nodes) the one behind.
  const signs = (p: GrahaId): Array<{ sign: number; viaRetrograde: boolean }> => {
    const out = [{ sign: g[p].rashi, viaRetrograde: false }];
    if (g[p].retrograde && p !== "rahu" && p !== "ketu") out.push({ sign: ((g[p].rashi + 10) % 12) + 1, viaRetrograde: true });
    return out;
  };
  const combinations: NadiCombination[] = [];
  for (const [a, b] of PAIRS) {
    if (a === "rahu" && b === "ketu") continue; // always opposite
    let found: NadiCombination | null = null;
    for (const sa of signs(a)) {
      for (const sb of signs(b)) {
        const link = linkBetween(sa.sign, sb.sign);
        if (!link) continue;
        const via = sa.viaRetrograde || sb.viaRetrograde;
        if (!found || (found.viaRetrograde && !via)) found = { a, b, link, viaRetrograde: via, key: `nadi.${a}.${b}.${link}` };
      }
    }
    if (found) combinations.push(found);
  }
  const jupiterSign = Math.floor(siderealBodyLongitude("jupiter", now) / 30) + 1;
  const year = {
    jupiterSign,
    links: GRAHA_ORDER.flatMap((p) => {
      const link = linkBetween(jupiterSign, g[p].rashi);
      return link ? [{ planet: p, link, key: `nadi.year.jupiter.${p}` }] : [];
    }),
  };
  const karakas = GRAHA_ORDER.map((p) => ({ planet: p, stands: NADI_KARAKA[p], key: `nadi.karaka.${p}` }));
  const keys = ["nadi.intro", ...karakas.map((k) => k.key), ...combinations.map((c) => c.key), ...year.links.map((l) => l.key)];
  return { combinations, year, karakas, keys };
}
