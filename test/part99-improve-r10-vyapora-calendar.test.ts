// -----------------------------------------------------------------------------
// PART 99 — Improvement round 10: Vyapora search understands Roman spellings
// (VYA-I08), calendar reminders can have extra days, a time and the owner's
// time zone (CAL-I05), and birthdays of people you chat with show only when
// they turned on "Show my birthday" (CAL-I07).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { __setModerationOverride } from "../src/services/loveModeration.js";
import { searchTerms } from "../src/services/vyaporaTaxonomy.js";
import { runDailyReminderCheck } from "../src/jobs/calendarReminderJob.js";
import { cleanOffsets, parseRemindTime, todayInZone } from "../src/services/calendarService.js";

describe("Part 99 — round 10 Vyapora and calendar", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = (n: string) => `part99-${n}-${stamp}`;
  const http = async (method: string, path: string, user: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: user })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const [farmer, buyer, asha, ravi, kid] = ["farmer", "buyer", "asha", "ravi", "kid"].map(u);
  const conv = (a: string, b: string) => `part99-conv-${a.split("-")[1]}-${b.split("-")[1]}-${stamp}`;

  beforeAll(async () => {
    server = await getTestServer();
    __setModerationOverride(async () => ({ status: "approved" }));
    const dob = (iso: string) => iso;
    const profiles: [string, string][] = [[asha, "1995-04-12"], [ravi, "1990-11-03"], [kid, `${new Date().getFullYear() - 15}-06-01`]];
    for (const [who, d] of profiles) {
      const short = who.split("-")[1];
      await http("PATCH", "/users/me", who, { username: `p99${short}${stamp}`.slice(0, 30), displayName: `${short} Real`, dateOfBirth: dob(d) });
    }
    await http("PATCH", "/users/me", buyer, { username: `p99buyer${stamp}`.slice(0, 30), displayName: "Buyer Real" });
    for (const other of [asha, ravi, kid]) {
      const id = conv(buyer, other);
      await pool.query(`INSERT INTO conversations (conversation_id, is_group) VALUES ($1, false)`, [id]);
      await pool.query(`INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3)`, [id, buyer, other]);
    }
  });
  afterAll(async () => {
    __setModerationOverride(null);
    for (const q of [
      "DELETE FROM vyapora_requirements WHERE buyer_id LIKE 'part99-%'",
      "DELETE FROM vyapora_listings WHERE seller_id LIKE 'part99-%'",
      "DELETE FROM vyapora_shops WHERE user_id LIKE 'part99-%'",
      "DELETE FROM calendar_events WHERE owner_user_id LIKE 'part99-%'",
      "DELETE FROM notifications WHERE recipient_user_id LIKE 'part99-%'",
      "DELETE FROM conversations WHERE conversation_id LIKE 'part99-%'",
    ]) await pool.query(q).catch(() => {});
  });

  it("Roman spellings find the English word", async () => {
    expect(searchTerms("tamatar")).toContain("tomato");
    expect(searchTerms("aloo pyaz")).toEqual(expect.arrayContaining(["potato", "onion"]));
    expect((await http("PUT", "/vyapora/shop/me", farmer, { name: "Kovur Farms", sellerType: "farmer", state: "Andhra Pradesh", district: "Nellore" })).status).toBe(200);
    const made = await http("POST", "/vyapora/listings", farmer, { category: "fruits_vegetables", title: `Fresh tomato ${stamp}`, unit: "kg", retailPricePaise: 3000 });
    expect(made.status).toBe(201);
    const s = await http("GET", `/vyapora/listings?q=${encodeURIComponent("tamatar")}`, buyer);
    expect(s.j.items.some((i: any) => i.title === `Fresh tomato ${stamp}`)).toBe(true);

    const r = await http("POST", "/vyapora/requirements", buyer, { category: "fruits_vegetables", title: `Need onion ${stamp}`, quantity: 100, unit: "kg" });
    expect(r.status).toBe(201);
    const open = await http("GET", `/vyapora/requirements?q=${encodeURIComponent("pyaz")}`, farmer);
    expect(open.j.requirements.some((x: any) => x.title === `Need onion ${stamp}`)).toBe(true);
  });

  it("calendar helpers clean offsets and read times", () => {
    expect(cleanOffsets([1, 7, 7, 0, 400, 3])).toEqual([7, 3, 1]);
    expect(parseRemindTime("08:30")).toBe(510);
    expect(parseRemindTime("25:00")).toBeNull();
    expect(todayInZone(new Date("2027-03-10T02:00:00Z"), "America/New_York").toISOString().slice(0, 10)).toBe("2027-03-09");
  });

  it("an extra reminder goes out at the owner's own time in their zone", async () => {
    const bad = await http("POST", "/calendar-events", buyer, { eventType: "custom", personName: "Bad", eventMonth: 3, eventDay: 16, timeZone: "Mars/Base" });
    expect(bad.status).toBe(400);
    const made = await http("POST", "/calendar-events", buyer, {
      eventType: "custom", personName: `Trip ${stamp}`, eventMonth: 3, eventDay: 16,
      remindDaysBefore: 1, remindOffsets: [7], remindTime: "20:00", timeZone: "America/New_York",
    });
    expect(made.status).toBe(201);
    expect(made.j.event.remindOffsets).toEqual([7]);
    expect(made.j.event.remindTime).toBe("20:00");
    const id = made.j.event.id;
    const sent = async () => (await pool.query(`SELECT metadata FROM notifications WHERE recipient_user_id = $1 AND content_id = $2`, [buyer, id])).rows;

    await runDailyReminderCheck(new Date("2027-03-10T00:30:00Z")); // 19:30 in New York: not yet
    expect(await sent()).toHaveLength(0);
    await runDailyReminderCheck(new Date("2027-03-10T02:00:00Z")); // 21:00 in New York, 7 days before
    await runDailyReminderCheck(new Date("2027-03-10T02:30:00Z")); // again: nothing new
    const rows = await sent();
    expect(rows).toHaveLength(1);
    expect(rows[0].metadata.kind).toBe("before-7");

    const upd = await http("PATCH", `/calendar-events/${id}`, buyer, { remindOffsets: [14, 7], remindTime: null });
    expect(upd.status).toBe(200);
    expect(upd.j.event.remindOffsets).toEqual([14, 7]);
    expect(upd.j.event.remindTime).toBeNull();
  });

  it("birthdays show only for adults who chose to show them", async () => {
    expect((await http("GET", "/calendar/birthday-sharing", asha)).j).toMatchObject({ showBirthday: false, hasDateOfBirth: true });
    expect((await http("GET", "/calendar/birthday-suggestions", buyer)).j.people).toEqual([]);

    for (const who of [asha, kid]) expect((await http("PUT", "/calendar/birthday-sharing", who, { showBirthday: true })).j.showBirthday).toBe(true);
    const list = (await http("GET", "/calendar/birthday-suggestions", buyer)).j.people;
    expect(list.map((p: any) => p.userId)).toEqual([asha]); // ravi didn't turn it on; kid is under 18
    expect(list[0]).toMatchObject({ month: 4, day: 12 });
    expect(JSON.stringify(list)).not.toContain("1995");

    await http("POST", "/calendar-events", buyer, { eventType: "birthday", personName: "Asha", linkedUserId: asha, eventMonth: 4, eventDay: 12 });
    expect((await http("GET", "/calendar/birthday-suggestions", buyer)).j.people).toEqual([]); // already added

    expect((await http("PUT", "/calendar/birthday-sharing", buyer, { showBirthday: "yes" })).status).toBe(400);
  });
});
