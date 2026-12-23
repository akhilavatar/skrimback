// -----------------------------------------------------------------------------
// PART 143 — Creator round 3: every account is a creator, but money tools
// need an 18+ date of birth on file: charging for a World, turning a
// World's price on, saving a payout UPI id, and ads (eligibility + pay).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { giveAdultDob } from "./helpers/adultDob.js";

describe("Part 143 — creator round 3: 18+ for money tools", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [adult, noDob, minor] = ["adult", "nodob", "minor"].map((n) => `p143-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    await giveAdultDob(adult);
    await pool.query(`INSERT INTO users (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`, [noDob]);
    await pool.query(
      `INSERT INTO users (user_id, date_of_birth) VALUES ($1, current_date - interval '15 years')
       ON CONFLICT (user_id) DO UPDATE SET date_of_birth = excluded.date_of_birth`,
      [minor],
    );
  });
  afterAll(async () => {
    await pool.query("DELETE FROM creator_payout_methods WHERE user_id LIKE 'p143-%'");
    await pool.query("DELETE FROM pulse_posts WHERE author_user_id LIKE 'p143-%'");
    await pool.query("DELETE FROM world_members WHERE world_id IN (SELECT world_id FROM worlds WHERE owner_user_id LIKE 'p143-%')");
    await pool.query("DELETE FROM worlds WHERE owner_user_id LIKE 'p143-%'");
  });

  it("anyone can make a free World; a paid World needs an 18+ date of birth", async () => {
    expect((await http("POST", "/worlds", noDob, { name: "Free P143" })).status).toBe(201);
    const noDobPaid = await http("POST", "/worlds", noDob, { name: "Paid P143 A", isPaid: true, pricePaise: 4900 });
    expect(noDobPaid.status).toBe(403);
    expect(noDobPaid.j).toMatchObject({ code: "AGE_CHECK_NEEDED", reason: "no_date_of_birth" });
    const minorPaid = await http("POST", "/worlds", minor, { name: "Paid P143 B", isPaid: true, pricePaise: 4900 });
    expect(minorPaid.status).toBe(403);
    expect(minorPaid.j.reason).toBe("under_age");
    expect((await http("POST", "/worlds", adult, { name: "Paid P143 C", isPaid: true, pricePaise: 4900 })).status).toBe(201);
  });

  it("turning a World's price on needs the date of birth; turning it off never does", async () => {
    const w = await http("POST", "/worlds", noDob, { name: "Pricing P143" });
    const id = w.j.world.worldId;
    expect((await http("PUT", `/worlds/${id}/pricing`, noDob, { isPaid: true, pricePaise: 9900 })).j.code).toBe("AGE_CHECK_NEEDED");
    expect((await http("PUT", `/worlds/${id}/pricing`, noDob, { isPaid: false })).status).toBe(200);
  });

  it("a payout UPI id needs an 18+ date of birth", async () => {
    expect((await http("PUT", "/creator/payout-method", noDob, { upiId: "nodob@okaxis" })).status).toBe(403);
    expect((await http("PUT", "/creator/payout-method", minor, { upiId: "minor@okaxis" })).status).toBe(403);
    expect((await http("PUT", "/creator/payout-method", adult, { upiId: "adult@okaxis" })).status).toBe(200);
  });

  it("ads: post first, then the age check", async () => {
    const first = await http("GET", "/promote/eligibility", noDob);
    expect(first.j).toMatchObject({ eligible: false, code: "NEEDS_POST" });
    await pool.query(`INSERT INTO pulse_posts (author_user_id, caption) VALUES ($1, 'hello p143'), ($2, 'hello p143')`, [noDob, adult]);
    const second = await http("GET", "/promote/eligibility", noDob);
    expect(second.j).toMatchObject({ eligible: false, code: "AGE_CHECK_NEEDED" });
    expect((await http("GET", "/promote/eligibility", adult)).j.eligible).toBe(true);
  });
});
