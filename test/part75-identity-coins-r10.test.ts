// -----------------------------------------------------------------------------
// PART 75 — Medium round 10 (Identity, Coins, Promote, Creator): blocked
// profiles are hidden, profile links and photos are checked, ratings need a
// real connection, self-reactions don't farm missions, payout ids are masked.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { giveAdultDob } from "./helpers/adultDob.js";
import { normalizeProfileLinkUrl } from "../src/validators/userProfileSchemas.js";
import { maskUpiId } from "../src/identityExtrasRegistry.js";
import { maybeCreditCoinPackPurchase, getBalance } from "../src/services/coinsService.js";
import { config } from "../src/config.js";

describe("Part 75 — identity and coins round 10", () => {
  let server: TestServerHandle;
  const tag = `p75${Date.now().toString(36)}`;
  const a = `${tag}-a`;
  const b = `${tag}-b`;
  const c = `${tag}-c`;
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  beforeAll(async () => {
    server = await getTestServer();
    for (const [who, name] of [[a, `${tag}a`], [b, `${tag}b`], [c, `${tag}c`]]) {
      expect((await http(who, "PATCH", "/users/me", { username: name, displayName: name })).status).toBe(200);
    }
    await giveAdultDob(a, b, c);
  });
  afterAll(async () => {
    await pool.query("DELETE FROM blocked_users WHERE blocker_id LIKE 'p75%'").catch(() => {});
    await pool.query("DELETE FROM follows WHERE follower_id LIKE 'p75%'").catch(() => {});
    await pool.query("DELETE FROM creator_ratings WHERE rater_user_id LIKE 'p75%'").catch(() => {});
    await pool.query("DELETE FROM creator_payout_methods WHERE user_id LIKE 'p75%'").catch(() => {});
    await pool.query("DELETE FROM coin_transactions WHERE user_id LIKE 'p75%'").catch(() => {});
    await pool.query("DELETE FROM coin_balances WHERE user_id LIKE 'p75%'").catch(() => {});
    await pool.query("DELETE FROM payment_orders WHERE user_id LIKE 'p75%'").catch(() => {});
    await pool.query("DELETE FROM users WHERE user_id LIKE 'p75%'").catch(() => {});
  });

  it("a block hides the profile from both sides", async () => {
    expect((await http(b, "GET", `/users/${tag}a`)).status).toBe(200);
    await pool.query("INSERT INTO blocked_users (blocker_id, blocked_id) VALUES ($1, $2)", [a, b]);
    expect((await http(b, "GET", `/users/${tag}a`)).status).toBe(404);
    // Improvements round 8 (SET-I03): the blocker gets a name-only Blocked
    // page (to unblock from), never the profile itself.
    const mine = await http(a, "GET", `/users/${tag}b`);
    expect(mine.status).toBe(200);
    expect(mine.j.blockedByMe).toBe(true);
    expect(mine.j.profile.bio).toBeUndefined();
    expect((await http(a, "GET", `/users/${tag}a`)).status).toBe(200);
  });

  it("profile links must be web addresses", async () => {
    expect(normalizeProfileLinkUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeProfileLinkUrl("example.com/me")).toBe("https://example.com/me");
    expect(normalizeProfileLinkUrl("notalink")).toBeNull();
    const bad = await http(c, "PATCH", "/users/me", { links: [{ label: "Site", url: "javascript:alert(1)" }] });
    expect(bad.status).toBe(400);
    const ok = await http(c, "PATCH", "/users/me", { links: [{ label: "Site", url: "example.com" }] });
    expect(ok.status).toBe(200);
    expect(ok.j.profile.links[0].url).toBe("https://example.com/");
  });

  it("reserved names, empty names and outside photos are refused; a photo can be removed", async () => {
    expect((await http(c, "PATCH", "/users/me", { username: "admin" })).j.code).toBe("USERNAME_RESERVED");
    expect((await http(c, "PATCH", "/users/me", { displayName: "   " })).status).toBe(400);
    expect((await http(c, "PATCH", "/users/me", { avatarUrl: "javascript:alert(1)" })).status).toBe(400);
    await pool.query("UPDATE users SET avatar_url = 'https://old.example/a.png' WHERE user_id = $1", [c]);
    // the photo already saved is accepted again, so older profiles still save
    expect((await http(c, "PATCH", "/users/me", { avatarUrl: "https://old.example/a.png" })).status).toBe(200);
    const cleared = await http(c, "PATCH", "/users/me", { avatarUrl: "" });
    expect(cleared.status).toBe(200);
    expect(cleared.j.profile.avatarUrl).toBeNull();
  });

  it("rating needs a connection, a real person and no block", async () => {
    expect((await http(c, "POST", `/creator-ratings/${a}`, { rating: 1 })).j.code).toBe("RATING_NEEDS_CONNECTION");
    expect((await http(c, "POST", `/creator-ratings/${tag}-ghost`, { rating: 1 })).status).toBe(404);
    expect((await http(b, "POST", `/creator-ratings/${a}`, { rating: 1 })).status).toBe(404);
    expect((await http(c, "POST", `/follows/${a}`)).status).toBeLessThan(300);
    expect((await http(c, "POST", `/creator-ratings/${a}`, { rating: 5 })).status).toBe(200);
  });

  it("the follow status of a whole list comes back in one call", async () => {
    const r = await http(c, "POST", "/users/follow-status/batch", { userIds: [a, b] });
    expect(r.status).toBe(200);
    expect(r.j.statuses[a]).toEqual({ isFollowing: true, isFollowedBy: false, isRequested: false });
    expect(r.j.statuses[b]).toEqual({ isFollowing: false, isFollowedBy: false, isRequested: false });
  });

  it("a profile shows real follower counts and the name check knows reserved names", async () => {
    // c follows a (from the rating test above)
    const r = await http(c, "GET", `/users/${tag}a`);
    expect(r.status).toBe(200);
    expect(r.j.followerCount).toBeGreaterThanOrEqual(1);
    expect(typeof r.j.followingCount).toBe("number");
    const reserved = await http(c, "GET", "/users/me/username-available?username=admin");
    expect(reserved.j.available).toBe(false);
    const own = await http(c, "GET", `/users/me/username-available?username=${tag}c`);
    expect(own.j.available).toBe(true);
  });

  it("reacting to your own post, or changing a reaction, doesn't farm Pulse Score", async () => {
    const post = await http(a, "POST", "/posts", { caption: `round 10 ${tag}` });
    expect(post.status).toBe(201);
    const id = post.j.post.id;
    const score = async () => (await http(a, "GET", "/user-stats/me")).j.pulseScore as number;
    const start = await score();
    await http(a, "PUT", `/reactions/pulse_post/${id}`, { reactionType: "pulse" });
    expect(await score()).toBe(start);
    await http(c, "PUT", `/reactions/pulse_post/${id}`, { reactionType: "pulse" });
    const afterOne = await score();
    expect(afterOne).toBeGreaterThan(start);
    await http(c, "PUT", `/reactions/pulse_post/${id}`, { reactionType: "blaze" });
    await http(c, "DELETE", `/reactions/pulse_post/${id}`);
    await http(c, "PUT", `/reactions/pulse_post/${id}`, { reactionType: "pulse" });
    expect(await score()).toBe(afterOne);
  });

  it("a coin pack is credited once even if the credit step runs again", async () => {
    const pack = config.coinPacks[0];
    const orderId = `order_${tag}`;
    await pool.query(
      `INSERT INTO payment_orders (order_id, user_id, purchase_type, amount, currency, status) VALUES ($1, $2, 'coin_pack', $3, $4, 'paid')`,
      [orderId, b, pack.amountPaise, pack.currency ?? "INR"],
    );
    const before = (await getBalance(b)).balance;
    await maybeCreditCoinPackPurchase(b, orderId, pack.amountPaise, pack.currency ?? "INR", "coin_pack");
    await maybeCreditCoinPackPurchase(b, orderId, pack.amountPaise, pack.currency ?? "INR", "coin_pack");
    expect((await getBalance(b)).balance).toBe(before + pack.coins);
  });

  it("the payout UPI id is masked when read back", async () => {
    expect(maskUpiId("akhil123@okaxis")).toBe("ak***@okaxis");
    const put = await http(a, "PUT", "/creator/payout-method", { upiId: "akhil123@okaxis" });
    expect(put.status).toBe(200);
    expect(put.j.payoutMethod.upiId).toBe("ak***@okaxis");
    const got = await http(a, "GET", "/creator/payout-method");
    expect(got.j.payoutMethod.upiId).toBe("ak***@okaxis");
    expect(JSON.stringify(got.j)).not.toContain("akhil123");
  });
});
