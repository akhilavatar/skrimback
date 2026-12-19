// -----------------------------------------------------------------------------
// Jyotish Mitra round 13 — Prashna (horary): a chart for the moment a
// question is asked, at the asker's place.
//
// A first, classical reading:
//   - the Lagna lord (the asker) and the lord of the question's house
//     (7th for marriage, 10th for a job, 6th for health, 2nd for a lost
//     thing, and so on): together, aspecting each other or in each other's
//     sign is a "yes" sign
//   - the Moon: waxing and not in the 6th, 8th or 12th is a "yes" sign
//   - benefics in the Lagna or Kendras help; a malefic in the 8th or in the
//     question's house weighs against
// It leans yes, mixed or no, with the reasons. Prashna rules differ widely;
// this is for the astrologer to confirm and refine.
// -----------------------------------------------------------------------------
import type { GrahaId } from "./astro.js";
import { buildChart, type BirthChart } from "./chartService.js";
import { aspectHouses, SIGN_LORD } from "./dignity.js";
import { registerCatalogEntries } from "./textCatalog.js";

export const PRASHNA_TOPICS: Record<string, { house: number; label: string }> = {
  marriage: { house: 7, label: "Marriage or a relationship" },
  job: { house: 10, label: "Job or career" },
  health: { house: 6, label: "Health or recovery" },
  money: { house: 11, label: "Money or a gain" },
  lost: { house: 2, label: "Something lost" },
  travel: { house: 9, label: "A journey" },
  property: { house: 4, label: "Home or property" },
  education: { house: 5, label: "Studies or an exam" },
  legal: { house: 6, label: "A dispute or case" },
  general: { house: 11, label: "Will my wish come true?" },
};

registerCatalogEntries({ id: "prashna", label: "Prashna (question chart)" }, [
  { key: "prashna.intro", label: "How a Prashna is read", hasTone: false },
  { key: "prashna.yes", label: "Prashna leans yes", hasTone: false },
  { key: "prashna.mixed", label: "Prashna is mixed", hasTone: false },
  { key: "prashna.no", label: "Prashna leans no", hasTone: false },
  ...Object.keys(PRASHNA_TOPICS).map((k) => ({ key: `prashna.topic.${k}`, label: `Prashna about ${PRASHNA_TOPICS[k].label.toLowerCase()}`, hasTone: false })),
]);

const MALEFICS = new Set<GrahaId>(["sun", "mars", "saturn", "rahu", "ketu"]);
const BENEFICS = new Set<GrahaId>(["jupiter", "venus", "mercury"]);

export interface PrashnaResult {
  topic: string;
  askedAt: string;
  chart: BirthChart;
  lean: "yes" | "mixed" | "no";
  points: number;
  reasons: Array<{ text: string; good: boolean }>;
}

export function prashna(topic: string, at: Date, place: { latitude: number; longitude: number }): PrashnaResult | null {
  const t = PRASHNA_TOPICS[topic];
  if (!t) return null;
  const iso = at.toISOString();
  const r = buildChart({ date: iso.slice(0, 10), time: iso.slice(11, 19), timeAccuracy: "exact", latitude: place.latitude, longitude: place.longitude, utcOffsetMinutes: 0, nodeType: "mean" });
  if (!r.ok || !r.chart.lagna) return null;
  const c = r.chart;
  const g = (id: GrahaId) => c.grahas.find((x) => x.id === id)!;
  const lagnaLord = SIGN_LORD[c.lagna!.rashi] as GrahaId;
  const qSign = ((c.lagna!.rashi - 1 + t.house - 1) % 12) + 1;
  const qLord = SIGN_LORD[qSign] as GrahaId;
  const reasons: PrashnaResult["reasons"] = [];
  let points = 0;

  const a = g(lagnaLord);
  const b = g(qLord);
  const aspects = (from: GrahaId, toSign: number) => aspectHouses(from).some((n) => ((g(from).rashi - 1 + n - 1) % 12) + 1 === toSign);
  if (lagnaLord === qLord) {
    points += 2;
    reasons.push({ text: "The same planet rules you and the matter asked about.", good: true });
  } else if (a.rashi === b.rashi) {
    points += 2;
    reasons.push({ text: "Your Lagna lord and the matter's lord sit together.", good: true });
  } else if (aspects(lagnaLord, b.rashi) || aspects(qLord, a.rashi)) {
    points += 1;
    reasons.push({ text: "Your Lagna lord and the matter's lord aspect each other.", good: true });
  } else if (SIGN_LORD[a.rashi] === qLord && SIGN_LORD[b.rashi] === lagnaLord) {
    points += 2;
    reasons.push({ text: "Your Lagna lord and the matter's lord are in each other's signs.", good: true });
  } else {
    points -= 1;
    reasons.push({ text: "Your Lagna lord and the matter's lord don't meet.", good: false });
  }

  const moon = g("moon");
  const sun = g("sun");
  const waxing = ((moon.longitude - sun.longitude + 360) % 360) < 180;
  if (waxing && ![6, 8, 12].includes(moon.house)) {
    points += 1;
    reasons.push({ text: "The Moon is waxing and well placed.", good: true });
  } else if ([6, 8, 12].includes(moon.house)) {
    points -= 1;
    reasons.push({ text: `The Moon is in the ${moon.house}th house.`, good: false });
  }

  const kendraBenefics = c.grahas.filter((x) => BENEFICS.has(x.id) && [1, 4, 7, 10].includes(x.house));
  if (kendraBenefics.length) {
    points += 1;
    reasons.push({ text: `${kendraBenefics.map((x) => x.english).join(" and ")} in a Kendra help.`, good: true });
  }
  const eighth = c.grahas.filter((x) => MALEFICS.has(x.id) && x.house === 8);
  if (eighth.length) {
    points -= 1;
    reasons.push({ text: `${eighth.map((x) => x.english).join(" and ")} in the 8th house weigh against.`, good: false });
  }
  const inQ = c.grahas.filter((x) => MALEFICS.has(x.id) && x.house === t.house && x.id !== qLord);
  if (inQ.length) {
    points -= 1;
    reasons.push({ text: `${inQ.map((x) => x.english).join(" and ")} in the matter's house bring delays.`, good: false });
  }
  if (a.retrograde || b.retrograde) reasons.push({ text: "A key planet is retrograde: things may come back round or take longer.", good: false });

  return { topic, askedAt: iso, chart: c, lean: points >= 2 ? "yes" : points <= -1 ? "no" : "mixed", points, reasons };
}
