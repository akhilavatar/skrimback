// -----------------------------------------------------------------------------
// PART 70 — Medium round 5: Sparks, Vibes and Discover (server side).
//
// Live against the real server and Postgres:
//   - SPK-B05: a Spark's photo or video must come from SkrimChat storage.
//   - SPK-B06: a collab partner must be a real, unblocked person who can see
//     the Spark; an unaccepted collab is hidden from everyone else.
//   - SPK-B07: an expired Spark's collab can't be answered.
//   - SPK-B15: a view of a Spark you can't see answers 404.
//   - SPK-B23: only public content can be re-shared, 3 times an hour per item.
//   - VIB-B15: deleting content deletes its notifications too.
// -----------------------------------------------------------------------------

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { freshUserId } from "./helpers/roomHelpers.js";
import { pool } from "../src/db/pool.js";

describe("Part 70 — Medium round 5 (Sparks, Vibes)", () => {
  let server: TestServerHandle;

  beforeAll(async () => {
    server = await getTestServer();
  });

  afterAll(async () => {
    await pool.query("DELETE FROM sparks WHERE author_user_id LIKE 'p70-%'");
    await pool.query("DELETE FROM vibes WHERE author_user_id LIKE 'p70-%'");
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'p70-%' OR actor_user_id LIKE 'p70-%'");
    await pool.query("DELETE FROM blocked_users WHERE blocker_id LIKE 'p70-%'");
    await pool.query("DELETE FROM follows WHERE follower_id LIKE 'p70-%' OR followee_id LIKE 'p70-%'");
    await pool.query("DELETE FROM users WHERE user_id LIKE 'p70-%'");
  });

  const auth = (u: string) => ({ Authorization: `Bearer ${signAccessToken({ subject: u })}` });
  const post = (path: string, u: string, body: unknown) =>
    fetch(`${server.baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...auth(u) },
      body: JSON.stringify(body),
    });
  const get = (path: string, u: string) => fetch(`${server.baseUrl}${path}`, { headers: auth(u) });
  const del = (path: string, u: string) => fetch(`${server.baseUrl}${path}`, { method: "DELETE", headers: auth(u) });
  const user = async (prefix: string, isPrivate = false) => {
    const id = freshUserId(prefix);
    await pool.query(
      `INSERT INTO users (user_id, is_private) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET is_private = $2`,
      [id, isPrivate],
    );
    return id;
  };

  it("rejects a Spark photo that isn't from SkrimChat storage (SPK-B05; test server has no S3, so plain http is the foreign case)", async () => {
    const author = await user("p70-media");
    const res = await post("/sparks", author, { type: "image", mediaUrl: "http://evil.example.com/x.jpg" });
    expect(res.status).toBe(400);
  });

  describe("collab partner (SPK-B06)", () => {
    it("refuses yourself, someone unknown and someone blocked", async () => {
      const author = await user("p70-collab-a");
      expect((await post("/sparks", author, { type: "text", textContent: "hi", collabPartnerUserId: author })).status).toBe(400);
      expect((await post("/sparks", author, { type: "text", textContent: "hi", collabPartnerUserId: "p70-nobody-xyz" })).status).toBe(404);
      const blocked = await user("p70-collab-blocked");
      await pool.query(`INSERT INTO blocked_users (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [blocked, author]);
      expect((await post("/sparks", author, { type: "text", textContent: "hi", collabPartnerUserId: blocked })).status).toBe(404);
    });

    it("needs a followers-only partner to follow the author", async () => {
      const author = await user("p70-collab-f");
      const partner = await user("p70-collab-fp");
      const body = { type: "text", textContent: "hi", visibility: "followers", collabPartnerUserId: partner };
      expect((await post("/sparks", author, body)).status).toBe(400);
      await pool.query(`INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [partner, author]);
      expect((await post("/sparks", author, body)).status).toBe(201);
    });

    it("hides an unaccepted collab from other viewers", async () => {
      const author = await user("p70-mask-a");
      const partner = await user("p70-mask-p");
      const other = await user("p70-mask-o");
      const res = await post("/sparks", author, { type: "text", textContent: "duo", collabPartnerUserId: partner });
      expect(res.status).toBe(201);
      const { spark } = await res.json();
      const asOther = await (await get(`/sparks/${spark.id}`, other)).json();
      expect(asOther.spark.collabPartnerUserId ?? null).toBeNull();
      const asPartner = await (await get(`/sparks/${spark.id}`, partner)).json();
      expect(asPartner.spark.collabPartnerUserId).toBe(partner);
    });

    it("won't let the partner answer an expired Spark's collab (SPK-B07)", async () => {
      const author = await user("p70-exp-a");
      const partner = await user("p70-exp-p");
      const { spark } = await (await post("/sparks", author, { type: "text", textContent: "x", collabPartnerUserId: partner })).json();
      await pool.query(`UPDATE sparks SET expires_at = now() - interval '1 minute' WHERE id = $1`, [spark.id]);
      expect((await post(`/sparks/${spark.id}/collab-respond`, partner, { accept: true })).status).toBe(404);
    });
  });

  it("answers 404 to a view of a Spark you can't see (SPK-B15)", async () => {
    const author = await user("p70-view-a");
    const stranger = await user("p70-view-s");
    const { spark } = await (await post("/sparks", author, { type: "text", textContent: "close", visibility: "close_friends" })).json();
    expect((await post(`/content/spark/${spark.id}/view`, stranger, {})).status).toBe(404);
  });

  describe("re-share (SPK-B23)", () => {
    it("refuses a private account's content and a missing item", async () => {
      const author = await user("p70-rs-priv", true);
      const fan = await user("p70-rs-fan");
      await pool.query(`INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [fan, author]);
      const { spark } = await (await post("/sparks", author, { type: "text", textContent: "mine" })).json();
      const res = await post("/sparks", fan, {
        type: "text", textContent: "re", resharedFromContentType: "spark", resharedFromContentId: spark.id,
      });
      expect(res.status).toBe(403);
      const missing = await post("/sparks", fan, {
        type: "text", textContent: "re", resharedFromContentType: "spark", resharedFromContentId: "00000000-0000-0000-0000-000000000000",
      });
      expect(missing.status).toBe(404);
    });

    it("allows 3 re-shares of one item an hour, then 429", async () => {
      const author = await user("p70-rs-pub");
      const fan = await user("p70-rs-fan2");
      const { spark } = await (await post("/sparks", author, { type: "text", textContent: "public" })).json();
      const body = { type: "text", textContent: "re", resharedFromContentType: "spark", resharedFromContentId: spark.id };
      for (let i = 0; i < 3; i++) expect((await post("/sparks", fan, body)).status).toBe(201);
      expect((await post("/sparks", fan, body)).status).toBe(429);
    });
  });

  it("deletes a Spark's notifications along with it (VIB-B15)", async () => {
    const author = await user("p70-notif-a");
    const fan = await user("p70-notif-f");
    const { spark } = await (await post("/sparks", author, { type: "text", textContent: "orig" })).json();
    expect((await post("/sparks", fan, {
      type: "text", textContent: "re", resharedFromContentType: "spark", resharedFromContentId: spark.id,
    })).status).toBe(201);
    const before = await pool.query(`SELECT 1 FROM notifications WHERE content_type = 'spark' AND content_id = $1`, [spark.id]);
    expect(before.rowCount).toBeGreaterThan(0);
    expect((await del(`/sparks/${spark.id}`, author)).status).toBe(200);
    const after = await pool.query(`SELECT 1 FROM notifications WHERE content_type = 'spark' AND content_id = $1`, [spark.id]);
    expect(after.rowCount).toBe(0);
  });
});
