// -----------------------------------------------------------------------------
// PART 240 — Ask Jyotish Mitra round 1: the question catalogue and answers.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { buildChart } from "../src/services/jyotish/chartService.js";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { answerQuestion, ASK_AREAS, ASK_QUESTIONS, careNote, RECIPES } from "../src/services/jyotish/ask.js";
import { ASK_IDS } from "../src/services/jyotish/starter/askIndic.js";
import { builtInTexts } from "../src/services/jyotish/starterService.js";
import { LIFE_AREAS } from "../src/services/jyotish/lifeAreas.js";

const base = { date: "1990-05-15", time: "10:30", timeAccuracy: "exact" as const, latitude: 17.385, longitude: 78.4867, timeZone: "Asia/Kolkata", nodeType: "mean" as const };

describe("Part 240 — catalogue (pure)", () => {
  const r = buildChart(base);
  if (!r.ok) throw new Error("chart failed");
  const now = new Date("2027-01-01T00:00:00Z");

  it("has the owner's 98 questions in 11 areas, plus 4 Home and Vastu questions, with unique ids", () => {
    expect(ASK_AREAS).toHaveLength(12);
    expect(ASK_QUESTIONS).toHaveLength(102);
    expect(new Set(ASK_QUESTIONS.map((q) => q.id)).size).toBe(102);
    expect(ASK_QUESTIONS.filter((q) => q.area !== "home").map((q) => q.id)).toEqual([...ASK_IDS]);
    expect(ASK_QUESTIONS.filter((q) => q.area === "home").every((q) => q.screen === "vastu_home")).toBe(true);
    for (const q of ASK_QUESTIONS) if (q.recipe) expect(RECIPES[q.recipe], q.id).toBeTruthy();
  });

  it("questions about another person are never read as a verdict about them", () => {
    for (const id of ["love_ex_back", "love_secret", "love_loyal", "love_soulmate", "kids_future"]) {
      const q = ASK_QUESTIONS.find((x) => x.id === id)!;
      expect(q.care, id).toBe("reframe");
      expect(careNote(q), id).toMatch(/other_person|children/);
    }
    for (const id of ["love_separation", "love_second_marriage", "kids_when", "health_general", "study_exams", "money_wealth"]) {
      expect(ASK_QUESTIONS.find((x) => x.id === id)!.care, id).toBe("careful");
    }
  });

  it("the report's life areas keep the same houses after the refactor", () => {
    for (const a of LIFE_AREAS) if (RECIPES[a.id]) expect(RECIPES[a.id].houses).toEqual(a.houses);
  });

  it("answers every question; readings have a tone and every key is in the catalog", () => {
    for (const q of ASK_QUESTIONS) {
      const a = answerQuestion(r.chart, q.id, now)!;
      expect(a.question.id).toBe(q.id);
      if (q.recipe) expect(["supportive", "mixed", "challenging"], q.id).toContain(a.reading!.tone);
      else expect(a.reading, q.id).toBeNull();
      expect(a.keys).toContain(`ask.q.${q.id}`);
      expect(a.keys).toContain("ask.disclaimer");
      for (const k of a.keys) expect(catalogEntry(k), `${q.id}: ${k}`).toBeTruthy();
    }
    expect(answerQuestion(r.chart, "no_such_question", now)).toBeNull();
  });

  it("an unknown birth time adds the note", () => {
    const u = buildChart({ ...base, time: undefined, timeAccuracy: "unknown" });
    if (!u.ok) throw new Error("chart failed");
    expect(answerQuestion(u.chart, "marry_life", now)!.keys).toContain("ask.no_time");
    expect(answerQuestion(r.chart, "marry_life", now)!.keys).not.toContain("ask.no_time");
  });

  it("every question and area has a built-in text in all five languages", async () => {
    for (const lang of ["en", "hi", "te", "ta", "kn"]) {
      const texts = await builtInTexts(lang);
      for (const q of ASK_QUESTIONS) expect(texts.get(`ask.q.${q.id}`)?.title, `${lang} ${q.id}`).toBeTruthy();
      for (const a of ASK_AREAS) expect(texts.get(`ask.area.${a.id}`)?.title, `${lang} ${a.id}`).toBeTruthy();
      for (const k of ["ask.intro", "ask.disclaimer", "ask.care.health", "ask.care.other_person"]) expect(texts.get(k), `${lang} ${k}`).toBeTruthy();
    }
    expect((await builtInTexts("hi")).get("ask.q.marry_when")!.title).toBe("मेरी शादी कब होगी?");
  });
});

describe("Part 240 — routes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const asha = `part240-asha-${stamp}`;
  const ravi = `part240-ravi-${stamp}`;
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const res = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => { await pool.query(`DELETE FROM jyotish_profiles WHERE owner_user_id LIKE 'part240-%'`).catch(() => {}); });

  it("lists the questions without recipes", async () => {
    const r = await call("GET", "/jyotish/ask/questions", asha);
    expect(r.status).toBe(200);
    expect(r.j.areas).toHaveLength(12);
    expect(r.j.questions).toHaveLength(102);
    expect(r.j.questions[0]).not.toHaveProperty("recipe");
  });

  it("answers for the owner only; unknown questions are 404", async () => {
    const created = await call("POST", "/jyotish/profiles", asha, { name: "Asha", relation: "self", ...base });
    const id = created.j.profile.id;
    const a = await call("GET", `/jyotish/profiles/${id}/ask/marry_when`, asha);
    expect(a.status).toBe(200);
    expect(a.j.answer.question.kind).toBe("when");
    expect(a.j.answer.reading.houses).toEqual([7, 2, 11]);
    expect((await call("GET", `/jyotish/profiles/${id}/ask/marry_when`, ravi)).status).toBe(404);
    expect((await call("GET", `/jyotish/profiles/${id}/ask/nope_nope`, asha)).status).toBe(404);
    expect((await call("GET", `/jyotish/profiles/${id}/ask/BAD-ID`, asha)).status).toBe(400);
  });

  it("the texts route serves a question in Telugu", async () => {
    const r = await call("GET", `/jyotish/texts?lang=te&keys=ask.q.job_govt`, asha);
    expect(r.status).toBe(200);
    expect(r.j.texts["ask.q.job_govt"].title).toBe("నాకు ప్రభుత్వ ఉద్యోగం వస్తుందా?");
  });
});
