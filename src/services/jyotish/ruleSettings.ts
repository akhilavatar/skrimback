// -----------------------------------------------------------------------------
// Jyotish Mitra round 26 — rule settings where the books and schools differ.
//
// Each rule has a default (the one we think suits most users) and the other
// choices. They are server-wide settings read from environment variables, so
// the astrologer can switch a rule without a code change:
//
//   JYOTISH_RULE_KP_AYANAMSHA        krishnamurti (default) | lahiri
//   JYOTISH_RULE_SUN_MIN_RUPAS       6.5 (default, BPHS) | 5
//   JYOTISH_RULE_ABDA_MASA           srishti (default, BPHS day count) | kali
//   JYOTISH_RULE_MERCURY             joined (default: malefic when with a malefic) | benefic
//   JYOTISH_RULE_GAJAKESARI          bphs (default) | moon_kendra
//   JYOTISH_RULE_KEMADRUMA           bphs (default) | moon_kendra
//   JYOTISH_RULE_VIPARITA            bphs (default) | other_dusthana
//   JYOTISH_RULE_MANGLIK             popular (default) | bphs | weighted
//   JYOTISH_RULE_CHAR_CO_LORDS       nodes (default) | mars_saturn
//   JYOTISH_RULE_PURNIMANTA_ADHIKA   keep (default) | shift
//   JYOTISH_RULE_CHARA_KARAKAS       7 (default) | 8
//   JYOTISH_RULE_SUNRISE             visible (default) | centre      (round 28)
//   JYOTISH_RULE_NAGA_PANCHAMI       advance (default) | plain       (round 28)
//   JYOTISH_RULE_PLANET_MODEL        modern (default) | surya_siddhanta (round 29)
//   JYOTISH_RULE_YUDDHA              on (default) | off              (round 29)
//
// An unknown value falls back to the default. GET /jyotish/rules shows the
// rules in use, so the app and the astrologer can see them.
// -----------------------------------------------------------------------------
import type { GrahaId } from "./astro.js";
import type { BirthChart } from "./chartService.js";

export interface RuleDef<V extends string = string> {
  id: string;
  env: string;
  label: string;
  choices: Array<{ value: V; label: string }>;
  default: V;
}

export const RULE_DEFS = [
  {
    id: "kpAyanamsha",
    env: "JYOTISH_RULE_KP_AYANAMSHA",
    label: "Ayanamsha for the KP chart",
    choices: [
      { value: "krishnamurti", label: "Krishnamurti (KP Readers): about 6 minutes less than Lahiri" },
      { value: "lahiri", label: "Lahiri, the same as the main chart" },
    ],
    default: "krishnamurti",
  },
  {
    id: "sunMinRupas",
    env: "JYOTISH_RULE_SUN_MIN_RUPAS",
    label: "Shadbala the Sun needs to count as strong",
    choices: [
      { value: "6.5", label: "6.5 rupas (BPHS)" },
      { value: "5", label: "5 rupas (some modern tables)" },
    ],
    default: "6.5",
  },
  {
    id: "abdaMasa",
    env: "JYOTISH_RULE_ABDA_MASA",
    label: "Day count for the year and month lords in Shadbala",
    choices: [
      { value: "srishti", label: "Count from creation, as in the BPHS worked example" },
      { value: "kali", label: "Count from the start of Kali Yuga" },
    ],
    default: "srishti",
  },
  {
    id: "mercury",
    env: "JYOTISH_RULE_MERCURY",
    label: "Mercury as benefic or malefic",
    choices: [
      { value: "joined", label: "Malefic when in the same sign as a malefic (BPHS), benefic otherwise" },
      { value: "benefic", label: "Always benefic" },
    ],
    default: "joined",
  },
  {
    id: "gajakesari",
    env: "JYOTISH_RULE_GAJAKESARI",
    label: "Gajakesari Yoga",
    choices: [
      { value: "bphs", label: "Jupiter in a kendra from the Lagna or the Moon, with a benefic joining or aspecting it, not debilitated, combust or in an enemy sign (BPHS)" },
      { value: "moon_kendra", label: "Jupiter in a kendra from the Moon, nothing more (popular)" },
    ],
    default: "bphs",
  },
  {
    id: "kemadruma",
    env: "JYOTISH_RULE_KEMADRUMA",
    label: "What cancels Kemadruma Yoga",
    choices: [
      { value: "bphs", label: "Any planet (not the Sun) in a kendra from the Lagna (BPHS)" },
      { value: "moon_kendra", label: "Only the Moon itself in a kendra from the Lagna" },
    ],
    default: "bphs",
  },
  {
    id: "viparita",
    env: "JYOTISH_RULE_VIPARITA",
    label: "Viparita Raja Yoga (Harsha, Sarala, Vimala)",
    choices: [
      { value: "bphs", label: "Lord of 6, 8 or 12 in any of 6, 8 or 12, its own house included; Harsha and Vimala need a malefic link" },
      { value: "other_dusthana", label: "Lord of 6, 8 or 12 in another of those houses, no other condition" },
    ],
    default: "bphs",
  },
  {
    id: "manglik",
    env: "JYOTISH_RULE_MANGLIK",
    label: "Manglik (Mars) dosha",
    choices: [
      { value: "popular", label: "Mars in 1, 2, 4, 7, 8 or 12 from the Lagna, Moon or Venus (what most families use)" },
      { value: "bphs", label: "Mars in 1, 4, 7, 8 or 12 from the Lagna only, cancelled by any benefic joining or aspecting Mars (BPHS)" },
      { value: "weighted", label: "Weighted: Moon 100%, Venus 50%, Lagna 25%, with the longer list of cancellations (Astro Secrets and KP)" },
    ],
    default: "popular",
  },
  {
    id: "charCoLords",
    env: "JYOTISH_RULE_CHAR_CO_LORDS",
    label: "Lords of Scorpio and Aquarius in Char Dasha",
    choices: [
      { value: "nodes", label: "Ketu with Mars for Scorpio, Rahu with Saturn for Aquarius, the stronger one counts (BPHS)" },
      { value: "mars_saturn", label: "Mars and Saturn only" },
    ],
    default: "nodes",
  },
  {
    id: "purnimantaAdhika",
    env: "JYOTISH_RULE_PURNIMANTA_ADHIKA",
    label: "Purnimanta month name in an Adhika month",
    choices: [
      { value: "keep", label: "Keep the Adhika month's name in its dark half (Calendrical Calculations)" },
      { value: "shift", label: "Move to the next month's name in every dark half" },
    ],
    default: "keep",
  },
  {
    id: "charaKarakas",
    env: "JYOTISH_RULE_CHARA_KARAKAS",
    label: "Number of Chara Karakas",
    choices: [
      { value: "7", label: "Seven planets (Sun to Saturn)" },
      { value: "8", label: "Eight, with Rahu counted backward from the end of its sign" },
    ],
    default: "7",
  },
  {
    id: "sunrise",
    env: "JYOTISH_RULE_SUNRISE",
    label: "Sunrise and sunset (round 28)",
    choices: [
      { value: "visible", label: "When the Sun's upper edge touches the horizon, with the air's bending of light, as most printed Panchangs do" },
      { value: "centre", label: "When the Sun's centre is on the horizon, without the air's bending (the geometric sunrise of the older texts)" },
    ],
    default: "visible",
  },
  {
    id: "nagaPanchami",
    env: "JYOTISH_RULE_NAGA_PANCHAMI",
    label: "Naga Panchami date (round 28)",
    choices: [
      { value: "advance", label: "A day earlier when Panchami starts in the first 1.2 day-hours of Chaturthi's day and ends in the first tenth of the next day (Calendrical Calculations)" },
      { value: "plain", label: "The day Panchami holds at sunrise" },
    ],
    default: "advance",
  },
  {
    id: "planetModel",
    env: "JYOTISH_RULE_PLANET_MODEL",
    label: "How planet positions are worked out (round 29)",
    choices: [
      { value: "modern", label: "Modern astronomy (Astronomy Engine), with the Lahiri ayanamsha" },
      { value: "surya_siddhanta", label: "The Surya Siddhanta's own formulas (traditional; can differ by a few degrees for Saturn and Mercury)" },
    ],
    default: "modern",
  },
  {
    id: "yuddha",
    env: "JYOTISH_RULE_YUDDHA",
    label: "Planetary war (Graha Yuddha) in Shadbala (round 29)",
    choices: [
      { value: "on", label: "Counted: when two of Mars, Mercury, Jupiter, Venus and Saturn are within 1°, the one further north wins (BPHS)" },
      { value: "off", label: "Not counted" },
    ],
    default: "on",
  },
] as const satisfies readonly RuleDef[];

type Defs = typeof RULE_DEFS;
export type RuleId = Defs[number]["id"];
export type JyotishRules = { [D in Defs[number] as D["id"]]: D["choices"][number]["value"] };

/** The rules in use: each env var if it names a known choice, else the default. */
export function jyotishRules(overrides: Partial<JyotishRules> = {}): JyotishRules {
  const out = {} as Record<string, string>;
  for (const d of RULE_DEFS) {
    const raw = (process.env[d.env] ?? "").trim().toLowerCase();
    const ok = (d.choices as ReadonlyArray<{ value: string }>).some((c) => c.value === raw);
    out[d.id] = ok ? raw : d.default;
  }
  return { ...(out as JyotishRules), ...overrides };
}

/** For GET /jyotish/rules: every rule with its choices and the one in use. */
export function describeRules() {
  const now = jyotishRules();
  return RULE_DEFS.map((d) => ({ id: d.id, label: d.label, env: d.env, default: d.default, inUse: now[d.id as RuleId], choices: d.choices }));
}

// ---- benefic or malefic, by the rules above ----

/**
 * Which grahas act as benefics in this chart. Jupiter and Venus always; the
 * Moon while waxing (Sun to Moon under 180°); Mercury unless the Mercury rule
 * is "joined" and it shares a sign with a malefic (the Sun, Mars, Saturn,
 * Rahu, Ketu or a waning Moon). Everything else is a malefic.
 */
export function beneficsOf(chart: BirthChart, rules: JyotishRules = jyotishRules()): Set<GrahaId> {
  const g = (id: GrahaId) => chart.grahas.find((x) => x.id === id)!;
  const waxing = (((g("moon").longitude - g("sun").longitude) % 360) + 360) % 360 < 180;
  const out = new Set<GrahaId>(["jupiter", "venus"]);
  if (waxing) out.add("moon");
  const malefics: GrahaId[] = ["sun", "mars", "saturn", "rahu", "ketu", ...(waxing ? [] : (["moon"] as GrahaId[]))];
  const mercurySign = g("mercury").rashi;
  const joined = malefics.some((m) => g(m).rashi === mercurySign);
  if (!(rules.mercury === "joined" && joined)) out.add("mercury");
  return out;
}
