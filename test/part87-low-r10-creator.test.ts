import { describe, expect, it } from "vitest";
import { createCampaignSchema } from "../src/validators/promoteSchemas.js";

const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

function body(startDate: string, endDate: string) {
  return {
    reachScope: "worldwide",
    format: "post",
    goal: "boost",
    contentType: "pulse_post",
    contentId: "post-1",
    startDate,
    endDate,
  };
}

describe("Low round 10 — creator, promote", () => {
  it("accepts a campaign starting today", () => {
    const r = createCampaignSchema.safeParse(body(iso(0), iso(7)));
    if (!r.success) console.log(r.error.issues);
    expect(r.success).toBe(true);
  });

  it("refuses a start date in the past (PRO-B06)", () => {
    const r = createCampaignSchema.safeParse(body(iso(-5), iso(2)));
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error!.issues)).toContain("can't be in the past");
  });

  it("refuses a run longer than 90 days (PRO-B06)", () => {
    const r = createCampaignSchema.safeParse(body(iso(0), iso(120)));
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error!.issues)).toContain("at most 90 days");
  });

  it("refuses a date that doesn't exist", () => {
    expect(createCampaignSchema.safeParse(body("2027-02-31", "2027-03-05")).success).toBe(false);
  });
});
