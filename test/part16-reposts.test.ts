// -----------------------------------------------------------------------------
// PART 16 — Reshare, mechanism #1: reposts (src/repostsRegistry.ts:
// POST/GET/DELETE /reposts[/me/:id]), live against the real server + real
// Postgres, no mocks. Also covers mechanism #2 (reshare-into-a-new-Spark/
// Vibe, src/contentRegistry.ts's POST /sparks / POST /vibes
// `resharedFromContentType`/`resharedFromContentId` fields).
//
// Covers: repost a post -> appears in the reposter's list -> 409 on
// duplicate repost -> delete -> gone; repost with quote text persists it
// and fires a `quote_repost` notification (vs. plain `repost` without
// one); repost fires exactly one notification to the original author
// (spy-verified via the notifications table), none if reposting your own
// content; reposting nonexistent content 404s; only the reposter can
// delete their repost; creating a Spark/Vibe with resharedFrom pointing at
// a real post fires a notification to the post's author; reshared_from
// columns reject an invalid content_type literal and require both fields
// together; unauthenticated 401 on every route; and the create rate-limit
// bucket under flooding.
// -----------------------------------------------------------------------------

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { freshUserId } from "./helpers/roomHelpers.js";
import { pool } from "../src/db/pool.js";

describe("Part 16 — Reshare, mechanism #1: reposts (Phase 3)", () => {
  let server: TestServerHandle;

  beforeAll(async () => {
    server = await getTestServer();
  });

  afterAll(async () => {
    await pool.query("DELETE FROM reposts WHERE reposter_user_id LIKE 'part16-%'");
    await pool.query("DELETE FROM pulse_posts WHERE author_user_id LIKE 'part16-%'");
    await pool.query("DELETE FROM sparks WHERE author_user_id LIKE 'part16-%'");
    await pool.query("DELETE FROM vibes WHERE author_user_id LIKE 'part16-%'");
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'part16-%' OR actor_user_id LIKE 'part16-%'");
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

  async function deleteJson(path: string, userId: string | null): Promise<Response> {
    return fetch(`${server.baseUrl}${path}`, { method: "DELETE", headers: userId ? authHeaders(userId) : {} });
  }

  async function createPost(author: string): Promise<string> {
    const res = await postJson("/posts", author, { caption: "part16 post" });
    const { post } = await res.json();
    return post.id;
  }

  async function notificationCount(recipient: string, contentId: string, type: string): Promise<number> {
    const result = await pool.query(
      `SELECT COUNT(*)::int AS count FROM notifications WHERE recipient_user_id = $1 AND content_id = $2 AND type = $3`,
      [recipient, contentId, type],
    );
    return result.rows[0].count;
  }

  // ---------------------------------------------------------------------
  // Auth
  // ---------------------------------------------------------------------

  it("rejects unauthenticated requests on every route with 401", async () => {
    const fakeId = "00000000-0000-0000-0000-000000000000";
    expect((await postJson("/reposts", null, { originalContentType: "pulse_post", originalContentId: fakeId })).status).toBe(401);
    expect((await getJson("/reposts/me", null)).status).toBe(401);
    expect((await deleteJson(`/reposts/${fakeId}`, null)).status).toBe(401);
  });

  // ---------------------------------------------------------------------
  // Core create/list/delete flow
  // ---------------------------------------------------------------------

  it("reposts a post, sees it in the reposter's list, rejects a duplicate repost (409), then deletes it", async () => {
    const author = freshUserId("part16-core-author");
    const reposter = freshUserId("part16-core-reposter");
    const postId = await createPost(author);

    const createRes = await postJson("/reposts", reposter, { originalContentType: "pulse_post", originalContentId: postId });
    expect(createRes.status).toBe(201);
    const createBody = await createRes.json();
    expect(createBody.success).toBe(true);
    const repost = createBody.repost;
    expect(repost.reposterUserId).toBe(reposter);
    expect(repost.originalContentType).toBe("pulse_post");
    expect(repost.originalContentId).toBe(postId);
    expect(repost.quoteText).toBeNull();

    const listRes = await getJson("/reposts/me", reposter);
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.reposts.some((r: { id: string }) => r.id === repost.id)).toBe(true);

    const dupeRes = await postJson("/reposts", reposter, { originalContentType: "pulse_post", originalContentId: postId });
    expect(dupeRes.status).toBe(409);

    const deleteRes = await deleteJson(`/reposts/${repost.id}`, reposter);
    expect(deleteRes.status).toBe(200);

    const listAfterDeleteRes = await getJson("/reposts/me", reposter);
    const listAfterDeleteBody = await listAfterDeleteRes.json();
    expect(listAfterDeleteBody.reposts.some((r: { id: string }) => r.id === repost.id)).toBe(false);

    // A new repost of the same content is allowed again after deletion.
    const secondRes = await postJson("/reposts", reposter, { originalContentType: "pulse_post", originalContentId: postId });
    expect(secondRes.status).toBe(201);
  });

  it("persists quoteText on a quote-repost", async () => {
    const author = freshUserId("part16-quote-author");
    const reposter = freshUserId("part16-quote-reposter");
    const postId = await createPost(author);

    const res = await postJson("/reposts", reposter, {
      originalContentType: "pulse_post",
      originalContentId: postId,
      quoteText: "this is wild",
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.repost.quoteText).toBe("this is wild");
  });

  it("only the reposter can delete their repost (403 for anyone else), and a nonexistent repost 404s", async () => {
    const author = freshUserId("part16-forbid-author");
    const reposter = freshUserId("part16-forbid-reposter");
    const outsider = freshUserId("part16-forbid-outsider");
    const postId = await createPost(author);

    const { repost } = await (await postJson("/reposts", reposter, { originalContentType: "pulse_post", originalContentId: postId })).json();

    const forbiddenRes = await deleteJson(`/reposts/${repost.id}`, outsider);
    expect(forbiddenRes.status).toBe(403);

    const listRes = await getJson("/reposts/me", reposter);
    const listBody = await listRes.json();
    expect(listBody.reposts.some((r: { id: string }) => r.id === repost.id)).toBe(true);

    const ghostRes = await deleteJson("/reposts/00000000-0000-0000-0000-000000000000", reposter);
    expect(ghostRes.status).toBe(404);
  });

  it("reposting nonexistent (but well-formed) content is rejected 404", async () => {
    const res = await postJson("/reposts", freshUserId("part16-nocontent"), {
      originalContentType: "pulse_post",
      originalContentId: "00000000-0000-0000-0000-000000000000",
    });
    expect(res.status).toBe(404);
  });

  // ---------------------------------------------------------------------
  // Notifications
  // ---------------------------------------------------------------------

  describe("Notifications", () => {
    it("reposting your own content fires no notification (self-skip)", async () => {
      const author = freshUserId("part16-self-author");
      const postId = await createPost(author);

      const res = await postJson("/reposts", author, { originalContentType: "pulse_post", originalContentId: postId });
      expect(res.status).toBe(201);
      expect(await notificationCount(author, postId, "repost")).toBe(0);
    });

    it("reposting someone else's content fires exactly one 'repost' notification (plain, no quoteText)", async () => {
      const author = freshUserId("part16-notif-author");
      const reposter = freshUserId("part16-notif-reposter");
      const postId = await createPost(author);

      const res = await postJson("/reposts", reposter, { originalContentType: "pulse_post", originalContentId: postId });
      expect(res.status).toBe(201);
      expect(await notificationCount(author, postId, "repost")).toBe(1);
      expect(await notificationCount(author, postId, "quote_repost")).toBe(0);

      const notifRes = await getJson("/notifications", author);
      const notifBody = await notifRes.json();
      const notif = notifBody.notifications.find((n: { contentId: string; type: string }) => n.contentId === postId && n.type === "repost");
      expect(notif.actorUserId).toBe(reposter);
      expect(notif.recipientUserId).toBe(author);
    });

    it("a repost WITH quoteText fires a 'quote_repost' notification instead of a plain 'repost' one", async () => {
      const author = freshUserId("part16-quotenotif-author");
      const reposter = freshUserId("part16-quotenotif-reposter");
      const postId = await createPost(author);

      const res = await postJson("/reposts", reposter, {
        originalContentType: "pulse_post",
        originalContentId: postId,
        quoteText: "hot take",
      });
      expect(res.status).toBe(201);
      expect(await notificationCount(author, postId, "quote_repost")).toBe(1);
      expect(await notificationCount(author, postId, "repost")).toBe(0);
    });
  });

  // ---------------------------------------------------------------------
  // Validation
  // ---------------------------------------------------------------------

  it("rejects an unknown originalContentType with 400", async () => {
    const res = await postJson("/reposts", freshUserId("part16-badtype"), {
      originalContentType: "reel",
      originalContentId: "00000000-0000-0000-0000-000000000000",
    });
    expect(res.status).toBe(400);
  });

  it("rejects a malformed (non-uuid) originalContentId with 400", async () => {
    const res = await postJson("/reposts", freshUserId("part16-baduuid"), {
      originalContentType: "pulse_post",
      originalContentId: "not-a-uuid",
    });
    expect(res.status).toBe(400);
  });

  // ---------------------------------------------------------------------
  // Mechanism #2 — reshare-into-a-new-Spark/Vibe (src/contentRegistry.ts)
  // ---------------------------------------------------------------------

  describe("Mechanism #2 — reshare-into-a-new-Spark/Vibe", () => {
    it("creating a Spark with resharedFrom pointing at a real post persists the pointer and notifies the post's author", async () => {
      const postAuthor = freshUserId("part16-sparkreshare-postauthor");
      const sparkAuthor = freshUserId("part16-sparkreshare-sparkauthor");
      const postId = await createPost(postAuthor);

      const res = await postJson("/sparks", sparkAuthor, {
        type: "text",
        textContent: "reshared as a spark",
        resharedFromContentType: "pulse_post",
        resharedFromContentId: postId,
      });
      expect(res.status).toBe(201);
      const { spark } = await res.json();
      expect(spark.resharedFromContentType).toBe("pulse_post");
      expect(spark.resharedFromContentId).toBe(postId);

      expect(await notificationCount(postAuthor, postId, "spark_reshare")).toBe(1);
    });

    it("creating a Vibe with resharedFrom pointing at a real post persists the pointer and notifies the post's author (no dual-write repost row)", async () => {
      const postAuthor = freshUserId("part16-vibereshare-postauthor");
      const vibeAuthor = freshUserId("part16-vibereshare-vibeauthor");
      const postId = await createPost(postAuthor);

      const res = await postJson("/vibes", vibeAuthor, {
        videoUrl: "https://example.com/part16-reshare.mp4",
        resharedFromContentType: "pulse_post",
        resharedFromContentId: postId,
      });
      expect(res.status).toBe(201);
      const { vibe } = await res.json();
      expect(vibe.resharedFromContentType).toBe("pulse_post");
      expect(vibe.resharedFromContentId).toBe(postId);

      expect(await notificationCount(postAuthor, postId, "vibe_reshare")).toBe(1);

      // Confirmed decision: no dual-write — reshared Vibe creation does NOT
      // also create a `reposts` pointer row for this event.
      const repostRowsRes = await pool.query(
        "SELECT COUNT(*)::int AS count FROM reposts WHERE reposter_user_id = $1 AND original_content_id = $2",
        [vibeAuthor, postId],
      );
      expect(repostRowsRes.rows[0].count).toBe(0);
    });

    it("resharing your own content into a new Spark fires no notification (self-skip)", async () => {
      const author = freshUserId("part16-sparkselfreshare-author");
      const postId = await createPost(author);

      const res = await postJson("/sparks", author, {
        type: "text",
        textContent: "resharing my own post",
        resharedFromContentType: "pulse_post",
        resharedFromContentId: postId,
      });
      expect(res.status).toBe(201);
      expect(await notificationCount(author, postId, "spark_reshare")).toBe(0);
    });

    it("rejects an invalid reshared_from content_type literal with 400", async () => {
      const res = await postJson("/sparks", freshUserId("part16-badresharetype"), {
        type: "text",
        textContent: "x",
        resharedFromContentType: "reel",
        resharedFromContentId: "00000000-0000-0000-0000-000000000000",
      });
      expect(res.status).toBe(400);
    });

    it("rejects resharedFromContentId without resharedFromContentType, and vice versa", async () => {
      const idOnlyRes = await postJson("/sparks", freshUserId("part16-idonly"), {
        type: "text",
        textContent: "x",
        resharedFromContentId: "00000000-0000-0000-0000-000000000000",
      });
      expect(idOnlyRes.status).toBe(400);

      const typeOnlyRes = await postJson("/sparks", freshUserId("part16-typeonly"), {
        type: "text",
        textContent: "x",
        resharedFromContentType: "pulse_post",
      });
      expect(typeOnlyRes.status).toBe(400);
    });
  });

  // ---------------------------------------------------------------------
  // Rate limiting
  // ---------------------------------------------------------------------

  it("floods past the per-requester create rate-limit bucket and gets RATE_LIMITED (429)", async () => {
    const reposter = freshUserId("part16-flood-reposter");

    // A distinct author (and therefore a distinct post) per iteration —
    // reposts.reposts_unique_per_user_content means the SAME content can
    // only be reposted once by `reposter`, and reusing one author would
    // instead trip contentRateLimits.write (20/60s) before
    // repostRateLimits.create (60/60s) ever does. Each author here only
    // ever creates exactly one post, so contentRateLimits.write is never
    // in play — only the bucket under test (keyed by `reposter`) is.
    const statuses: number[] = [];
    for (let i = 0; i < 65; i++) {
      const postId = await createPost(freshUserId(`part16-flood-author-${i}`));
      const res = await postJson("/reposts", reposter, { originalContentType: "pulse_post", originalContentId: postId });
      statuses.push(res.status);
    }
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
    for (const status of statuses) {
      expect([201, 429]).toContain(status);
    }
  });
});
