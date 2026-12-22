// -----------------------------------------------------------------------------
// PART 38 — Identity fixes: coin earn cap (security), banner theme + status on
// the profile, real username check, portfolio, payout UPI, Books page PDFs +
// bookmarks, Spark archive, tagged posts, regional boost, real typing
// indicator, India-time days, devices last-seen + stale retirement.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { giveAdultDob } from "./helpers/adultDob.js";
import { runStaleDevicesCheck } from "../src/jobs/staleDevicesJob.js";
import { joinRoom } from "./helpers/roomHelpers.js";

describe("Part 38 — Identity fixes", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [a, b, c] = ["a", "b", "c"].map((n) => `part38-${n}-${stamp}`);
  const unameA = `p38a${stamp}`.slice(0, 30);
  const unameB = `p38b${stamp}`.slice(0, 30);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    await giveAdultDob(a);
    await http("PATCH", "/users/me", a, { username: unameA, displayName: "Alpha", location: "Nellore, India" });
    await http("PATCH", "/users/me", b, { username: unameB, displayName: "Bravo", location: "Nellore, India" });
    await http("PATCH", "/users/me", c, { username: `p38c${stamp}`.slice(0, 30), displayName: "Charlie", location: "Delhi, India" });
  });
  afterAll(async () => {
    for (const q of [
      "DELETE FROM coin_transactions WHERE user_id LIKE 'part38-%'",
      "DELETE FROM coin_balances WHERE user_id LIKE 'part38-%'",
      "DELETE FROM portfolio_entries WHERE user_id LIKE 'part38-%'",
      "DELETE FROM creator_payout_methods WHERE user_id LIKE 'part38-%'",
      "DELETE FROM pdf_publications WHERE owner_user_id LIKE 'part38-%'",
      "DELETE FROM sparks WHERE author_user_id LIKE 'part38-%'",
      "DELETE FROM pulse_posts WHERE author_user_id LIKE 'part38-%'",
      "DELETE FROM devices WHERE user_id LIKE 'part38-%'",
      "DELETE FROM blocked_users WHERE blocker_id LIKE 'part38-%'",
    ]) await pool.query(q).catch(() => {});
  });

  it("coins: the phone can't mint coins (per-call max and India-day cap)", async () => {
    expect((await http("POST", "/skrimchat-coins/earn", a, { amount: 10_000_000, reason: "free" })).status).toBe(400);
    let total = 0;
    for (let i = 0; i < 45; i++) {
      const r = await http("POST", "/skrimchat-coins/earn", a, { amount: 5, reason: "gilli_danda" });
      if (r.status === 429) break;
      expect(r.status).toBe(200);
      total += r.j.credited ?? 0;
    }
    expect(total).toBeLessThanOrEqual(200);
    const rates = (await http("GET", "/skrimchat-coins/earn-rates", a)).j.rates;
    expect(rates.dailyMissionsTotal).toBeGreaterThan(0);
    expect(rates.gilliDanda).toEqual({ maxPerHit: 5, dailyCap: 200 });
  });

  it("banner theme + status are saved and seen by others; '' clears", async () => {
    const p = await http("PATCH", "/users/me", a, { bannerTheme: "diwali", statusMessage: "🎮 Gaming, back in 2h" });
    expect(p.status).toBe(200);
    const seen = (await http("GET", `/users/${unameA}`, b)).j.profile;
    expect(seen).toMatchObject({ bannerTheme: "diwali", statusMessage: "🎮 Gaming, back in 2h" });
    await http("PATCH", "/users/me", a, { statusMessage: "" });
    expect((await http("GET", "/users/me", a)).j.profile).toMatchObject({ bannerTheme: "diwali", statusMessage: null });
    expect((await http("PATCH", "/users/me", a, { bannerTheme: "bad theme!" })).status).toBe(400);
  });

  it("username check is real", async () => {
    expect((await http("GET", `/users/me/username-available?username=${unameB}`, a)).j.available).toBe(false);
    expect((await http("GET", `/users/me/username-available?username=${unameA}`, a)).j.available).toBe(true); // your own
    expect((await http("GET", `/users/me/username-available?username=free${stamp}`, a)).j.available).toBe(true);
    expect((await http("GET", `/users/me/username-available?username=ab`, a)).j.available).toBe(false);
  });

  it("portfolio: add / edit / reorder / delete, visible to others, hidden from blocked", async () => {
    const e1 = (await http("POST", "/users/me/portfolio", a, { title: "App", description: "x", externalLink: "https://github.com/a" })).j.entry;
    const e2 = (await http("POST", "/users/me/portfolio", a, { title: "Site" })).j.entry;
    expect((await http("POST", "/users/me/portfolio", a, { title: "Bad", externalLink: "javascript:alert(1)" })).status).toBe(400);
    expect((await http("PATCH", `/users/me/portfolio/${e1.id}`, a, { externalLink: "" })).j.entry.externalLink).toBeNull();
    const ordered = (await http("PUT", "/users/me/portfolio/order", a, { orderedIds: [e2.id, e1.id] })).j.entries;
    expect(ordered.map((e: any) => e.id)).toEqual([e2.id, e1.id]);
    expect((await http("GET", `/users/${a}/portfolio`, b)).j.entries).toHaveLength(2);
    expect((await http("DELETE", `/users/me/portfolio/${e1.id}`, b)).status).toBe(404); // not yours
    await pool.query(`INSERT INTO blocked_users (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [a, c]);
    expect((await http("GET", `/users/${a}/portfolio`, c)).status).toBe(404);
    expect((await http("DELETE", `/users/me/portfolio/${e1.id}`, a)).status).toBe(200);
  });

  it("payout UPI is saved and validated", async () => {
    expect((await http("PUT", "/creator/payout-method", a, { upiId: "not-a-upi" })).status).toBe(400);
    expect((await http("PUT", "/creator/payout-method", a, { upiId: "alpha@okaxis" })).j.payoutMethod.upiId).toBe("al***@okaxis");
    // Medium round 10 (CRT-B08): the full UPI id is never sent back.
    expect((await http("GET", "/creator/payout-method", a)).j.payoutMethod.upiId).toBe("al***@okaxis");
    expect((await http("GET", "/creator/payout-method", b)).j.payoutMethod).toBeNull();
  });

  it("Books page: publications + bookmarks", async () => {
    const pub = (await http("POST", "/publications", a, { title: "My Notes", fileUrl: "https://cdn.example.com/books/x.pdf", fileName: "x.pdf", sizeBytes: 1234 })).j.publication;
    expect(pub.title).toBe("My Notes");
    expect((await http("GET", "/publications/mine", a)).j.publications).toHaveLength(1);
    expect((await http("GET", `/users/${a}/publications`, b)).j.publications).toHaveLength(1);
    const bm = (await http("POST", `/publications/${pub.id}/bookmarks`, b, { pageIndex: 3 })).j.bookmark;
    expect(bm.label).toBe("Page 4");
    expect((await http("GET", `/publications/${pub.id}/bookmarks`, a)).j.bookmarks).toHaveLength(0); // each person's own
    expect((await http("GET", `/publications/${pub.id}/bookmarks`, b)).j.bookmarks).toHaveLength(1);
    expect((await http("DELETE", `/publications/${pub.id}`, b)).status).toBe(404);
    expect((await http("DELETE", `/publications/${pub.id}`, a)).status).toBe(200);
  });

  it("Spark archive lists your own expired Sparks only", async () => {
    const s1 = (await http("POST", "/sparks", a, { type: "text", textContent: "old", backgroundTheme: "neon" })).j.spark;
    await http("POST", "/sparks", a, { type: "text", textContent: "live", backgroundTheme: "neon" });
    await pool.query(`UPDATE sparks SET expires_at = now() - interval '1 hour' WHERE id = $1`, [s1.id]);
    const arch = (await http("GET", "/sparks/archived", a)).j.sparks;
    expect(arch.map((s: any) => s.id)).toEqual([s1.id]);
    expect((await http("GET", "/sparks/archived", b)).j.sparks).toEqual([]);
  });

  it("Tagged tab: posts that tagged you", async () => {
    await http("POST", "/posts", b, { caption: "with alpha", taggedUserIds: [a] });
    await http("POST", "/posts", b, { caption: "no tag" });
    const list = (await http("GET", `/posts?taggedUserId=${a}`, c)).j.posts;
    expect(list.map((p: any) => p.caption)).toEqual(["with alpha"]);
  });

  it("Regional boost: recent posts from your city come first", async () => {
    await pool.query(`DELETE FROM blocked_users WHERE blocker_id = $1`, [a]); // unblock c from the portfolio test
    await http("POST", "/posts", b, { caption: "nellore post" }); // same city as a
    await new Promise((r) => setTimeout(r, 30));
    await http("POST", "/posts", c, { caption: "delhi post newer" });
    const plain = (await http("GET", "/posts?limit=2", a)).j.posts.map((p: any) => p.caption);
    const boosted = (await http("GET", "/posts?limit=2&regionalBoost=1", a)).j.posts.map((p: any) => p.caption);
    expect(plain[0]).toBe("delhi post newer");
    expect(boosted[0]).not.toBe("delhi post newer");
  });

  it("devices: retired after STALE days unused, recent ones kept", async () => {
    await pool.query(
      `INSERT INTO devices (device_id, user_id, device_name, device_type, platform, status, registered_at, last_seen_at)
       VALUES ($1, $3, 'old', 'desktop', 'Web', 'active', now() - interval '200 days', now() - interval '200 days'),
              ($2, $3, 'new', 'desktop', 'Web', 'active', now(), now())`,
      [`old-${stamp}`, `new-${stamp}`, a],
    );
    await runStaleDevicesCheck();
    const r = await pool.query(`SELECT device_id, status FROM devices WHERE user_id = $1 ORDER BY device_id`, [a]);
    expect(Object.fromEntries(r.rows.map((x) => [x.device_id.split("-")[0], x.status]))).toEqual({ new: "active", old: "deactivated" });
    // used again → active again; someone else can't touch it
    expect((await http("POST", "/devices/me/seen", b, { deviceId: `old-${stamp}` })).j.updated).toBe(false);
    expect((await http("POST", "/devices/me/seen", a, { deviceId: `old-${stamp}` })).j.updated).toBe(true);
    expect((await pool.query(`SELECT status FROM devices WHERE device_id = $1`, [`old-${stamp}`])).rows[0].status).toBe("active");
  });

  it("typing indicator is relayed to the other person, not echoed back", async () => {
    const roomId = `p38-room-${stamp}`;
    const ca = await joinRoom(server.wsUrl, a, roomId, { inviteeIds: [b] });
    const cb = await joinRoom(server.wsUrl, b, roomId);
    ca.send({ type: "typing", isTyping: true });
    const got = await cb.waitFor((m: any) => m.type === "typing-update");
    expect(got).toMatchObject({ userId: a, isTyping: true });
    await new Promise((r) => setTimeout(r, 300));
    expect(ca.received.some((m: any) => m.type === "typing-update")).toBe(false);
    ca.close();
    cb.close();
  });
});
