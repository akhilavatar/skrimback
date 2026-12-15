// -----------------------------------------------------------------------------
// PART 73 — Medium round 8: Vyapora and Books.
//   VYA-B03 shops by public id (no account ids), VYA-B18 real dates only,
//   VYA-B14/B17/B20 quote rules, VYA-B19 review gate / reply / report,
//   VYA-B27 one report per thing, VYA-B26 group buy cap, expiry, notices,
//   BOK-B02 PDF upload size, BOK-B06 author id check and locked chapters.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { todayIndia } from "../src/services/vyaporaService.js";

describe("Part 73 — Medium round 8 (Vyapora, Books)", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const id = (n: string) => `part73-${n}-${stamp}`;
  const [seller, seller2, buyer, r1, r2, r3, author, reader] = ["seller", "seller2", "buyer", "r1", "r2", "r3", "author", "reader"].map(id);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  let shopId = "";
  let listingId = "";

  beforeAll(async () => {
    server = await getTestServer();
  });
  afterAll(async () => {
    for (const q of [
      "DELETE FROM vyapora_group_buys WHERE organizer_id LIKE 'part73-%'",
      "DELETE FROM vyapora_quotes WHERE seller_id LIKE 'part73-%'",
      "DELETE FROM vyapora_requirements WHERE buyer_id LIKE 'part73-%'",
      "DELETE FROM vyapora_enquiries WHERE buyer_id LIKE 'part73-%'",
      "DELETE FROM vyapora_reviews WHERE reviewer_id LIKE 'part73-%'",
      "DELETE FROM vyapora_reports WHERE reporter_id LIKE 'part73-%'",
      "DELETE FROM vyapora_listings WHERE seller_id LIKE 'part73-%'",
      "DELETE FROM vyapora_shops WHERE user_id LIKE 'part73-%'",
      "DELETE FROM blocked_users WHERE blocker_id LIKE 'part73-%'",
      "DELETE FROM notifications WHERE recipient_user_id LIKE 'part73-%'",
      "DELETE FROM conversations WHERE conversation_id LIKE '%part73-%'",
      "DELETE FROM pulse_posts WHERE author_user_id LIKE 'part73-%'",
      "DELETE FROM books WHERE author_user_id LIKE 'part73-%'",
    ]) await pool.query(q).catch(() => {});
  });

  it("shops are opened by their public id; no account ids in answers (VYA-B03)", async () => {
    const s = await http("PUT", "/vyapora/shop/me", seller, { name: "Part73 Farms", sellerType: "farmer", state: "Andhra Pradesh", district: "Nellore" });
    expect(s.status).toBe(200);
    shopId = s.j.shop.shopId;
    expect(shopId).toMatch(/^s[0-9a-f]{16}$/);
    expect(s.j.shop.userId).toBeUndefined();
    await http("PUT", "/vyapora/shop/me", seller2, { name: "Part73 Traders", sellerType: "wholesaler", state: "Andhra Pradesh", district: "Nellore" });
    const l = await http("POST", "/vyapora/listings", seller, { category: "fruits_vegetables", title: "Part73 onions", unit: "kg", retailPricePaise: 4000 });
    listingId = l.j.listing.id;
    const v = await http("GET", `/vyapora/listings/${listingId}`, buyer);
    expect(v.j.listing.sellerId).toBeUndefined();
    expect(v.j.listing.shopId).toBe(shopId);
    expect((await http("GET", `/vyapora/shops/${seller}`, buyer)).status).toBe(404); // raw account id no longer works
    const page = await http("GET", `/vyapora/shops/${shopId}`, buyer);
    expect(page.j.shop.name).toBe("Part73 Farms");
    expect(JSON.stringify(page.j)).not.toContain(seller);
    const byShop = await http("GET", `/vyapora/listings?shopId=${shopId}`, buyer);
    expect(byShop.j.items.map((i: any) => i.id)).toEqual([listingId]);
    // Leads don't carry the buyer's account id either.
    await http("POST", `/vyapora/listings/${listingId}/enquire`, buyer, { message: "Need 50 kg" });
    const leads = await http("GET", "/vyapora/enquiries?role=seller", seller);
    expect(leads.j.enquiries[0].person.userId).toBeUndefined();
    expect(JSON.stringify(leads.j.enquiries[0].person)).not.toContain(buyer); // (the chat id is the app-wide chat id, not a Vyapora field)
  });

  it("dates must be real and not in the past (VYA-B18)", async () => {
    const base = { category: "fruits_vegetables", title: "Part73 need", quantity: 10, unit: "kg" };
    expect((await http("POST", "/vyapora/requirements", buyer, { ...base, neededBy: "2026-13-45" })).status).toBe(400);
    expect((await http("POST", "/vyapora/requirements", buyer, { ...base, neededBy: "2020-01-01" })).status).toBe(400);
    expect((await http("POST", "/vyapora/requirements", buyer, { ...base, neededBy: todayIndia() })).status).toBe(201);
    expect((await http("POST", "/vyapora/group-buys", buyer, { category: "kirana", title: "Part73 rice", unit: "bag", targetQty: 5, myQty: 1, deadline: "2026-02-30" })).status).toBe(400);
  });

  it("quotes: accept closes the request and declines the rest; answered quotes can't be re-sent (VYA-B14/B17/B20)", async () => {
    const r = await http("POST", "/vyapora/requirements", buyer, { category: "fruits_vegetables", title: "Part73 onions weekly", quantity: 100, unit: "kg", district: "Nellore", state: "Andhra Pradesh" });
    const reqId = r.j.requirement.id;
    expect((await http("POST", `/vyapora/requirements/${reqId}/quotes`, seller, { pricePaise: 3500, quantity: 100, validUntil: "2020-01-01" })).status).toBe(400);
    await http("POST", `/vyapora/requirements/${reqId}/quotes`, seller, { pricePaise: 3500, quantity: 100 });
    await http("POST", `/vyapora/requirements/${reqId}/quotes`, seller, { pricePaise: 3400, quantity: 100 }); // edit while waiting: no second notice
    await http("POST", `/vyapora/requirements/${reqId}/quotes`, seller2, { pricePaise: 3600, quantity: 100 });
    const notes = await pool.query(`SELECT 1 FROM notifications WHERE recipient_user_id=$1 AND type='vyapora_quote' AND metadata->>'requirementId' = $2`, [buyer, reqId]);
    expect(notes.rowCount).toBe(2);
    const quotes = (await http("GET", `/vyapora/requirements/${reqId}/quotes`, buyer)).j.quotes;
    const mine = quotes.find((q: any) => q.shop.shopId === shopId);
    expect((await http("POST", `/vyapora/quotes/${mine.id}/respond`, buyer, { action: "accepted" })).status).toBe(200);
    const st = await pool.query<{ seller_id: string; status: string }>(`SELECT seller_id, status FROM vyapora_quotes WHERE requirement_id=$1`, [reqId]);
    expect(Object.fromEntries(st.rows.map((x) => [x.seller_id, x.status]))).toEqual({ [seller]: "accepted", [seller2]: "declined" });
    expect((await pool.query(`SELECT status FROM vyapora_requirements WHERE id=$1`, [reqId])).rows[0].status).toBe("closed");
    expect((await pool.query(`SELECT 1 FROM notifications WHERE recipient_user_id=$1 AND type='vyapora_quote_response'`, [seller2])).rowCount).toBe(1);
    // Re-sending after an answer is refused (the requirement is closed too).
    await pool.query(`UPDATE vyapora_requirements SET status='open' WHERE id=$1`, [reqId]);
    expect((await http("POST", `/vyapora/requirements/${reqId}/quotes`, seller2, { pricePaise: 3000, quantity: 100 })).j.code).toBe("QUOTE_DECLINED");
    expect((await http("POST", `/vyapora/requirements/${reqId}/quotes`, seller, { pricePaise: 3000, quantity: 100 })).j.code).toBe("QUOTE_ACCEPTED");
  });

  it("reviews: real dealings only, banned words refused, seller reply, report hides (VYA-B19)", async () => {
    // seller2 never dealt with the buyer: refused. seller: accepted quote above, so allowed.
    const s2 = (await http("GET", "/vyapora/shop/me", seller2)).j.shop.shopId;
    expect((await http("POST", `/vyapora/shops/${s2}/review`, buyer, { rating: 1 })).status).toBe(403);
    expect((await http("POST", `/vyapora/shops/${shopId}/review`, buyer, { rating: 4, text: "selling ganja too" })).j.code).toBe("BANNED_WORD");
    const ok = await http("POST", `/vyapora/shops/${shopId}/review`, buyer, { rating: 4, text: "Good onions" });
    expect(ok.status).toBe(200);
    const rev = ok.j.reviews[0];
    expect(rev.reviewerId).toBeUndefined();
    expect(rev.isMine).toBe(true);
    expect((await http("POST", `/vyapora/reviews/${rev.id}/reply`, seller2, { text: "not mine" })).status).toBe(404);
    const reply = await http("POST", `/vyapora/reviews/${rev.id}/reply`, seller, { text: "Thank you!" });
    expect(reply.j.reviews[0].sellerReply).toBe("Thank you!");
    for (const u of [r1, r2, r3]) expect((await http("POST", "/vyapora/report", u, { reviewId: rev.id, reason: "rude" })).status).toBe(200);
    const page = await http("GET", `/vyapora/shops/${shopId}`, r1);
    expect(page.j.reviews).toEqual([]);
    expect(page.j.shop.ratingCount).toBe(0);
  });

  it("one report per person per thing; one thing per report (VYA-B27)", async () => {
    const a = await http("POST", "/vyapora/report", r1, { listingId, reason: "fake_listing" });
    expect(a.j.already).toBe(false);
    const b = await http("POST", "/vyapora/report", r1, { listingId, reason: "scam" });
    expect(b.j.already).toBe(true);
    expect((await pool.query(`SELECT 1 FROM vyapora_reports WHERE reporter_id=$1 AND listing_id=$2`, [r1, listingId])).rowCount).toBe(1);
    const req = (await pool.query<{ id: string }>(`SELECT id FROM vyapora_requirements WHERE buyer_id=$1 LIMIT 1`, [buyer])).rows[0].id;
    expect((await http("POST", "/vyapora/report", r2, { listingId, requirementId: req, reason: "scam" })).status).toBe(400);
    expect((await http("POST", "/vyapora/report", r2, { shopId: "s0000000000000000", reason: "scam" })).status).toBe(404);
  });

  it("group buy: capped at the target, expired after the deadline, members told on close (VYA-B26)", async () => {
    expect((await http("POST", "/vyapora/group-buys", seller2, { category: "kirana", title: "Part73 oil", unit: "box", targetQty: 10, myQty: 2, deadline: "2099-01-01", listingId: "00000000-0000-0000-0000-000000000000" })).status).toBe(400);
    const g = await http("POST", "/vyapora/group-buys", seller2, { category: "kirana", title: "Part73 oil", unit: "box", targetQty: 10, myQty: 2, deadline: "2099-01-01" });
    const gid = g.j.groupBuy.id;
    expect(g.j.groupBuy.organizer.userId).toBeUndefined();
    const over = await http("POST", `/vyapora/group-buys/${gid}/join`, buyer, { quantity: 9 });
    expect(over.j.code).toBe("GROUP_FULL");
    const [x, y] = await Promise.all([
      http("POST", `/vyapora/group-buys/${gid}/join`, buyer, { quantity: 8 }),
      http("POST", `/vyapora/group-buys/${gid}/join`, r1, { quantity: 8 }),
    ]);
    expect([x.status, y.status].sort()).toEqual([200, 409]); // only one fits
    const total = await pool.query<{ t: string }>(`SELECT sum(quantity) t FROM vyapora_group_buy_members WHERE group_id=$1`, [gid]);
    expect(Number(total.rows[0].t)).toBe(10);
    const mine = await http("GET", "/vyapora/group-buys?mine=1", seller2);
    expect(mine.j.groupBuys[0].members.every((m: any) => m.userId === undefined)).toBe(true);
    expect((await http("POST", `/vyapora/group-buys/${gid}/status`, seller2, { status: "closed" })).status).toBe(200);
    const joined = x.status === 200 ? buyer : r1;
    expect((await pool.query(`SELECT 1 FROM notifications WHERE recipient_user_id=$1 AND type='vyapora_group_closed'`, [joined])).rowCount).toBe(1);
    // An open group buy past its deadline shows as expired and can't be joined.
    const old = await pool.query<{ id: string }>(
      `INSERT INTO vyapora_group_buys (organizer_id, category, title, unit, target_qty, deadline) VALUES ($1,'kirana','Part73 old','box',5,'2020-01-01') RETURNING id`, [seller2]);
    await pool.query(`INSERT INTO vyapora_group_buy_members (group_id, user_id, quantity) VALUES ($1,$2,1)`, [old.rows[0].id, seller2]);
    const list = await http("GET", "/vyapora/group-buys?mine=1", seller2);
    expect(list.j.groupBuys.find((gb: any) => gb.id === old.rows[0].id).status).toBe("expired");
    expect((await http("POST", `/vyapora/group-buys/${old.rows[0].id}/join`, buyer, { quantity: 1 })).status).toBe(409);
  });

  it("block works by shop id or from a lead", async () => {
    const lead = (await http("GET", "/vyapora/enquiries?role=seller", seller)).j.enquiries[0];
    expect((await http("POST", "/vyapora/block", seller, { enquiryId: lead.id })).status).toBe(200);
    expect((await http("GET", `/vyapora/listings/${listingId}`, buyer)).status).toBe(404);
    expect((await http("POST", "/vyapora/block", r2, { userId: seller })).status).toBe(400);
  });

  it("books: author id checked, locked chapters hidden from readers (BOK-B06)", async () => {
    expect((await http("GET", "/skrim-books?authorId=bad%20id%27", reader)).status).toBe(400);
    const b = await http("POST", "/skrim-books", author, { title: "Part73 book" });
    const bookId = b.j.book.id;
    await pool.query(
      `INSERT INTO pulse_posts (author_user_id, caption, kind, title, book_id, chapter_number, unlock_at) VALUES ($1,'later','article','Ch 1',$2,1, now() + interval '2 days')`,
      [author, bookId]);
    const asReader = await http("GET", `/skrim-books/${bookId}`, reader);
    expect(asReader.j.book.chapters).toEqual([]);
    expect(asReader.j.book.chapterCount).toBe(0);
    const asAuthor = await http("GET", `/skrim-books/${bookId}`, author);
    expect(asAuthor.j.book.chapters.length).toBe(1);
  });

  it("book PDF uploads: PDF only, size given, at most 50 MB (BOK-B02)", async () => {
    const path = `books-media/${author}/x.pdf`;
    expect((await http("POST", "/media/presigned-url", author, { path, contentType: "application/octet-stream", contentLength: 1000 })).status).toBe(400);
    expect((await http("POST", "/media/presigned-url", author, { path, contentType: "application/pdf" })).status).toBe(400);
    expect((await http("POST", "/media/presigned-url", author, { path, contentType: "application/pdf", contentLength: 60 * 1024 * 1024 })).status).toBe(400);
    expect((await http("POST", "/media/presigned-url", author, { path, contentType: "application/pdf", contentLength: 1000 })).status).not.toBe(400);
  });
});
