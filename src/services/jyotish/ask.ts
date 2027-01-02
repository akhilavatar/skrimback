// -----------------------------------------------------------------------------
// Ask Jyotish Mitra (Jan 2027, round 1) — the question catalogue.
//
// The owner's "Questions & Reports Catalogue" (98 questions in 11 areas) as
// tappable questions. Each question has a recipe: the houses and significators
// it reads (scored with the same rules as the report's life areas), the report
// section or screen it links to, and a safety mark:
//
//   normal   answered from the chart as a tendency, like every other reading
//   careful  divorce, second marriage, children, health, money, exams: only
//            tendencies and supportive periods, never a yes/no or a date promise
//   reframe  about another person (an ex, a partner's loyalty, a secret
//            admirer, a soulmate): answered only from the user's own chart and,
//            where there is a partner, the match factors
//
// Never answered, anywhere: death, lifespan or accident timing, and medical
// diagnosis (see askSafety.ts for typed questions). The texts are built in
// (starter/ask*.ts) and an editor can replace each one, like every reading.
// -----------------------------------------------------------------------------
import type { GrahaId, NodeType } from "./astro.js";
import { timeWindows, type AskWindow } from "./askWindows.js";
import { runRule, type RuleResult } from "./askRules.js";
import { analyseChart } from "./analysis.js";
import type { BirthChart } from "./chartService.js";
import { currentVimshottari } from "./dasha.js";
import { scoreArea, type AreaReport } from "./lifeAreas.js";
import { catalogEntry, registerCatalogEntries } from "./textCatalog.js";

export const ASK_AREAS = [
  { id: "love", label: "Love and relationships" },
  { id: "marriage", label: "Marriage" },
  { id: "career", label: "Career and jobs" },
  { id: "money", label: "Money and finance" },
  { id: "education", label: "Education and studies" },
  { id: "health", label: "Health and well-being" },
  { id: "family", label: "Family and children" },
  { id: "travel", label: "Travel and life abroad" },
  { id: "business", label: "Business" },
  { id: "personal", label: "Personal life and spirituality" },
  { id: "periods", label: "Today, this week, this year" },
  // Home Vastu check (Jan 2027, round 5): questions answered by the Check my home screen.
  { id: "home", label: "Home and Vastu" },
] as const;
export type AskAreaId = (typeof ASK_AREAS)[number]["id"];

export type AskKind =
  /** A reading of the chart for this topic. */
  | "reading"
  /** "When…?": the reading plus time windows (round 2). */
  | "when"
  /** Answered by another screen (daily horoscope, dasha, match…). */
  | "screen";
export type AskCare = "normal" | "careful" | "reframe";

/** Where a question sends the reader for more. */
export type AskScreen =
  | "horoscope_day" | "horoscope_week" | "horoscope_month" | "year_ahead" | "month_scores" | "calendar" | "dashas"
  | "match" | "doshas" | "muhurat" | "prashna" | "extras" | "report" | "vastu_home";

/** The houses and significators a question reads. */
export interface Recipe {
  id: string;
  houses: number[];
  karakas: GrahaId[];
}

/** Recipes shared by several questions. Ids of the report's life areas reuse their texts. */
export const RECIPES: Record<string, Recipe> = {
  love: { id: "love", houses: [5, 7, 11], karakas: ["venus", "moon"] },
  marriage: { id: "marriage", houses: [7, 2, 11], karakas: ["venus", "jupiter"] },
  spouse: { id: "spouse", houses: [7, 1, 2], karakas: ["venus", "jupiter"] },
  career: { id: "career", houses: [10, 6, 2], karakas: ["sun", "saturn", "mercury"] },
  money: { id: "money", houses: [2, 11, 9], karakas: ["jupiter", "venus"] },
  property: { id: "property", houses: [4, 11], karakas: ["mars", "venus", "moon"] },
  education: { id: "education", houses: [4, 5, 9], karakas: ["mercury", "jupiter"] },
  health: { id: "health", houses: [1, 6, 8], karakas: ["sun", "moon", "mars"] },
  mind: { id: "mind", houses: [4, 1, 5], karakas: ["moon", "mercury"] },
  children: { id: "children", houses: [5, 9], karakas: ["jupiter"] },
  parents: { id: "parents", houses: [4, 9, 10], karakas: ["moon", "sun"] },
  family: { id: "family", houses: [2, 4, 7], karakas: ["moon", "jupiter"] },
  siblings: { id: "siblings", houses: [3, 11], karakas: ["mars", "mercury"] },
  abroad: { id: "abroad", houses: [12, 9, 3], karakas: ["rahu", "moon"] },
  settle: { id: "settle", houses: [12, 4, 9], karakas: ["rahu", "moon"] },
  business: { id: "business", houses: [7, 10, 11, 3], karakas: ["mercury", "rahu"] },
  spiritual: { id: "spiritual", houses: [9, 12, 5], karakas: ["jupiter", "ketu"] },
  self: { id: "self", houses: [1, 5, 9], karakas: ["sun", "moon", "jupiter"] },
  karma: { id: "karma", houses: [12, 8, 9], karakas: ["saturn", "rahu", "ketu"] },
};

export interface AskQuestion {
  id: string;
  area: AskAreaId;
  /** The question in English; the reader's language comes from the text `ask.q.<id>`. */
  label: string;
  kind: AskKind;
  care: AskCare;
  recipe: keyof typeof RECIPES | null;
  /** Round 3: a chart rule that answers the specific part of the question. */
  rule: string | null;
  screen: AskScreen | null;
  /** Needs a second person's chart (a partner). */
  partner: boolean;
  /** Report section ids (lifeAreas REPORT_SECTIONS) to read more. */
  sections: string[];
  /** Round 2, "when" questions: how far ahead to look and which windows to show. */
  windows: { years: number; mode: "good" | "care"; minAge: number } | null;
}

type Row = [id: string, label: string, kind: AskKind, care: AskCare, recipe: keyof typeof RECIPES | null, extra?: { rule?: string; screen?: AskScreen; partner?: boolean; sections?: string[] }];

const ROWS: Record<AskAreaId, Row[]> = {
  love: [
    ["love_when", "When will I find my true love?", "when", "normal", "love"],
    ["love_ex_back", "Will my ex come back?", "reading", "reframe", "love", { screen: "prashna" }],
    ["love_secret", "Does someone secretly love me?", "reading", "reframe", "love"],
    ["love_last", "Will my current relationship last?", "reading", "careful", "love", { screen: "match", partner: true }],
    ["love_loyal", "Is my partner loyal to me?", "reading", "reframe", "love", { screen: "match", partner: true }],
    ["love_or_arranged", "Will I have a love marriage or an arranged marriage?", "reading", "normal", "love", { rule: "love_or_arranged" }],
    ["love_soulmate", "Is my current partner my soulmate?", "reading", "reframe", "love", { screen: "match", partner: true }],
    ["love_problems", "Why am I facing relationship problems?", "reading", "careful", "love", { screen: "doshas", sections: ["doshas"] }],
    ["love_second_marriage", "Will I have a second marriage?", "reading", "careful", "marriage", { rule: "more_than_one_marriage" }],
    ["love_separation", "Is there a possibility of separation or divorce?", "reading", "careful", "marriage"],
    ["love_compat", "What is my compatibility with my partner?", "screen", "normal", "love", { screen: "match", partner: true }],
    ["love_begin", "When is a favourable period to begin a relationship?", "when", "normal", "love"],
  ],
  marriage: [
    ["marry_when", "When will I get married?", "when", "normal", "marriage"],
    ["marry_age", "At what age am I likely to get married?", "when", "normal", "marriage"],
    ["spouse_nature", "What will my future spouse be like?", "reading", "normal", "spouse", { rule: "spouse_nature" }],
    ["spouse_work", "What may be my future spouse's profession?", "reading", "normal", "spouse", { rule: "spouse_work" }],
    ["spouse_money", "Will my spouse be financially stable?", "reading", "careful", "spouse", { rule: "spouse_money" }],
    ["spouse_place", "Will my spouse be from my hometown or another place?", "reading", "normal", "spouse", { rule: "spouse_place" }],
    ["marry_happy", "Will I have a happy married life?", "reading", "normal", "marriage", { sections: ["areas"] }],
    ["marry_delay", "Are there indications of delay in marriage?", "reading", "careful", "marriage", { rule: "marriage_delay" }],
    ["marry_manglik", "Is Manglik Dosha present in my horoscope?", "screen", "normal", "marriage", { screen: "doshas", sections: ["doshas"] }],
    ["marry_remarry", "Is remarriage indicated in my chart?", "reading", "careful", "marriage", { rule: "more_than_one_marriage" }],
    ["marry_life", "What does my horoscope indicate about married life?", "reading", "normal", "marriage", { sections: ["areas"] }],
    ["marry_score", "What is my marriage compatibility score?", "screen", "normal", "marriage", { screen: "match", partner: true }],
  ],
  career: [
    ["job_first", "When will I get my first job?", "when", "normal", "career"],
    ["job_govt", "Will I get a government job?", "reading", "careful", "career", { rule: "govt_job" }],
    ["job_promotion", "When can I expect a promotion?", "when", "normal", "career"],
    ["job_change", "Should I change my current job?", "reading", "normal", "career", { screen: "year_ahead" }],
    ["job_abroad", "Will I get an opportunity to work abroad?", "reading", "normal", "abroad", { rule: "work_abroad" }],
    ["job_field", "Which career field may suit me?", "reading", "normal", "career", { rule: "career_field" }],
    ["job_business", "Will I be successful in business?", "reading", "normal", "business", { sections: ["areas"] }],
    ["job_improve", "When may my career improve?", "when", "normal", "career"],
    ["job_salary", "Will I receive a salary increase?", "when", "careful", "career"],
    ["job_switch", "Is this a favourable time to switch companies?", "reading", "normal", "career", { screen: "year_ahead" }],
    ["job_entrepreneur", "Will I become an entrepreneur?", "reading", "normal", "business", { rule: "job_or_business" }],
    ["job_five_years", "What does my career outlook look like over the next five years?", "when", "normal", "career", { screen: "year_ahead" }],
  ],
  money: [
    ["money_independent", "When will I become financially independent?", "when", "careful", "money"],
    ["money_wealth", "What does my horoscope indicate about wealth?", "reading", "careful", "money", { sections: ["yogas", "areas"] }],
    ["money_stable", "Will I achieve financial stability?", "reading", "careful", "money"],
    ["money_house", "When might I buy my first house?", "when", "careful", "property"],
    ["money_inherit", "Are there indications of inherited property?", "reading", "careful", "property", { rule: "inheritance" }],
    ["money_hard_periods", "Are there periods traditionally associated with financial challenges?", "when", "careful", "money"],
    ["money_improve", "When may my financial situation improve?", "when", "careful", "money"],
    ["money_sources", "Will I have multiple sources of income?", "reading", "careful", "money", { rule: "many_incomes" }],
    ["money_savings", "What does my chart indicate about savings and assets?", "reading", "careful", "money"],
    ["money_start_business", "Is this a favourable period to start a business?", "when", "careful", "business", { screen: "muhurat" }],
  ],
  education: [
    ["study_field", "Which educational field may suit me?", "reading", "normal", "education", { rule: "study_field" }],
    ["study_admission", "Will I get admission to my desired college?", "reading", "careful", "education", { screen: "prashna" }],
    ["study_abroad", "Are there indications of studying abroad?", "reading", "normal", "education", { rule: "study_abroad" }],
    ["study_exams", "Will I clear my competitive examinations?", "reading", "careful", "education", { screen: "prashna" }],
    ["study_complete", "When may I complete my higher education?", "when", "normal", "education"],
    ["study_scholarship", "Are there indications of receiving a scholarship?", "reading", "careful", "education", { rule: "scholarship" }],
    ["study_after", "Which career path should I consider after graduation?", "reading", "normal", "career", { rule: "career_field" }],
    ["study_year", "Is this a favourable year for higher studies?", "when", "normal", "education", { screen: "year_ahead" }],
  ],
  health: [
    ["health_general", "What does my horoscope traditionally indicate about general well-being?", "reading", "careful", "health"],
    ["health_stress", "Which planetary periods are traditionally associated with stress?", "when", "careful", "mind"],
    ["health_peace", "What does my chart indicate about mental peace?", "reading", "careful", "mind", { rule: "mental_peace" }],
    ["health_care_periods", "Which periods should I approach with extra care?", "when", "careful", "health"],
    ["health_practices", "What traditional lifestyle or spiritual practices are suggested?", "reading", "careful", "health", { screen: "doshas", sections: ["remedies", "favourables"] }],
  ],
  family: [
    ["kids_when", "When might I have children?", "when", "careful", "children"],
    ["kids_chart", "What does my horoscope traditionally indicate about children?", "reading", "careful", "children"],
    ["family_parents", "What may my relationship with my parents be like?", "reading", "normal", "parents", { rule: "parents" }],
    ["family_harmony", "Will I have a harmonious family life?", "reading", "normal", "family"],
    ["family_disputes", "Are there indications of family disputes?", "reading", "careful", "family", { rule: "family_disputes" }],
    ["family_ancestral", "Are there indications of ancestral property?", "reading", "careful", "property", { rule: "ancestral_property" }],
    ["family_siblings", "What does my chart indicate about my relationship with siblings?", "reading", "normal", "siblings", { rule: "siblings" }],
    ["kids_future", "What does astrology traditionally say about my children's future?", "reading", "reframe", "children"],
  ],
  travel: [
    ["abroad_travel", "Will I travel abroad?", "reading", "normal", "abroad"],
    ["abroad_settle", "Are there indications of settling in another country?", "reading", "normal", "settle", { rule: "settle_abroad" }],
    ["abroad_when", "When may I get an opportunity to go abroad?", "when", "normal", "abroad"],
    ["abroad_job", "Will I get a job in a foreign country?", "reading", "normal", "abroad", { rule: "work_abroad" }],
    ["abroad_pr", "Are there indications of permanent residency abroad?", "reading", "careful", "settle", { rule: "settle_abroad" }],
    ["abroad_return", "Will I eventually return to my hometown?", "reading", "normal", "settle", { rule: "return_home" }],
    ["abroad_long_travel", "What does my horoscope indicate about long-distance travel?", "reading", "normal", "abroad", { screen: "muhurat" }],
  ],
  business: [
    ["biz_right_time", "Is this the right time to start a business?", "when", "careful", "business", { screen: "muhurat" }],
    ["biz_type", "Which type of business may suit me?", "reading", "normal", "business", { rule: "business_type" }],
    ["biz_success", "Will my business become successful?", "reading", "careful", "business"],
    ["biz_friend", "Should I start a business with my friend?", "reading", "careful", "business", { partner: true }],
    ["biz_partner", "Is my proposed business partnership compatible?", "reading", "careful", "business", { partner: true }],
    ["biz_grow", "When may my business grow?", "when", "careful", "business"],
    ["biz_hard_periods", "Are there periods traditionally associated with business challenges?", "when", "careful", "business"],
    ["biz_launch", "What is a favourable time to launch my company?", "screen", "normal", "business", { screen: "muhurat" }],
  ],
  personal: [
    ["self_strengths", "What are my strengths and weaknesses according to my chart?", "reading", "normal", "self", { rule: "strengths" }],
    ["self_purpose", "What is my life purpose according to astrology?", "reading", "normal", "self", { rule: "life_purpose" }],
    ["self_talents", "What are my hidden talents?", "reading", "normal", "self", { rule: "talents" }],
    ["self_growth", "What does my horoscope indicate about personal growth?", "reading", "normal", "self"],
    ["self_karma", "What are my karmic patterns according to traditional astrology?", "reading", "normal", "karma", { sections: ["nadi", "lal_kitab"] }],
    ["self_spiritual", "What does my chart indicate about my spiritual journey?", "reading", "normal", "spiritual"],
    ["self_repeat", "Why do I repeatedly face similar life challenges?", "reading", "reframe", "karma", { sections: ["sade_sati", "vimshottari"] }],
    ["self_good_periods", "What are my favourable periods?", "when", "normal", "self", { sections: ["dasha_support"] }],
    ["self_lucky", "What are my lucky colours, numbers and days?", "screen", "normal", null, { screen: "extras", sections: ["lucky"] }],
  ],
  periods: [
    ["day_today", "What does today's horoscope say for my zodiac sign?", "screen", "normal", null, { screen: "horoscope_day" }],
    ["day_week", "What should I focus on this week?", "screen", "normal", null, { screen: "horoscope_week" }],
    ["day_month", "What does this month look like for my career and relationships?", "screen", "normal", null, { screen: "horoscope_month" }],
    ["day_year", "What are the major themes for me this year?", "screen", "normal", null, { screen: "year_ahead" }],
    ["day_good_dates", "Which dates this month are considered auspicious?", "screen", "normal", null, { screen: "month_scores" }],
    ["day_transits", "What are the important planetary transits this year?", "screen", "normal", null, { screen: "calendar" }],
    ["day_dasha", "What should I know about my current Dasha and upcoming sub-period?", "screen", "normal", null, { screen: "dashas" }],
  ],
  home: [
    ["home_suits", "Does my home suit me, by Vastu and my chart?", "screen", "normal", null, { screen: "vastu_home" }],
    ["home_new", "Is the flat or house I'm looking at good for me?", "screen", "normal", null, { screen: "vastu_home" }],
    ["home_study", "Where should I study or work at home?", "screen", "normal", null, { screen: "vastu_home" }],
    ["home_sleep", "Which way should I sleep?", "screen", "normal", null, { screen: "vastu_home" }],
  ],
};

/** Round 2: questions about life events look ten years ahead, the rest five. */
const LONG_VIEW = new Set(["love_when", "marry_when", "marry_age", "kids_when", "job_first", "money_house", "money_independent", "abroad_when", "study_complete"]);
const CARE_VIEW = new Set(["money_hard_periods", "biz_hard_periods", "health_stress", "health_care_periods"]);
const ADULT_ONLY = new Set(["love", "marriage", "spouse", "children"]);

function windowPlan(id: string, recipe: keyof typeof RECIPES | null): AskQuestion["windows"] {
  return { years: LONG_VIEW.has(id) ? 10 : 5, mode: CARE_VIEW.has(id) ? "care" : "good", minAge: recipe && ADULT_ONLY.has(recipe) ? 18 : 0 };
}

export const ASK_QUESTIONS: AskQuestion[] = ASK_AREAS.flatMap(({ id: area }) =>
  ROWS[area].map(([id, label, kind, care, recipe, extra]) => ({
    id,
    area,
    label,
    kind,
    care,
    recipe,
    rule: extra?.rule ?? null,
    screen: extra?.screen ?? null,
    partner: extra?.partner ?? false,
    sections: extra?.sections ?? [],
    windows: kind === "when" ? windowPlan(id, recipe) : null,
  })),
);

const BY_ID = new Map(ASK_QUESTIONS.map((q) => [q.id, q]));
export const askQuestion = (id: string): AskQuestion | null => BY_ID.get(id) ?? null;

/** The note every answer of a given kind of care carries. */
export const CARE_NOTE: Record<string, string> = {
  other_person: "About another person",
  relationship: "Relationships, separation and remarriage",
  children: "Children and pregnancy",
  health: "Health",
  money: "Money, property and business",
  exams: "Exams, admissions and jobs",
};

/** Which care note a question carries (null for none). */
export function careNote(q: AskQuestion): string | null {
  if (q.care === "normal") return null;
  if (q.care === "reframe") return q.recipe === "children" ? "children" : "other_person";
  if (q.area === "health") return "health";
  if (q.recipe === "children") return "children";
  if (q.area === "love" || q.area === "marriage") return "relationship";
  if (q.area === "money" || q.area === "business" || q.recipe === "property" || q.recipe === "spouse") return "money";
  return "exams";
}

registerCatalogEntries({ id: "ask", label: "Ask Jyotish Mitra (questions)" }, [
  { key: "ask.intro", label: "Ask: how the answers are read", hasTone: false },
  { key: "ask.disclaimer", label: "Ask: the note under every answer", hasTone: false },
  { key: "ask.no_time", label: "Ask: birth time unknown or approximate", hasTone: false },
  { key: "ask.partner", label: "Ask: this question needs a partner's details", hasTone: false },
  ...(["supportive", "mixed", "challenging"] as const).map((t) => ({ key: `ask.tone.${t}`, label: `Ask: the chart leans ${t}`, hasTone: false })),
  ...Object.entries(CARE_NOTE).map(([k, label]) => ({ key: `ask.care.${k}`, label: `Ask: careful note, ${label.toLowerCase()}`, hasTone: false })),
  { key: "ask.window.how", label: "Ask: how time windows are found", hasTone: false },
  { key: "ask.window.strong", label: "Ask: a strong window", hasTone: false },
  { key: "ask.window.good", label: "Ask: a good window", hasTone: false },
  { key: "ask.window.care", label: "Ask: a period to approach with care", hasTone: false },
  { key: "ask.window.none", label: "Ask: no clear window in these years", hasTone: false },
  { key: "ask.window.jupiter", label: "Ask: Jupiter supports this window", hasTone: false },
  { key: "ask.window.saturn", label: "Ask: Saturn asks for patience in this window", hasTone: false },
  ...ASK_AREAS.map((a) => ({ key: `ask.area.${a.id}`, label: `Ask area: ${a.label}`, hasTone: false })),
  ...ASK_QUESTIONS.map((q) => ({ key: `ask.q.${q.id}`, label: `Question: ${q.label}`, hasTone: false })),
]);

export interface AskAnswer {
  question: Pick<AskQuestion, "id" | "area" | "kind" | "care" | "screen" | "partner" | "sections" | "rule">;
  /** null for questions another screen answers. */
  reading: Pick<AreaReport, "tone" | "points" | "reasons" | "karakas" | "yogas" | "activeNow"> & { houses: number[] } | null;
  /** Round 2: for "when" questions, the windows ahead (empty when none stands out). */
  windows: AskWindow[];
  /** How far ahead the windows look (years), or null. */
  windowYears: number | null;
  /** Round 3: the specific part of the question (love or arranged, which field…). */
  rule: RuleResult | null;
  careNote: string | null;
  /** Texts to fetch in the reader's language. */
  keys: string[];
}

/** The answer to one catalogue question for this chart. */
export function answerQuestion(chart: BirthChart, id: string, now = new Date(), nodeType: NodeType = "mean"): AskAnswer | null {
  const q = askQuestion(id);
  if (!q) return null;
  const note = careNote(q);
  const keys = new Set<string>([`ask.q.${q.id}`, `ask.area.${q.area}`, "ask.intro", "ask.disclaimer", "disclaimer.general"]);
  if (note) keys.add(`ask.care.${note}`);
  if (q.partner) keys.add("ask.partner");
  if (chart.birth.timeAccuracy !== "exact") keys.add("ask.no_time");
  let reading: AskAnswer["reading"] = null;
  const analysis = q.recipe || q.rule ? analyseChart(chart) : null;
  const rule = q.rule && analysis ? runRule(q.rule, chart, analysis) : null;
  if (rule) for (const k of rule.keys) keys.add(k);
  if (q.recipe && analysis) {
    const r = RECIPES[q.recipe];
    const moon = chart.grahas.find((g) => g.id === "moon")!.longitude;
    const current = currentVimshottari(moon, new Date(chart.birth.utc), now.getTime());
    const area = scoreArea({ id: r.id, label: q.label, houses: r.houses, karakas: r.karakas }, chart, analysis, current);
    reading = { tone: area.tone, points: area.points, reasons: area.reasons, karakas: area.karakas, yogas: area.yogas, activeNow: area.activeNow, houses: r.houses };
    keys.add(`ask.tone.${area.tone}`);
    for (const k of area.keys) keys.add(k);
    for (const x of area.reasons) keys.add(x.key);
  }
  let windows: AskWindow[] = [];
  if (q.windows && q.recipe) {
    windows = timeWindows(chart, RECIPES[q.recipe], nodeType, { fromMs: now.getTime(), years: q.windows.years, mode: q.windows.mode, minAge: q.windows.minAge });
    keys.add("ask.window.how");
    keys.add(windows.length ? `ask.window.${windows[0].strength}` : "ask.window.none");
    for (const w of windows) keys.add(`ask.window.${w.strength}`);
    if (windows.some((w) => w.jupiter)) keys.add("ask.window.jupiter");
    if (windows.some((w) => w.saturn)) keys.add("ask.window.saturn");
  }
  return {
    question: { id: q.id, area: q.area, kind: q.kind, care: q.care, screen: q.screen, partner: q.partner, sections: q.sections, rule: q.rule },
    reading,
    windows,
    windowYears: q.windows?.years ?? null,
    rule,
    careNote: note,
    // Recipes that aren't report life areas (spouse, parents…) have no area.* texts.
    keys: [...keys].filter((k) => catalogEntry(k)),
  };
}
