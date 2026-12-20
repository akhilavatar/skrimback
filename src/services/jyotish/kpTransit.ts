// -----------------------------------------------------------------------------
// Jyotish Mitra round 29 — KP transits: when a planet moves into a new star
// lord or sub-lord.
//
// KP astrologers time events by the day a transiting planet enters the star
// and sub of the right significators. This lists every change of sign, star
// or sub-lord for one planet over a window, found by stepping forward and
// then halving the step to about a minute. Retrograde planets can enter the
// same sub twice; both entries are listed.
// -----------------------------------------------------------------------------
import { grahaPositions, norm360, siderealBodyLongitude, skyMoment, type GrahaId, type NodeType } from "./astro.js";
import { krishnamurtiAyanamshaDeg } from "./ayanamsha.js";
import { kpLords, type KpPoint } from "./kp.js";
import { jyotishRules, type JyotishRules } from "./ruleSettings.js";
import { registerCatalogEntries } from "./textCatalog.js";

registerCatalogEntries({ id: "kp", label: "KP system" }, [{ key: "kp.transit", label: "KP transits: entering a star and sub", hasTone: false }]);

const HOUR = 3_600_000;
/** Step per planet: well under the time it takes to cross the smallest sub (about 0.4°). */
const STEP: Record<GrahaId, number> = {
  moon: 0.25 * HOUR,
  sun: 4 * HOUR,
  mercury: 2 * HOUR,
  venus: 3 * HOUR,
  mars: 6 * HOUR,
  jupiter: 24 * HOUR,
  saturn: 24 * HOUR,
  rahu: 24 * HOUR,
  ketu: 24 * HOUR,
};
/** Longest window each planet may ask for, in days, to keep the work bounded. */
export const MAX_DAYS: Record<GrahaId, number> = { moon: 31, sun: 366, mercury: 120, venus: 180, mars: 366, jupiter: 3 * 366, saturn: 3 * 366, rahu: 3 * 366, ketu: 3 * 366 };

export interface KpTransitChange extends KpPoint {
  at: string;
  /** What changed at this moment. */
  changed: Array<"sign" | "star" | "sub">;
}

function kpLongitude(id: GrahaId, t: Date, nodeType: NodeType, rules: JyotishRules): number {
  const m = skyMoment(t);
  const shift = rules.kpAyanamsha === "krishnamurti" ? m.ayanamsha - krishnamurtiAyanamshaDeg(m.jdUt) : 0;
  const lahiri = id === "rahu" || id === "ketu" ? grahaPositions(t, nodeType).find((g) => g.id === id)!.longitude : siderealBodyLongitude(id, t);
  return norm360(lahiri + shift);
}

const same = (a: KpPoint, b: KpPoint) => a.signLord === b.signLord && a.starLord === b.starLord && a.subLord === b.subLord && Math.floor(a.longitude / 30) === Math.floor(b.longitude / 30);

/** Every sign, star or sub change of `id` from `from` for `days` days. */
export function kpTransits(id: GrahaId, from: Date, days: number, nodeType: NodeType = "mean", rules: JyotishRules = jyotishRules()): KpTransitChange[] {
  const span = Math.min(days, MAX_DAYS[id]) * 24 * HOUR;
  const end = from.getTime() + span;
  const at = (ms: number) => kpLords(kpLongitude(id, new Date(ms), nodeType, rules));
  const out: KpTransitChange[] = [];
  let t = from.getTime();
  let cur = at(t);
  while (t < end && out.length < 500) {
    const n = Math.min(end, t + STEP[id]);
    const next = at(n);
    if (!same(cur, next)) {
      let lo = t, hi = n;
      while (hi - lo > 60_000) {
        const mid = (lo + hi) / 2;
        if (same(cur, at(mid))) lo = mid;
        else hi = mid;
      }
      const p = at(hi);
      const changed: KpTransitChange["changed"] = [];
      if (Math.floor(p.longitude / 30) !== Math.floor(cur.longitude / 30)) changed.push("sign");
      if (p.starLord !== cur.starLord) changed.push("star");
      if (p.subLord !== cur.subLord) changed.push("sub");
      out.push({ ...p, at: new Date(hi).toISOString(), changed });
      cur = p;
      t = hi;
      continue;
    }
    cur = next;
    t = n;
  }
  return out;
}

/** The first moments in the window when `id` is in the star of `star` (and the sub of `sub`, if given). */
export function kpEntries(id: GrahaId, from: Date, days: number, star: GrahaId, sub: GrahaId | null, nodeType: NodeType = "mean", rules: JyotishRules = jyotishRules()) {
  const start = kpLords(kpLongitude(id, from, nodeType, rules));
  const hits = kpTransits(id, from, days, nodeType, rules).filter((c) =>
    sub === null ? c.starLord === star && c.changed.includes("star") : c.starLord === star && c.subLord === sub && (c.changed.includes("sub") || c.changed.includes("star")),
  );
  const already = start.starLord === star && (sub === null || start.subLord === sub);
  return { already, entries: hits };
}
