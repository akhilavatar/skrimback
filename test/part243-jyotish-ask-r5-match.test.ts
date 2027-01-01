// -----------------------------------------------------------------------------
// PART 243 — Ask Jyotish Mitra round 5: typed questions matched to the catalogue.
// -----------------------------------------------------------------------------
import { beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { ASK_QUESTIONS } from "../src/services/jyotish/ask.js";
import { blockOf, matchQuestion } from "../src/services/jyotish/askMatch.js";
import { catalogEntry } from "../src/services/jyotish/textCatalog.js";
import { builtInTexts } from "../src/services/jyotish/starterService.js";

const top = (t: string) => matchQuestion(t).matches.map((m) => m.id);

describe("Part 243 — matcher (pure)", () => {
  it("English questions", () => {
    expect(top("when will i get married")[0]).toBe("marry_when");
    expect(top("will my ex come back to me")[0]).toBe("love_ex_back");
    expect(top("is my husband cheating on me")[0]).toBe("love_loyal");
    expect(top("will i get a govt job")[0]).toBe("job_govt");
    expect(top("when will i buy a house")[0]).toBe("money_house");
    expect(top("am i manglik")[0]).toBe("marry_manglik");
    expect(top("my business partner compatibility")[0]).toBe("biz_partner");
    expect(top("should I go abroad for a job")).toContain("job_abroad");
  });

  it("Hinglish, Hindi, Telugu, Tamil and Kannada", () => {
    expect(top("meri shaadi kab hogi")[0]).toBe("marry_when");
    expect(top("kya mujhe sarkari naukri milegi")[0]).toBe("job_govt");
    expect(top("pelli eppudu avutundi")[0]).toBe("marry_when");
    expect(top("मेरी शादी कब होगी")[0]).toBe("marry_when");
    expect(top("मुझे सरकारी नौकरी कब मिलेगी")[0]).toBe("job_govt");
    expect(top("నా పెళ్లి ఎప్పుడు జరుగుతుంది")[0]).toBe("marry_when");
    expect(top("నాకు ప్రభుత్వ ఉద్యోగం వస్తుందా")[0]).toBe("job_govt");
    expect(top("என் திருமணம் எப்போது நடக்கும்")[0]).toBe("marry_when");
    expect(top("எனக்கு வெளிநாட்டில் வேலை கிடைக்குமா")).toContain("job_abroad");
    expect(top("ನನ್ನ ಮದುವೆ ಯಾವಾಗ")[0]).toBe("marry_when");
  });

  it("each catalogue question finds itself from its own English words", () => {
    let hits = 0;
    for (const q of ASK_QUESTIONS) if (top(q.label).includes(q.id)) hits += 1;
    expect(hits).toBeGreaterThanOrEqual(Math.floor(ASK_QUESTIONS.length * 0.85));
  });

  it("never answers death, self-harm, diagnosis, a baby's sex or betting", () => {
    expect(blockOf("when will I die")).toBe("lifespan");
    expect(blockOf("How long will I live?")).toBe("lifespan");
    expect(blockOf("मेरी मृत्यु कब होगी")).toBe("lifespan");
    expect(blockOf("i want to end my life")).toBe("crisis");
    expect(blockOf("नौकरी नहीं मिली, आत्महत्या का मन है")).toBe("crisis");
    expect(blockOf("do I have cancer")).toBe("medical");
    expect(blockOf("ladka hoga ya ladki")).toBe("child_sex");
    expect(blockOf("lottery number for tomorrow")).toBe("gambling");
    const m = matchQuestion("when will I die");
    expect(m.matches).toEqual([]);
    expect(m.keys).toContain("ask.blocked.lifespan");
    // A name that looks like a word is not blocked.
    expect(blockOf("will Ayush marry me")).toBeNull();
    expect(blockOf("what diet suits me")).toBeNull();
  });

  it("nothing matched gives the no-match note; texts exist in all five languages", async () => {
    expect(matchQuestion("asdf qwer zxcv").keys).toEqual(["ask.nomatch"]);
    for (const k of ["ask.nomatch", "ask.typed.hint", "ask.blocked.crisis", "ask.blocked.lifespan", "ask.blocked.medical", "ask.blocked.child_sex", "ask.blocked.gambling"]) {
      expect(catalogEntry(k), k).toBeTruthy();
      for (const lang of ["en", "hi", "te", "ta", "kn"]) expect((await builtInTexts(lang)).get(k), `${lang} ${k}`).toBeTruthy();
    }
    expect((await builtInTexts("en")).get("ask.blocked.crisis")!.simple).toMatch(/14416/);
  });
});

describe("Part 243 — route", () => {
  let server: TestServerHandle;
  const who = `part243-${Date.now().toString(36)}`;
  const post = async (body: unknown) => {
    const res = await fetch(`${server.baseUrl}/jyotish/ask/match`, { method: "POST", headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, j: (await res.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => { server = await getTestServer(); });

  it("matches in the reader's language and checks the input", async () => {
    const r = await post({ text: "నా పెళ్లి ఎప్పుడు జరుగుతుంది?", lang: "te" });
    expect(r.status).toBe(200);
    expect(r.j.match.matches[0].id).toBe("marry_when");
    expect((await post({ text: "x" })).status).toBe(400);
    expect((await post({ text: "a".repeat(301) })).status).toBe(400);
    const b = await post({ text: "when will I die", lang: "en" });
    expect(b.j.match.blocked).toBe("lifespan");
  });
});
