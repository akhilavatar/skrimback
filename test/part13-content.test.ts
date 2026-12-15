// -----------------------------------------------------------------------------
// PART 13 — Content persistence backend (src/contentRegistry.ts: pulse
// posts, sparks, vibes), live against the real server + real Postgres, no
// mocks.
//
// Covers: create/list/get/delete for all three content types; author-only
// delete enforcement; unauthenticated requests rejected 401; the
// sparks-expiry-filters-from-list behavior (the one genuinely load-bearing
// piece of TTL logic this phase introduces — a spark whose expires_at has
// passed must never appear in GET /sparks, even though its row still
// exists); and the sparks collab-respond flow, including the real
// notification it fires on accept.
// -----------------------------------------------------------------------------

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { freshUserId } from "./helpers/roomHelpers.js";
import { pool } from "../src/db/pool.js";

describe("Part 13 — Content persistence backend", () => {
  let server: TestServerHandle;

  beforeAll(async () => {
    server = await getTestServer();
  });

  afterAll(async () => {
    await pool.query("DELETE FROM pulse_posts WHERE author_user_id LIKE 'part13-%'");
    await pool.query("DELETE FROM sparks WHERE author_user_id LIKE 'part13-%'");
    await pool.query("DELETE FROM vibes WHERE author_user_id LIKE 'part13-%'");
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'part13-%' OR actor_user_id LIKE 'part13-%'");
  });

  function authHeaders(userId: string): Record<string, string> {
    return { Authorization: `Bearer ${signAccessToken({ subject: userId })}` };
  }

  async function postJson(path: string, userId: string | null, body?: unknown): Promise<Response> {
    return fetch(`${server.baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(userId ? authHeaders(userId) : {}) },
      body: JSON.stringify(body ?? {}),
    });
  }

  async function getJson(path: string, userId: string | null): Promise<Response> {
    return fetch(`${server.baseUrl}${path}`, { headers: userId ? authHeaders(userId) : {} });
  }

  async function deleteJson(path: string, userId: string): Promise<Response> {
    return fetch(`${server.baseUrl}${path}`, { method: "DELETE", headers: authHeaders(userId) });
  }

  // ---------------------------------------------------------------------
  // Auth
  // ---------------------------------------------------------------------

  it("rejects unauthenticated requests on every route with 401", async () => {
    expect((await postJson("/posts", null, { caption: "x" })).status).toBe(401);
    expect((await getJson("/posts", null)).status).toBe(401);
    expect((await postJson("/sparks", null, { type: "text", textContent: "x" })).status).toBe(401);
    expect((await getJson("/sparks", null)).status).toBe(401);
    expect((await postJson("/vibes", null, { videoUrl: "https://example.com/v.mp4" })).status).toBe(401);
    expect((await getJson("/vibes", null)).status).toBe(401);
  });

  // ---------------------------------------------------------------------
  // Pulse posts
  // ---------------------------------------------------------------------

  describe("Pulse posts", () => {
    it("creates, lists, gets, and deletes a post", async () => {
      const author = freshUserId("part13-post-author");

      const createRes = await postJson("/posts", author, {
        caption: "Aaj ka chai session",
        mediaUrl: "https://picsum.photos/400/400?random=part13",
        mediaKind: "image",
        audioContext: "♫ Trending Audio",
        mood: "chill",
      });
      expect(createRes.status).toBe(201);
      const createBody = await createRes.json();
      expect(createBody.success).toBe(true);
      const post = createBody.post;
      expect(post.authorUserId).toBe(author);
      expect(post.caption).toBe("Aaj ka chai session");
      expect(post.mediaKind).toBe("image");
      expect(post.mood).toBe("chill");
      // Phase 1 (Reactions) retrofitted reactionCounts to a real, full
      // 8-key zeroed object (see reactionsService.ts's
      // EMPTY_REACTION_COUNTS) — no longer the Phase 0b placeholder `{}`.
      expect(post.reactionCounts).toEqual({ pulse: 0, blaze: 0, lovii: 0, giggles: 0, omg: 0, feels: 0, mad: 0, clap: 0, nope: 0 });
      expect(post.myReaction).toBeNull();
      expect(post.commentCount).toBe(0);

      const listRes = await getJson("/posts", author);
      expect(listRes.status).toBe(200);
      const listBody = await listRes.json();
      expect(listBody.posts.some((p: { id: string }) => p.id === post.id)).toBe(true);

      const getRes = await getJson(`/posts/${post.id}`, author);
      expect(getRes.status).toBe(200);
      const getBody = await getRes.json();
      expect(getBody.post.id).toBe(post.id);

      const deleteRes = await deleteJson(`/posts/${post.id}`, author);
      expect(deleteRes.status).toBe(200);

      const getAfterDeleteRes = await getJson(`/posts/${post.id}`, author);
      expect(getAfterDeleteRes.status).toBe(404);
    });

    it("rejects a post with neither caption nor mediaUrl", async () => {
      const author = freshUserId("part13-post-empty");
      const res = await postJson("/posts", author, { mood: "chill" });
      expect(res.status).toBe(400);
    });

    it("only the author can delete their post (403 for anyone else)", async () => {
      const author = freshUserId("part13-post-owner");
      const outsider = freshUserId("part13-post-outsider");
      const createRes = await postJson("/posts", author, { caption: "mine" });
      const { post } = await createRes.json();

      const deleteRes = await deleteJson(`/posts/${post.id}`, outsider);
      expect(deleteRes.status).toBe(403);

      // Confirm the rejected delete really didn't happen.
      const getRes = await getJson(`/posts/${post.id}`, author);
      expect(getRes.status).toBe(200);
    });

    it("deleting a nonexistent post 404s", async () => {
      const res = await deleteJson("/posts/00000000-0000-0000-0000-000000000000", freshUserId("part13-post-ghost"));
      expect(res.status).toBe(404);
    });
  });

  // ---------------------------------------------------------------------
  // Sparks
  // ---------------------------------------------------------------------

  describe("Sparks", () => {
    it("creates, lists, gets, and deletes a text spark, with a real 24h expiresAt", async () => {
      const author = freshUserId("part13-spark-author");

      const createRes = await postJson("/sparks", author, { type: "text", textContent: "Still awake 😂", mood: "funny" });
      expect(createRes.status).toBe(201);
      const { spark } = await createRes.json();
      expect(spark.authorUserId).toBe(author);
      expect(spark.type).toBe("text");
      expect(spark.textContent).toBe("Still awake 😂");
      expect(spark.collabPartnerUserId).toBeNull();
      expect(spark.collabStatus).toBeNull();

      const createdAt = new Date(spark.createdAt).getTime();
      const expiresAt = new Date(spark.expiresAt).getTime();
      expect(expiresAt - createdAt).toBeGreaterThan(23.9 * 60 * 60 * 1000);
      expect(expiresAt - createdAt).toBeLessThan(24.1 * 60 * 60 * 1000);

      const listRes = await getJson("/sparks", author);
      const listBody = await listRes.json();
      expect(listBody.sparks.some((s: { id: string }) => s.id === spark.id)).toBe(true);

      const getRes = await getJson(`/sparks/${spark.id}`, author);
      expect(getRes.status).toBe(200);

      const deleteRes = await deleteJson(`/sparks/${spark.id}`, author);
      expect(deleteRes.status).toBe(200);
      const getAfterDeleteRes = await getJson(`/sparks/${spark.id}`, author);
      expect(getAfterDeleteRes.status).toBe(404);
    });

    it("rejects a text spark with no textContent, and an image spark with no mediaUrl", async () => {
      const author = freshUserId("part13-spark-invalid");
      expect((await postJson("/sparks", author, { type: "text" })).status).toBe(400);
      expect((await postJson("/sparks", author, { type: "image" })).status).toBe(400);
    });

    it("only the author can delete their spark (403 for anyone else)", async () => {
      const author = freshUserId("part13-spark-owner");
      const outsider = freshUserId("part13-spark-outsider");
      const createRes = await postJson("/sparks", author, { type: "text", textContent: "mine" });
      const { spark } = await createRes.json();

      const deleteRes = await deleteJson(`/sparks/${spark.id}`, outsider);
      expect(deleteRes.status).toBe(403);
    });

    // The one genuinely load-bearing TTL behavior this phase introduces:
    // an expired spark must never appear in a list call, even though its
    // row is never deleted (no sweep job — filtered at read time).
    it("excludes an expired spark from GET /sparks (and 404s on direct GET)", async () => {
      const author = freshUserId("part13-spark-expiry");
      const createRes = await postJson("/sparks", author, { type: "text", textContent: "about to expire" });
      const { spark } = await createRes.json();

      // Manually backdate expires_at, simulating a spark whose 24h window
      // has already passed.
      await pool.query("UPDATE sparks SET expires_at = now() - interval '1 hour' WHERE id = $1", [spark.id]);

      const listRes = await getJson("/sparks", author);
      const listBody = await listRes.json();
      expect(listBody.sparks.some((s: { id: string }) => s.id === spark.id)).toBe(false);

      const getRes = await getJson(`/sparks/${spark.id}`, author);
      expect(getRes.status).toBe(404);

      // The row itself still exists — this is a read-time filter, not a delete.
      const rowResult = await pool.query("SELECT id FROM sparks WHERE id = $1", [spark.id]);
      expect(rowResult.rowCount).toBe(1);
    });

    describe("Collab respond", () => {
      it("the invited partner can accept a pending collab, which notifies the initiator", async () => {
        const initiator = freshUserId("part13-collab-initiator");
        const partner = freshUserId("part13-collab-partner");
        // Medium round 5 (SPK-B06): collab partners must be real users.
        await pool.query(`INSERT INTO users (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [partner]);

        const createRes = await postJson("/sparks", initiator, {
          type: "text",
          textContent: "Best duo in the game!",
          collabPartnerUserId: partner,
        });
        expect(createRes.status).toBe(201);
        const { spark } = await createRes.json();
        expect(spark.collabPartnerUserId).toBe(partner);
        expect(spark.collabStatus).toBe("pending");

        const respondRes = await postJson(`/sparks/${spark.id}/collab-respond`, partner, { accept: true });
        expect(respondRes.status).toBe(200);
        const respondBody = await respondRes.json();
        expect(respondBody.spark.collabStatus).toBe("accepted");

        // The initiator should have received a real notification.
        const notifRes = await getJson("/notifications", initiator);
        const notifBody = await notifRes.json();
        const notif = notifBody.notifications.find((n: { contentId: string }) => n.contentId === spark.id);
        expect(notif).toBeDefined();
        expect(notif.type).toBe("spark_collab_accepted");
        expect(notif.actorUserId).toBe(partner);
        expect(notif.recipientUserId).toBe(initiator);
      });

      it("the invited partner can decline a pending collab (no notification fired)", async () => {
        const initiator = freshUserId("part13-collab-decline-initiator");
        const partner = freshUserId("part13-collab-decline-partner");
        // Medium round 5 (SPK-B06): collab partners must be real users.
        await pool.query(`INSERT INTO users (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [partner]);

        const createRes = await postJson("/sparks", initiator, {
          type: "text",
          textContent: "collab?",
          collabPartnerUserId: partner,
        });
        const { spark } = await createRes.json();

        const respondRes = await postJson(`/sparks/${spark.id}/collab-respond`, partner, { accept: false });
        expect(respondRes.status).toBe(200);
        const respondBody = await respondRes.json();
        expect(respondBody.spark.collabStatus).toBe("declined");

        const notifRes = await getJson("/notifications", initiator);
        const notifBody = await notifRes.json();
        expect(notifBody.notifications.some((n: { contentId: string }) => n.contentId === spark.id)).toBe(false);
      });

      it("rejects a collab-respond from anyone other than the invited partner (403)", async () => {
        const initiator = freshUserId("part13-collab-forbidden-initiator");
        const partner = freshUserId("part13-collab-forbidden-partner");
        // Medium round 5 (SPK-B06): collab partners must be real users.
        await pool.query(`INSERT INTO users (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [partner]);
        const outsider = freshUserId("part13-collab-forbidden-outsider");

        const createRes = await postJson("/sparks", initiator, {
          type: "text",
          textContent: "collab?",
          collabPartnerUserId: partner,
        });
        const { spark } = await createRes.json();

        const res = await postJson(`/sparks/${spark.id}/collab-respond`, outsider, { accept: true });
        expect(res.status).toBe(403);
      });

      it("rejects collab-respond on a non-collab spark (400)", async () => {
        const author = freshUserId("part13-collab-noncollab");
        const createRes = await postJson("/sparks", author, { type: "text", textContent: "no collab here" });
        const { spark } = await createRes.json();

        const res = await postJson(`/sparks/${spark.id}/collab-respond`, author, { accept: true });
        expect(res.status).toBe(400);
      });

      it("rejects a second response to an already-responded collab (409)", async () => {
        const initiator = freshUserId("part13-collab-double-initiator");
        const partner = freshUserId("part13-collab-double-partner");
        // Medium round 5 (SPK-B06): collab partners must be real users.
        await pool.query(`INSERT INTO users (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [partner]);

        const createRes = await postJson("/sparks", initiator, {
          type: "text",
          textContent: "collab?",
          collabPartnerUserId: partner,
        });
        const { spark } = await createRes.json();

        const firstRes = await postJson(`/sparks/${spark.id}/collab-respond`, partner, { accept: true });
        expect(firstRes.status).toBe(200);

        const secondRes = await postJson(`/sparks/${spark.id}/collab-respond`, partner, { accept: false });
        expect(secondRes.status).toBe(409);
      });
    });
  });

  // ---------------------------------------------------------------------
  // Vibes
  // ---------------------------------------------------------------------

  describe("Vibes", () => {
    it("creates, lists, gets, and deletes a vibe", async () => {
      const author = freshUserId("part13-vibe-author");

      const createRes = await postJson("/vibes", author, {
        videoUrl: "https://example.com/videos/part13.mp4",
        thumbnailUrl: "https://picsum.photos/seed/part13/500/900",
        caption: "Real vibe stream post",
        audioContext: "Original Audio",
        mood: "chill",
        creatorCountry: "IN",
        creatorState: "Maharashtra",
        creatorCity: "Mumbai",
        creatorLanguage: "Hindi",
      });
      expect(createRes.status).toBe(201);
      const { vibe } = await createRes.json();
      expect(vibe.authorUserId).toBe(author);
      expect(vibe.videoUrl).toBe("https://example.com/videos/part13.mp4");
      expect(vibe.creatorCountry).toBe("IN");
      expect(vibe.creatorCity).toBe("Mumbai");
      // Phase 1 (Reactions) retrofitted reactionCounts to a real, full
      // 8-key zeroed object (see reactionsService.ts's
      // EMPTY_REACTION_COUNTS) — no longer the Phase 0b placeholder `{}`.
      expect(vibe.reactionCounts).toEqual({ pulse: 0, blaze: 0, lovii: 0, giggles: 0, omg: 0, feels: 0, mad: 0, clap: 0, nope: 0 });
      expect(vibe.myReaction).toBeNull();
      expect(vibe.commentCount).toBe(0);

      const listRes = await getJson("/vibes", author);
      const listBody = await listRes.json();
      expect(listBody.vibes.some((v: { id: string }) => v.id === vibe.id)).toBe(true);

      const getRes = await getJson(`/vibes/${vibe.id}`, author);
      expect(getRes.status).toBe(200);

      const deleteRes = await deleteJson(`/vibes/${vibe.id}`, author);
      expect(deleteRes.status).toBe(200);
      const getAfterDeleteRes = await getJson(`/vibes/${vibe.id}`, author);
      expect(getAfterDeleteRes.status).toBe(404);
    });

    it("rejects a vibe with no videoUrl", async () => {
      const author = freshUserId("part13-vibe-invalid");
      const res = await postJson("/vibes", author, { caption: "no video" });
      expect(res.status).toBe(400);
    });

    it("creates a text Vibe (caption + background colour, no video)", async () => {
      const author = freshUserId("part13-vibe-text");
      const res = await postJson("/vibes", author, { vibeType: "text", caption: "Just a thought", bgColor: "#FFD166", creatorLanguage: "te" });
      expect(res.status).toBe(201);
      const { vibe } = await res.json();
      expect(vibe.vibeType).toBe("text");
      expect(vibe.videoUrl).toBeNull();
      expect(vibe.bgColor).toBe("#FFD166");
      expect(vibe.creatorLanguage).toBe("te");

      const listRes = await getJson("/vibes", author);
      const { vibes } = await listRes.json();
      expect(vibes.some((v: { id: string; vibeType: string }) => v.id === vibe.id && v.vibeType === "text")).toBe(true);
    });

    it("creates an image Vibe (imageUrl, no video)", async () => {
      const author = freshUserId("part13-vibe-image");
      const res = await postJson("/vibes", author, { vibeType: "image", imageUrl: "https://example.com/pic.jpg", caption: "Sunset" });
      expect(res.status).toBe(201);
      const { vibe } = await res.json();
      expect(vibe.vibeType).toBe("image");
      expect(vibe.imageUrl).toBe("https://example.com/pic.jpg");
      expect(vibe.videoUrl).toBeNull();
    });

    it("rejects a text Vibe with no caption and an image Vibe with no imageUrl", async () => {
      const author = freshUserId("part13-vibe-type-invalid");
      expect((await postJson("/vibes", author, { vibeType: "text", caption: "   " })).status).toBe(400);
      expect((await postJson("/vibes", author, { vibeType: "image", caption: "no image" })).status).toBe(400);
      expect((await postJson("/vibes", author, { vibeType: "gif", caption: "x" })).status).toBe(400);
    });

    it("still treats a vibe with no vibeType as a video (legacy clients)", async () => {
      const author = freshUserId("part13-vibe-legacy");
      const res = await postJson("/vibes", author, { videoUrl: "https://example.com/legacy.mp4" });
      expect(res.status).toBe(201);
      const { vibe } = await res.json();
      expect(vibe.vibeType).toBe("video");
    });

    it("only the author can delete their vibe (403 for anyone else)", async () => {
      const author = freshUserId("part13-vibe-owner");
      const outsider = freshUserId("part13-vibe-outsider");
      const createRes = await postJson("/vibes", author, { videoUrl: "https://example.com/mine.mp4" });
      const { vibe } = await createRes.json();

      const deleteRes = await deleteJson(`/vibes/${vibe.id}`, outsider);
      expect(deleteRes.status).toBe(403);
    });
  });
});
