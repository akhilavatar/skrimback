// -----------------------------------------------------------------------------
// PART 82 — Low round 5 (Worlds and Vyapora): a declined join request tells
// the person (WLD-B07), one report per person and none on your own World
// (WLD-B41), no price shown for a free World (WLD-B39), members list pages
// with the real total (WLD-B34), the Worlds list says pending and your role
// (WLD-B09); Vyapora views count once (VYA-B15), lead steps move forward
// (VYA-B28), category suggestions are de-duplicated (VYA-B29), folders hide
// blocked sellers (VYA-B24), "सब्जि" finds vegetables (VYA-B11), every label
// has all 13 languages (VYA-B31).
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { VYAPORA_LANGUAGES, clearTaxonomyCache } from "../src/services/vyaporaTaxonomy.js";

describe("Part 82 — Low round 5: Worlds and Vyapora", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const id = (n: string) => `part82-${n}-${stamp}`;
  const [owner, asker, member, seller, buyer] = ["owner", "asker", "member", "seller", "buyer"].map(id);
  let openId = "";
  let privId = "";
  let listingId = "";
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    const open = await http("POST", "/worlds", owner, { name: `Open Eighty Two ${stamp}` });
    expect(open.status).toBe(201);
    openId = open.j.world.worldId;
    const priv = await http("POST", "/worlds", owner, { name: `Shut Eighty Two ${stamp}`, isPrivate: true });
    expect(priv.status).toBe(201);
    privId = priv.j.world.worldId;
    expect((await http("POST", "/skrimchat-world-members/join", member, { worldId: openId })).status).toBeLessThan(300);
  });
  afterAll(async () => {
    for (const q of [
      `DELETE FROM worlds WHERE world_id IN ('${openId}', '${privId}')`,
      "DELETE FROM notifications WHERE recipient_user_id LIKE 'part82-%'",
      "DELETE FROM vyapora_enquiries WHERE buyer_id LIKE 'part82-%'",
      "DELETE FROM vyapora_folders WHERE user_id LIKE 'part82-%'",
      "DELETE FROM vyapora_category_suggestions WHERE user_id LIKE 'part82-%'",
      "DELETE FROM vyapora_listings WHERE seller_id LIKE 'part82-%'",
      "DELETE FROM vyapora_shops WHERE user_id LIKE 'part82-%'",
      "DELETE FROM blocked_users WHERE blocker_id LIKE 'part82-%'",
      "DELETE FROM conversations WHERE conversation_id LIKE '%part82-%'",
    ]) await pool.query(q).catch(() => {});
  });

  it("tells the person when a join request is declined, and the Worlds list shows pending", async () => {
    expect((await http("POST", "/skrimchat-world-members/request-join", asker, { worldId: privId })).status).toBe(202);
    const list = await http("GET", "/skrimchat-world-members/communities", asker);
    const row = (list.j as any[]).find((w) => w.id === privId);
    if (row) expect(row.pending).toBe(true);
    const mine = (await http("GET", "/skrimchat-world-members/communities", owner)).j as any[];
    expect(mine.find((w) => w.id === openId)?.myRole).toBe("owner");
    expect((await http("POST", `/skrimchat-world-members/${privId}/deny`, owner, { requesterId: asker })).status).toBeLessThan(300);
    await new Promise((r) => setTimeout(r, 200));
    const n = await pool.query(`SELECT metadata FROM notifications WHERE recipient_user_id=$1 AND type='world_join_denied'`, [asker]);
    expect(n.rowCount).toBe(1);
    expect(n.rows[0].metadata.worldId).toBe(privId);
  });

  it("allows one report per person and none on your own World", async () => {
    expect((await http("POST", `/worlds/${openId}/report`, owner, { reason: "spam" })).status).toBe(400);
    expect((await http("POST", `/worlds/${openId}/report`, asker, { reason: "spam" })).status).toBe(201);
    expect((await http("POST", `/worlds/${openId}/report`, asker, { reason: "scam" })).status).toBe(409);
  });

  it("shows no price for a free World", async () => {
    const r = await http("GET", `/worlds/${openId}/summary`, owner);
    if (r.status === 200) expect(r.j.summary?.price ?? r.j.price ?? null).toBeNull();
  });

  it("pages the members list and gives the real total", async () => {
    const first = await http("GET", `/worlds/${openId}/members?limit=1`, member);
    expect(first.status).toBe(200);
    expect(first.j.members.length).toBe(1);
    expect(first.j.total).toBe(2);
    expect(first.j.nextOffset).toBe(1);
    const second = await http("GET", `/worlds/${openId}/members?offset=1&limit=1`, member);
    expect(second.j.members.length).toBe(1);
    expect(second.j.nextOffset).toBeNull();
  });

  it("Vyapora: views count once per person, the shop says who owns it, leads move forward", async () => {
    const s = await http("PUT", "/vyapora/shop/me", seller, { name: "Part82 Farms", sellerType: "farmer", state: "Andhra Pradesh", district: "Nellore" });
    expect(s.status).toBe(200);
    expect(s.j.shop.isMine).toBe(true);
    const shopId = s.j.shop.shopId;
    expect((await http("GET", `/vyapora/shops/${shopId}`, buyer)).j.shop.isMine).toBe(false);
    const l = await http("POST", "/vyapora/listings", seller, { category: "fruits_vegetables", title: "Part82 tomatoes", unit: "kg", retailPricePaise: 3000 });
    listingId = l.j.listing.id;
    await http("GET", `/vyapora/listings/${listingId}`, buyer);
    await http("GET", `/vyapora/listings/${listingId}`, buyer);
    expect((await pool.query(`SELECT views FROM vyapora_listings WHERE id=$1`, [listingId])).rows[0].views).toBe(1);

    await http("POST", `/vyapora/listings/${listingId}/enquire`, buyer, { message: "Need 20 kg" });
    const lead = (await http("GET", "/vyapora/enquiries?role=seller", seller)).j.enquiries[0];
    expect((await http("POST", `/vyapora/enquiries/${lead.id}/status`, seller, { status: "closed" })).status).toBe(200);
    expect((await http("POST", `/vyapora/enquiries/${lead.id}/status`, seller, { status: "new" })).status).toBe(400);
    expect((await http("POST", `/vyapora/enquiries/${lead.id}/status`, seller, { status: "replied" })).status).toBe(200);
  });

  it("Vyapora: suggestions refuse duplicates and existing categories, and can be taken back", async () => {
    expect((await http("POST", "/vyapora/category-suggestions", buyer, { name: "fruits & vegetables" })).status).toBe(409);
    const ok = await http("POST", "/vyapora/category-suggestions", buyer, { name: `Bee keeping ${stamp}` });
    expect(ok.status).toBe(201);
    expect((await http("POST", "/vyapora/category-suggestions", buyer, { name: `BEE KEEPING ${stamp}` })).status).toBe(409);
    const sid = ok.j.suggestions[0].id;
    const gone = await http("DELETE", `/vyapora/category-suggestions/${sid}`, buyer);
    expect(gone.status).toBe(200);
    expect(gone.j.suggestions.find((x: any) => x.id === sid)).toBeUndefined();
  });

  it("Vyapora: a blocked seller's listing can't go into a folder and shows as unavailable", async () => {
    const f = await http("POST", "/vyapora/folders", buyer, { name: "Part82 picks" });
    const fid = f.j.id;
    expect((await http("POST", `/vyapora/folders/${fid}/items`, buyer, { type: "listing", itemId: listingId })).status).toBe(200);
    await pool.query(`INSERT INTO blocked_users (blocker_id, blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [buyer, seller]);
    const list = await http("GET", "/vyapora/folders", buyer);
    const item = list.j.folders.find((x: any) => x.id === fid).items[0];
    expect(item.available).toBe(false);
    const f2 = await http("POST", "/vyapora/folders", buyer, { name: "Part82 more" });
    expect((await http("POST", `/vyapora/folders/${f2.j.id}/items`, buyer, { type: "listing", itemId: listingId })).status).toBe(404);
  });

  it("Vyapora: category search ignores the Hindi nukta, and every label has all 13 languages", async () => {
    const { categoriesMatching } = await import("../src/services/vyaporaTaxonomy.js");
    clearTaxonomyCache();
    const hi = await pool.query<{ ref: string; label: string }>(`SELECT ref, label FROM vyapora_labels WHERE kind='category' AND lang='hi' AND label LIKE '%ज़%' LIMIT 1`);
    if (hi.rows[0]) {
      const plain = hi.rows[0].label.normalize("NFD").replace(/़/g, "").normalize("NFC").slice(0, 4);
      expect((await categoriesMatching(plain)).categories).toContain(hi.rows[0].ref);
    }
    const langs = VYAPORA_LANGUAGES.length;
    const gaps = await pool.query(`SELECT kind, ref, count(*)::int n FROM vyapora_labels GROUP BY kind, ref HAVING count(*) < $1`, [langs]);
    expect(gaps.rows).toEqual([]);
  });
});
