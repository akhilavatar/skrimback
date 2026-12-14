// -----------------------------------------------------------------------------
// PART 42 — Vyapora categories v2: one shared catalogue (61 categories, 13
// languages, listing types, sub-categories, detail fields) and each user's
// own view (shown/hidden/pinned per buyer/seller, private folders,
// category suggestions). One user's choices never change anyone else's view.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 42 — Vyapora categories", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [seller, buyer, other] = ["seller", "buyer", "other"].map((n) => `part42-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  let tractorId = "";
  let shirtId = "";

  beforeAll(async () => {
    server = await getTestServer();
    await http("PUT", "/vyapora/shop/me", seller, { name: `Part42 Farm ${stamp}`, sellerType: "farmer", state: "Andhra Pradesh", district: "Nellore" });
  });
  afterAll(async () => {
    await pool.query("DELETE FROM vyapora_listings WHERE seller_id LIKE 'part42-%'").catch(() => {});
    await pool.query("DELETE FROM vyapora_shops WHERE user_id LIKE 'part42-%'").catch(() => {});
    for (const t of ["vyapora_category_prefs", "vyapora_user_settings", "vyapora_folders", "vyapora_category_suggestions"]) {
      await pool.query(`DELETE FROM ${t} WHERE user_id LIKE 'part42-%'`).catch(() => {});
    }
  });

  it("catalogue: 61 official categories in 13 languages, nothing banned", async () => {
    const en = (await http("GET", "/vyapora/catalog", buyer)).j;
    expect(en.categories.length).toBe(61);
    expect(en.languages.length).toBe(13);
    expect(en.groups.length).toBe(6);
    const ids = en.categories.map((c: any) => c.id);
    for (const added of ["livestock", "handicrafts", "farm_labour", "kirana", "homemade_foods", "electrician_plumber"]) expect(ids).toContain(added);
    for (const left of ["pharmaceuticals", "meat", "fuel_energy", "jobs", "agriculture", "tractors"]) expect(ids).not.toContain(left);
    const fm = en.categories.find((c: any) => c.id === "farm_machinery");
    expect(fm.listingTypes).toEqual(["b2b", "b2c", "rental", "service"]);
    expect(fm.attributes.map((a: any) => a.key)).toContain("horsepower");
    const te = (await http("GET", "/vyapora/catalog?lang=te", buyer)).j;
    expect(te.categories.find((c: any) => c.id === "fruits_vegetables").label).toBe("పండ్లు & కూరగాయలు");
    expect(te.categories.find((c: any) => c.id === "fruits_vegetables").labelEn).toBe("Fruits & Vegetables");
    expect(te.presets.find((p: any) => p.id === "farmer").label).toBe("రైతు");
  });

  it("listings must use an allowed type, a matching sub-category and valid details", async () => {
    const bad = await http("POST", "/vyapora/listings", seller, { category: "kirana", listingType: "rental", title: "Rice bags", unit: "bag", retailPricePaise: 100000 });
    expect(bad.status).toBe(400);
    expect(bad.j.code).toBe("BAD_CATEGORY");
    expect((await http("POST", "/vyapora/listings", seller, { category: "farm_machinery", subcategory: "fruits_vegetables.tomato", title: "Wrong sub", unit: "day" })).status).toBe(400);
    expect((await http("POST", "/vyapora/listings", seller, { category: "vehicles", attributes: { fuel: "rocket" }, title: "Odd bike", unit: "piece" })).status).toBe(400);
    const ok = await http("POST", "/vyapora/listings", seller, {
      category: "farm_machinery", listingType: "rental", subcategory: "farm_machinery.tractor", title: "Tractor for hire with driver",
      unit: "day", retailPricePaise: 250000, attributes: { brand: "Mahindra", horsepower: 45, condition: "used", km_driven: 99 },
    });
    expect(ok.status).toBe(201);
    expect(ok.j.listing).toMatchObject({ listingType: "rental", kind: "service", subcategory: "farm_machinery.tractor", attributes: { brand: "Mahindra", horsepower: 45, condition: "used" } });
    expect(ok.j.listing.attributes.km_driven).toBeUndefined(); // tractors don't use that field
    tractorId = ok.j.listing.id;
    const tom = await http("POST", "/vyapora/listings", seller, { category: "fruits_vegetables", subcategory: "fruits_vegetables.tomato", title: `Desi crop ${stamp}`, unit: "kg", retailPricePaise: 2500 });
    expect(tom.j.listing.listingType).toBe("b2c");
    const shirt = await http("POST", "/vyapora/listings", seller, { category: "clothing", title: `Cotton shirts ${stamp}`, unit: "piece", retailPricePaise: 39900 });
    shirtId = shirt.j.listing.id;
  });

  it("search finds listings by category / sub-category name in any language", async () => {
    for (const word of ["టమాటా", "टमाटर", "tomato"]) {
      const r = await http("GET", `/vyapora/listings?q=${encodeURIComponent(word)}&sellerId=${seller}`, buyer);
      expect(r.j.items.map((i: any) => i.title)).toContain(`Desi crop ${stamp}`);
    }
    const rent = await http("GET", `/vyapora/listings?listingType=rental&sellerId=${seller}`, buyer);
    expect(rent.j.items.map((i: any) => i.id)).toEqual([tractorId]);
  });

  it("my categories: hiding only changes my own view", async () => {
    const start = (await http("GET", "/vyapora/me/categories", buyer)).j;
    expect(start.buyer.setUp).toBe(false);
    expect(start.buyer.items.every((i: any) => i.visible)).toBe(true);
    const saved = await http("PUT", "/vyapora/me/categories/buyer", buyer, {
      items: [{ categoryId: "farm_machinery", visible: true, pinned: true }, { categoryId: "fruits_vegetables", visible: true }, { categoryId: "clothing", visible: false }],
    });
    expect(saved.j.buyer.setUp).toBe(true);
    expect(saved.j.buyer.items[0]).toMatchObject({ categoryId: "farm_machinery", pinned: true, visible: true });
    expect(saved.j.buyer.items.find((i: any) => i.categoryId === "clothing").visible).toBe(false);
    expect(saved.j.buyer.items.find((i: any) => i.categoryId === "beauty").visible).toBe(false); // not picked → hidden
    expect(saved.j.seller.customised).toBe(false); // seller side untouched

    const mine = await http("GET", "/vyapora/listings?personal=1&sort=newest&limit=60", buyer);
    expect(mine.j.items.map((i: any) => i.id)).not.toContain(shirtId);
    expect(mine.j.items.map((i: any) => i.id)).toContain(tractorId);
    // searching still finds it, and another user still sees it in their feed
    expect((await http("GET", `/vyapora/listings?q=${encodeURIComponent("Cotton shirts " + stamp)}&personal=1`, buyer)).j.items.map((i: any) => i.id)).toContain(shirtId);
    expect((await http("GET", "/vyapora/listings?personal=1&sort=newest&limit=60", other)).j.items.map((i: any) => i.id)).toContain(shirtId);
    // the shared catalogue is unchanged
    expect((await http("GET", "/vyapora/catalog", other)).j.categories.length).toBe(61);

    expect((await http("PUT", "/vyapora/me/categories/buyer", buyer, { items: [{ categoryId: "clothing", visible: false }] })).status).toBe(400);
    const reset = await http("POST", "/vyapora/me/categories/buyer/reset", buyer);
    expect(reset.j.buyer.items.every((i: any) => i.visible)).toBe(true);
  });

  it("language choice is remembered and drives the catalogue", async () => {
    expect((await http("PUT", "/vyapora/me/language", buyer, { language: "xx" })).status).toBe(400);
    expect((await http("PUT", "/vyapora/me/language", buyer, { language: "hi" })).j.language).toBe("hi");
    const cat = (await http("GET", "/vyapora/catalog", buyer)).j;
    expect(cat.language).toBe("hi");
    expect(cat.categories.find((c: any) => c.id === "dairy").label).toBe("डेयरी उत्पाद");
  });

  it("private folders: one level deep, deleting never touches listings", async () => {
    const f = await http("POST", "/vyapora/folders", buyer, { name: "My Farm" });
    expect(f.status).toBe(201);
    const sub = await http("POST", "/vyapora/folders", buyer, { name: "Machines", parentId: f.j.id });
    expect((await http("POST", "/vyapora/folders", buyer, { name: "Too deep", parentId: sub.j.id })).status).toBe(400);
    await http("POST", `/vyapora/folders/${sub.j.id}/items`, buyer, { type: "listing", itemId: tractorId });
    const withCat = await http("POST", `/vyapora/folders/${f.j.id}/items`, buyer, { type: "category", itemId: "seeds_fertilizers" });
    const machines = withCat.j.folders.find((x: any) => x.id === sub.j.id);
    expect(machines.items[0]).toMatchObject({ type: "listing", id: tractorId, available: true });
    expect((await http("POST", `/vyapora/folders/${f.j.id}/items`, buyer, { type: "category", itemId: "made_up" })).status).toBe(400);
    // someone else can't touch my folder
    expect((await http("DELETE", `/vyapora/folders/${f.j.id}`, other)).status).toBe(404);
    const del = await http("DELETE", `/vyapora/folders/${f.j.id}`, buyer);
    expect(del.j.folders).toEqual([]);
    expect((await http("GET", `/vyapora/listings/${tractorId}`, buyer)).status).toBe(200);
  });

  it("category suggestions wait for review; banned items are refused", async () => {
    const s = await http("POST", "/vyapora/category-suggestions", buyer, { name: "Bee keeping & honey", note: "Many farmers here" });
    expect(s.status).toBe(201);
    expect(s.j.suggestions[0]).toMatchObject({ name: "Bee keeping & honey", status: "pending" });
    expect((await http("POST", "/vyapora/category-suggestions", buyer, { name: "Country liquor" })).status).toBe(400);
    expect((await http("GET", "/vyapora/catalog", buyer)).j.categories.some((c: any) => /bee/i.test(c.labelEn))).toBe(false);
  });
});
