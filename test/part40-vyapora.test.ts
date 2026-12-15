// -----------------------------------------------------------------------------
// PART 40 — Orbit → Vyapora marketplace. Serious first: shop needed to sell,
// banned items refused, rejected photos hidden, blocks both ways, reviews only
// after real contact, auto-hide after 3 reports. Then search, enquiry → chat,
// requirement → quote → chat, group buying, saved, seller stats.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { __setModerationOverride } from "../src/services/loveModeration.js";
import { findBannedWord } from "../src/services/vyaporaCatalog.js";

describe("Part 40 — Vyapora", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const id = (n: string) => `part40-${n}-${stamp}`;
  const [farmer, buyer, shopkeeper, r1, r2, r3] = ["farmer", "buyer", "shopkeeper", "r1", "r2", "r3"].map(id);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const photo = (n: string) => `https://cdn.example.com/vyapora-media/${n}.jpg`;
  let tomatoId = "";

  beforeAll(async () => {
    server = await getTestServer();
    __setModerationOverride(async (url) => (url.includes("bad") ? { status: "rejected", reason: "Not allowed" } : { status: "approved" }));
  });
  afterAll(async () => {
    __setModerationOverride(null);
    for (const q of [
      "DELETE FROM vyapora_group_buys WHERE organizer_id LIKE 'part40-%'",
      "DELETE FROM vyapora_quotes WHERE seller_id LIKE 'part40-%'",
      "DELETE FROM vyapora_requirements WHERE buyer_id LIKE 'part40-%'",
      "DELETE FROM vyapora_enquiries WHERE buyer_id LIKE 'part40-%'",
      "DELETE FROM vyapora_reviews WHERE reviewer_id LIKE 'part40-%'",
      "DELETE FROM vyapora_reports WHERE reporter_id LIKE 'part40-%'",
      "DELETE FROM vyapora_saved WHERE user_id LIKE 'part40-%'",
      "DELETE FROM vyapora_listings WHERE seller_id LIKE 'part40-%'",
      "DELETE FROM vyapora_shops WHERE user_id LIKE 'part40-%'",
      "DELETE FROM blocked_users WHERE blocker_id LIKE 'part40-%'",
      "DELETE FROM notifications WHERE recipient_user_id LIKE 'part40-%'",
      "DELETE FROM conversations WHERE conversation_id LIKE '%part40-%'",
    ]) await pool.query(q).catch(() => {});
  });

  it("banned-word check matches whole words only", () => {
    expect(findBannedWord("Fresh ganja for sale")).toBe("ganja");
    expect(findBannedWord("Jute gunny bags, 50 kg")).toBeNull();
    expect(findBannedWord("Organic tomatoes")).toBeNull();
    expect(findBannedWord("Royal Enfield Bullet spare parts")).toBeNull();
  });

  it("selling needs a shop; banned items are refused; rejected photos never show", async () => {
    const noShop = await http("POST", "/vyapora/listings", farmer, { category: "fruits_vegetables", title: "Tomatoes", unit: "kg" });
    expect(noShop.j.code).toBe("NO_SHOP");
    expect((await http("PUT", "/vyapora/shop/me", farmer, { name: "Ramaiah Farms", sellerType: "farmer", state: "Andhra Pradesh", district: "Nellore", village: "Kovur", phone: "9876543210", showPhone: false })).status).toBe(200);
    const banned = await http("POST", "/vyapora/listings", farmer, { category: "other_products", title: "Pure country liquor", unit: "litre" });
    expect(banned.j.code).toBe("BANNED_ITEM");
    const ok = await http("POST", "/vyapora/listings", farmer, {
      category: "fruits_vegetables", title: "Fresh tomatoes", description: "Desi, no chemicals", unit: "kg",
      retailPricePaise: 3000, bulkPricePaise: 2200, bulkMinQty: 100, minOrderQty: 10, availableQty: 2000, photoUrls: [photo("t1"), photo("bad1")],
    });
    expect(ok.status).toBe(201);
    tomatoId = ok.j.listing.id;
    expect(ok.j.listing.photos.map((p: any) => p.status)).toEqual(["approved", "rejected"]); // owner sees both
    const asBuyer = await http("GET", `/vyapora/listings/${tomatoId}`, buyer);
    expect(asBuyer.j.listing.photos.map((p: any) => p.url)).toEqual([photo("t1")]);
    expect(asBuyer.j.listing.shop.phone).toBeNull(); // phone hidden unless the seller chooses to show it
    expect(asBuyer.j.listing.views).toBeUndefined(); // stats are for the seller only
    expect((await http("POST", "/vyapora/listings", farmer, { category: "fruits_vegetables", title: "Bad price", unit: "kg", retailPricePaise: 100, bulkPricePaise: 200 })).status).toBe(400);
  });

  it("search finds by word, category and district; nearby first", async () => {
    await http("PUT", "/vyapora/shop/me", shopkeeper, { name: "Lakshmi Kirana", sellerType: "shop", state: "Telangana", district: "Warangal" });
    await http("POST", "/vyapora/listings", shopkeeper, { category: "fruits_vegetables", title: "Tomatoes from Warangal", unit: "kg", retailPricePaise: 2500 });
    const s = await http("GET", "/vyapora/listings?q=tomato&nearDistrict=Nellore&sort=nearby", buyer);
    const titles = s.j.items.map((i: any) => i.title);
    expect(titles.indexOf("Fresh tomatoes")).toBeLessThan(titles.indexOf("Tomatoes from Warangal"));
    const d = await http("GET", "/vyapora/listings?category=fruits_vegetables&district=warangal", buyer);
    expect(d.j.items.every((i: any) => i.district === "Warangal")).toBe(true);
  });

  it("enquiry → lead for the seller → shared chat; repeat within a day reuses it", async () => {
    const e = await http("POST", `/vyapora/listings/${tomatoId}/enquire`, buyer, { quantity: 200, message: "Need 200 kg for my shop" });
    expect(e.j.conversationId).toBe(`dm-${[buyer, farmer].sort().join(":")}`);
    const again = await http("POST", `/vyapora/listings/${tomatoId}/enquire`, buyer, { message: "hello again" });
    expect(again.j.already).toBe(true);
    const leads = await http("GET", "/vyapora/enquiries?role=seller", farmer);
    expect(leads.j.enquiries[0]).toMatchObject({ quantity: 200, listingTitle: "Fresh tomatoes" });
    expect((await pool.query(`SELECT 1 FROM notifications WHERE recipient_user_id=$1 AND type='vyapora_enquiry'`, [farmer])).rowCount).toBe(1);
    expect((await http("POST", `/vyapora/listings/${tomatoId}/enquire`, farmer, { message: "me" })).status).toBe(400);
  });

  it("reviews only after real contact", async () => {
    const farmShop = (await http("GET", "/vyapora/shop/me", farmer)).j.shop.shopId;
    expect((await http("POST", `/vyapora/shops/${farmShop}/review`, shopkeeper, { rating: 1, text: "fake" })).status).toBe(403);
    // A fresh enquiry isn't enough (Medium round 8); the seller answering it is.
    expect((await http("POST", `/vyapora/shops/${farmShop}/review`, buyer, { rating: 5, text: "Good quality" })).status).toBe(403);
    const lead = (await http("GET", "/vyapora/enquiries?role=seller", farmer)).j.enquiries[0];
    await http("POST", `/vyapora/enquiries/${lead.id}/status`, farmer, { status: "replied" });
    expect((await http("POST", `/vyapora/shops/${farmShop}/review`, buyer, { rating: 5, text: "Good quality" })).status).toBe(200);
    const shop = await http("GET", `/vyapora/shops/${farmShop}`, shopkeeper);
    expect(shop.j.shop).toMatchObject({ rating: 5, ratingCount: 1 });
  });

  it("requirement → nearby sellers told → quote → chat → accept", async () => {
    const r = await http("POST", "/vyapora/requirements", buyer, { category: "fruits_vegetables", title: "Need tomatoes weekly", quantity: 500, unit: "kg", targetPricePaise: 2000, district: "Nellore", state: "Andhra Pradesh" });
    expect(r.status).toBe(201);
    const reqId = r.j.requirement.id;
    expect((await pool.query(`SELECT 1 FROM notifications WHERE recipient_user_id=$1 AND type='vyapora_requirement'`, [farmer])).rowCount).toBe(1);
    expect((await pool.query(`SELECT 1 FROM notifications WHERE recipient_user_id=$1 AND type='vyapora_requirement'`, [shopkeeper])).rowCount).toBe(0); // other district
    const open = await http("GET", "/vyapora/requirements?district=Nellore", farmer);
    expect(open.j.requirements.some((x: any) => x.id === reqId)).toBe(true);
    const qt = await http("POST", `/vyapora/requirements/${reqId}/quotes`, farmer, { pricePaise: 2100, quantity: 500, message: "Can deliver Fridays" });
    expect(qt.j.conversationId).toBeTruthy();
    expect((await http("GET", `/vyapora/requirements/${reqId}/quotes`, farmer)).status).toBe(404); // only the buyer sees quotes
    const quotes = await http("GET", `/vyapora/requirements/${reqId}/quotes`, buyer);
    expect(quotes.j.quotes[0]).toMatchObject({ pricePaise: 2100, shop: { name: "Ramaiah Farms" } });
    expect((await http("POST", `/vyapora/quotes/${quotes.j.quotes[0].id}/respond`, buyer, { action: "accepted" })).status).toBe(200);
    expect((await http("POST", "/vyapora/requirements", buyer, { category: "other_products", title: "Need a pistol", quantity: 1, unit: "piece" })).j.code).toBe("BANNED_ITEM");
  });

  it("group buy: join, target reached tells everyone, organiser sees members", async () => {
    const g = await http("POST", "/vyapora/group-buys", shopkeeper, { category: "kirana", title: "Sunflower oil, 15 L tins", unit: "box", targetQty: 50, myQty: 20, deadline: "2099-01-01", district: "Warangal" });
    expect(g.status).toBe(201);
    const gid = g.j.groupBuy.id;
    const j = await http("POST", `/vyapora/group-buys/${gid}/join`, buyer, { quantity: 30 });
    expect(j.j.groupBuy).toMatchObject({ totalQty: 50, reached: true, myQty: 30 });
    expect(j.j.groupBuy.members).toBeUndefined();
    expect((await pool.query(`SELECT 1 FROM notifications WHERE type='vyapora_group_reached' AND recipient_user_id = ANY($1)`, [[buyer, shopkeeper]])).rowCount).toBe(2);
    const mine = await http("GET", "/vyapora/group-buys?mine=1", shopkeeper);
    expect(mine.j.groupBuys[0].members.length).toBe(2);
    expect((await http("POST", `/vyapora/group-buys/${gid}/join`, shopkeeper, { quantity: 0 })).status).toBe(400);
  });

  it("saved listings and seller stats", async () => {
    await http("POST", `/vyapora/listings/${tomatoId}/save`, buyer, { saved: true });
    expect((await http("GET", "/vyapora/listings?saved=1", buyer)).j.items.map((i: any) => i.id)).toEqual([tomatoId]);
    const me = await http("GET", "/vyapora/shop/me", farmer);
    expect(me.j.stats).toMatchObject({ listings: 1, leads30: 1, newLeads: 0, quotes30: 1, rating: 5 });
    expect(me.j.stats.views).toBeGreaterThan(0);
  });

  it("3 reports hide a listing; block hides both ways", async () => {
    const l = await http("POST", "/vyapora/listings", shopkeeper, { category: "kirana", title: "Rice bags 25 kg", unit: "bag", retailPricePaise: 120000 });
    for (const u of [r1, r2, r3]) await http("POST", "/vyapora/report", u, { listingId: l.j.listing.id, reason: "fake_listing" });
    expect((await http("GET", `/vyapora/listings/${l.j.listing.id}`, buyer)).status).toBe(404);
    expect((await http("GET", `/vyapora/listings/${l.j.listing.id}`, shopkeeper)).j.listing.status).toBe("hidden");
    const lead = (await http("GET", "/vyapora/enquiries?role=seller", farmer)).j.enquiries[0];
    expect((await http("POST", "/vyapora/block", farmer, { enquiryId: lead.id })).status).toBe(200);
    expect((await http("GET", `/vyapora/listings/${tomatoId}`, buyer)).status).toBe(404);
    expect((await http("GET", "/vyapora/listings?q=tomato", buyer)).j.items.some((i: any) => i.id === tomatoId)).toBe(false);
    expect((await http("POST", `/vyapora/listings/${tomatoId}/enquire`, buyer, { message: "hi" })).status).toBe(404);
  });
});
