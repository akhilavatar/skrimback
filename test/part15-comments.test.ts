// -----------------------------------------------------------------------------
// PART 15 — Comments backend (src/commentsRegistry.ts: POST/GET/DELETE
// /comments/:contentType/:contentId, GET .../count), live against the real
// server + real Postgres, no mocks.
//
// Covers: create a top-level comment -> commentCount reflects it -> list
// returns it; create a reply -> replyToId threading enforcement (a
// reply-to-a-reply is rejected, matching main-app's one-level-deep
// threading); delete own comment (200) vs. someone else's (403); commenting
// on your own content fires no notification (self-skip); commenting on
// someone else's content fires exactly one notification (verified by
// querying the notifications table directly, not just the HTTP response —
// same "spy-verified" pattern part14-reactions.test.ts uses); pulse_posts'
// list/get responses now return a real, non-placeholder commentCount;
// validation (unknown contentType, malformed uuid, empty/oversized text,
// invalid replyToId); nonexistent content 404s; unauthenticated 401; and
// the dedicated create rate-limit bucket under flooding.
// -----------------------------------------------------------------------------

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { freshUserId } from "./helpers/roomHelpers.js";
import { pool } from "../src/db/pool.js";

describe("Part 15 — Comments (Phase 2)", () => {
  let server: TestServerHandle;

  beforeAll(async () => {
    server = await getTestServer();
  });

  afterAll(async () => {
    await pool.query("DELETE FROM content_comments WHERE author_user_id LIKE 'part15-%'");
    await pool.query("DELETE FROM pulse_posts WHERE author_user_id LIKE 'part15-%'");
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'part15-%' OR actor_user_id LIKE 'part15-%'");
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
    const res = await postJson("/posts", author, { caption: "part15 post" });
    const { post } = await res.json();
    return post.id;
  }

  async function commentNotificationCount(recipient: string, contentId: string): Promise<number> {
    const result = await pool.query(
      `SELECT COUNT(*)::int AS count FROM notifications WHERE recipient_user_id = $1 AND content_id = $2 AND type = 'comment'`,
      [recipient, contentId],
    );
    return result.rows[0].count;
  }

  // ---------------------------------------------------------------------
  // Auth
  // ---------------------------------------------------------------------

  it("rejects unauthenticated requests on every route with 401", async () => {
    const fakeId = "00000000-0000-0000-0000-000000000000";
    expect((await postJson(`/comments/pulse_post/${fakeId}`, null, { text: "x" })).status).toBe(401);
    expect((await getJson(`/comments/pulse_post/${fakeId}`, null)).status).toBe(401);
    expect((await getJson(`/comments/pulse_post/${fakeId}/count`, null)).status).toBe(401);
    expect((await deleteJson(`/comments/pulse_post/${fakeId}/${fakeId}`, null)).status).toBe(401);
  });

  // ---------------------------------------------------------------------
  // Core create/list/count behavior
  // ---------------------------------------------------------------------

  it("creates a top-level comment, reflected in count and list, and retrofits pulse_posts' real commentCount", async () => {
    const author = freshUserId("part15-core-author");
    const commenter = freshUserId("part15-core-commenter");
    const postId = await createPost(author);

    const createRes = await postJson(`/comments/pulse_post/${postId}`, commenter, { text: "Ekdum mast hai bhai" });
    expect(createRes.status).toBe(201);
    const createBody = await createRes.json();
    expect(createBody.success).toBe(true);
    const comment = createBody.comment;
    expect(comment.contentType).toBe("pulse_post");
    expect(comment.contentId).toBe(postId);
    expect(comment.authorUserId).toBe(commenter);
    expect(comment.text).toBe("Ekdum mast hai bhai");
    expect(comment.replyToId).toBeNull();

    const countRes = await getJson(`/comments/pulse_post/${postId}/count`, author);
    expect(countRes.status).toBe(200);
    expect((await countRes.json()).count).toBe(1);

    const listRes = await getJson(`/comments/pulse_post/${postId}`, author);
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.comments.some((c: { id: string }) => c.id === comment.id)).toBe(true);

    // Real, non-placeholder commentCount on the post itself now — the
    // Phase 0b hardcoded `0` is gone.
    const getPostRes = await getJson(`/posts/${postId}`, author);
    const getPostBody = await getPostRes.json();
    expect(getPostBody.post.commentCount).toBe(1);

    const listPostsRes = await getJson("/posts", author);
    const listPostsBody = await listPostsRes.json();
    const listed = listPostsBody.posts.find((p: { id: string }) => p.id === postId);
    expect(listed.commentCount).toBe(1);
  });

  it("newest-first order: a second top-level comment appears before the first", async () => {
    const author = freshUserId("part15-order-author");
    const commenter = freshUserId("part15-order-commenter");
    const postId = await createPost(author);

    const first = await (await postJson(`/comments/pulse_post/${postId}`, commenter, { text: "first" })).json();
    const second = await (await postJson(`/comments/pulse_post/${postId}`, commenter, { text: "second" })).json();

    const listRes = await getJson(`/comments/pulse_post/${postId}`, author);
    const listBody = await listRes.json();
    const ids = listBody.comments.map((c: { id: string }) => c.id);
    expect(ids.indexOf(second.comment.id)).toBeLessThan(ids.indexOf(first.comment.id));
  });

  // ---------------------------------------------------------------------
  // Reply threading (one level deep only)
  // ---------------------------------------------------------------------

  describe("Reply threading", () => {
    it("accepts a reply whose replyToId points at a real top-level comment", async () => {
      const author = freshUserId("part15-reply-author");
      const rootCommenter = freshUserId("part15-reply-root");
      const replier = freshUserId("part15-reply-replier");
      const postId = await createPost(author);

      const rootRes = await postJson(`/comments/pulse_post/${postId}`, rootCommenter, { text: "root comment" });
      const { comment: root } = await rootRes.json();

      const replyRes = await postJson(`/comments/pulse_post/${postId}`, replier, { text: "a reply", replyToId: root.id });
      expect(replyRes.status).toBe(201);
      const replyBody = await replyRes.json();
      expect(replyBody.comment.replyToId).toBe(root.id);
    });

    it("rejects a reply-to-a-reply (replyToId must reference a ROOT comment)", async () => {
      const author = freshUserId("part15-nested-author");
      const rootCommenter = freshUserId("part15-nested-root");
      const firstReplier = freshUserId("part15-nested-reply1");
      const secondReplier = freshUserId("part15-nested-reply2");
      const postId = await createPost(author);

      const rootRes = await postJson(`/comments/pulse_post/${postId}`, rootCommenter, { text: "root" });
      const { comment: root } = await rootRes.json();

      const firstReplyRes = await postJson(`/comments/pulse_post/${postId}`, firstReplier, { text: "reply one", replyToId: root.id });
      const { comment: firstReply } = await firstReplyRes.json();

      const nestedReplyRes = await postJson(`/comments/pulse_post/${postId}`, secondReplier, {
        text: "reply to a reply",
        replyToId: firstReply.id,
      });
      expect(nestedReplyRes.status).toBe(400);

      // Confirm the rejected nested reply really didn't get created.
      const countRes = await getJson(`/comments/pulse_post/${postId}/count`, author);
      expect((await countRes.json()).count).toBe(2);
    });

    it("rejects a replyToId that doesn't exist, and one that belongs to a different content item", async () => {
      const author = freshUserId("part15-badreply-author");
      const commenter = freshUserId("part15-badreply-commenter");
      const postA = await createPost(author);
      const postB = await createPost(author);

      const ghostReplyRes = await postJson(`/comments/pulse_post/${postA}`, commenter, {
        text: "ghost reply",
        replyToId: "00000000-0000-0000-0000-000000000000",
      });
      expect(ghostReplyRes.status).toBe(400);

      const rootOnB = await (await postJson(`/comments/pulse_post/${postB}`, commenter, { text: "root on B" })).json();
      const crossContentReplyRes = await postJson(`/comments/pulse_post/${postA}`, commenter, {
        text: "reply targeting B's root from A",
        replyToId: rootOnB.comment.id,
      });
      expect(crossContentReplyRes.status).toBe(400);
    });
  });

  // ---------------------------------------------------------------------
  // Delete
  // ---------------------------------------------------------------------

  describe("Delete", () => {
    it("the author can delete their own comment (200)", async () => {
      const author = freshUserId("part15-delete-author");
      const commenter = freshUserId("part15-delete-commenter");
      const postId = await createPost(author);
      const { comment } = await (await postJson(`/comments/pulse_post/${postId}`, commenter, { text: "mine" })).json();

      const deleteRes = await deleteJson(`/comments/pulse_post/${postId}/${comment.id}`, commenter);
      expect(deleteRes.status).toBe(200);

      const countRes = await getJson(`/comments/pulse_post/${postId}/count`, author);
      expect((await countRes.json()).count).toBe(0);
    });

    it("only the author can delete their comment (403 for anyone else)", async () => {
      const author = freshUserId("part15-forbid-author");
      const commenter = freshUserId("part15-forbid-commenter");
      const outsider = freshUserId("part15-forbid-outsider");
      const postId = await createPost(author);
      const { comment } = await (await postJson(`/comments/pulse_post/${postId}`, commenter, { text: "mine" })).json();

      const deleteRes = await deleteJson(`/comments/pulse_post/${postId}/${comment.id}`, outsider);
      expect(deleteRes.status).toBe(403);

      // Confirm the rejected delete really didn't happen — even the post's
      // own author can't delete someone else's comment.
      const deleteByPostAuthorRes = await deleteJson(`/comments/pulse_post/${postId}/${comment.id}`, author);
      expect(deleteByPostAuthorRes.status).toBe(403);

      const countRes = await getJson(`/comments/pulse_post/${postId}/count`, author);
      expect((await countRes.json()).count).toBe(1);
    });

    it("deleting a nonexistent comment 404s", async () => {
      const author = freshUserId("part15-ghost-author");
      const postId = await createPost(author);
      const res = await deleteJson(`/comments/pulse_post/${postId}/00000000-0000-0000-0000-000000000000`, author);
      expect(res.status).toBe(404);
    });
  });

  // ---------------------------------------------------------------------
  // Notifications
  // ---------------------------------------------------------------------

  describe("Notifications", () => {
    it("commenting on your own content fires no notification (self-skip)", async () => {
      const author = freshUserId("part15-self-author");
      const postId = await createPost(author);

      const res = await postJson(`/comments/pulse_post/${postId}`, author, { text: "commenting on my own post" });
      expect(res.status).toBe(201);
      expect(await commentNotificationCount(author, postId)).toBe(0);
    });

    it("commenting on someone else's content fires exactly one notification", async () => {
      const author = freshUserId("part15-notif-author");
      const commenter = freshUserId("part15-notif-commenter");
      const postId = await createPost(author);

      const res = await postJson(`/comments/pulse_post/${postId}`, commenter, { text: "great post!" });
      expect(res.status).toBe(201);
      expect(await commentNotificationCount(author, postId)).toBe(1);

      const notifRes = await getJson("/notifications", author);
      const notifBody = await notifRes.json();
      const notif = notifBody.notifications.find((n: { contentId: string; type: string }) => n.contentId === postId && n.type === "comment");
      expect(notif).toBeDefined();
      expect(notif.actorUserId).toBe(commenter);
      expect(notif.recipientUserId).toBe(author);
      expect(notif.metadata.commentPreview).toBe("great post!");
    });

    it("a reply notifies the CONTENT's author only, not the root comment's author (DECISION: content-author-only)", async () => {
      const contentAuthor = freshUserId("part15-decision-content-author");
      const rootCommenter = freshUserId("part15-decision-root-commenter");
      const replier = freshUserId("part15-decision-replier");
      const postId = await createPost(contentAuthor);

      const { comment: root } = await (await postJson(`/comments/pulse_post/${postId}`, rootCommenter, { text: "root" })).json();
      // rootCommenter got exactly one notification for their own top-level comment.
      expect(await commentNotificationCount(contentAuthor, postId)).toBe(1);

      const replyRes = await postJson(`/comments/pulse_post/${postId}`, replier, { text: "a reply", replyToId: root.id });
      expect(replyRes.status).toBe(201);

      // The content author gets a second notification (for the reply too).
      expect(await commentNotificationCount(contentAuthor, postId)).toBe(2);
      // The ROOT COMMENT's author (a different person from the content
      // author here) gets none — content-author-only, per this phase's
      // own documented decision.
      expect(await commentNotificationCount(rootCommenter, postId)).toBe(0);
    });
  });

  // ---------------------------------------------------------------------
  // Validation
  // ---------------------------------------------------------------------

  it("rejects an unknown contentType with 400", async () => {
    const fakeId = "00000000-0000-0000-0000-000000000000";
    const res = await postJson(`/comments/reel/${fakeId}`, freshUserId("part15-badtype"), { text: "x" });
    expect(res.status).toBe(400);
  });

  it("rejects a malformed (non-uuid) contentId with 400", async () => {
    const res = await postJson("/comments/pulse_post/not-a-uuid", freshUserId("part15-baduuid"), { text: "x" });
    expect(res.status).toBe(400);
  });

  it("rejects empty text and text over the 4000-char cap", async () => {
    const author = freshUserId("part15-textcap-author");
    const postId = await createPost(author);
    const commenter = freshUserId("part15-textcap-commenter");

    expect((await postJson(`/comments/pulse_post/${postId}`, commenter, { text: "" })).status).toBe(400);
    expect((await postJson(`/comments/pulse_post/${postId}`, commenter, { text: "a".repeat(4001) })).status).toBe(400);
    expect((await postJson(`/comments/pulse_post/${postId}`, commenter, { text: "a".repeat(4000) })).status).toBe(201);
  });

  it("commenting on a nonexistent (but well-formed) contentId is rejected 404", async () => {
    const res = await postJson(
      "/comments/pulse_post/00000000-0000-0000-0000-000000000000",
      freshUserId("part15-nocontent"),
      { text: "x" },
    );
    expect(res.status).toBe(404);
  });

  // ---------------------------------------------------------------------
  // Sparks and Vibes — the same mechanics, not just pulse posts
  // ---------------------------------------------------------------------

  it("works the same for sparks and vibes", async () => {
    const sparkAuthor = freshUserId("part15-spark-author");
    const sparkCommenter = freshUserId("part15-spark-commenter");
    const sparkRes = await postJson("/sparks", sparkAuthor, { type: "text", textContent: "part15 spark" });
    const { spark } = await sparkRes.json();

    const sparkCommentRes = await postJson(`/comments/spark/${spark.id}`, sparkCommenter, { text: "nice spark" });
    expect(sparkCommentRes.status).toBe(201);
    const sparkGetRes = await getJson(`/sparks/${spark.id}`, sparkAuthor);
    expect((await sparkGetRes.json()).spark.commentCount).toBe(1);

    const vibeAuthor = freshUserId("part15-vibe-author");
    const vibeCommenter = freshUserId("part15-vibe-commenter");
    const vibeRes = await postJson("/vibes", vibeAuthor, { videoUrl: "https://example.com/part15.mp4" });
    const { vibe } = await vibeRes.json();

    const vibeCommentRes = await postJson(`/comments/vibe/${vibe.id}`, vibeCommenter, { text: "nice vibe" });
    expect(vibeCommentRes.status).toBe(201);
    const vibeGetRes = await getJson(`/vibes/${vibe.id}`, vibeAuthor);
    expect((await vibeGetRes.json()).vibe.commentCount).toBe(1);

    await pool.query("DELETE FROM content_comments WHERE content_id IN ($1, $2)", [spark.id, vibe.id]);
    await pool.query("DELETE FROM sparks WHERE id = $1", [spark.id]);
    await pool.query("DELETE FROM vibes WHERE id = $1", [vibe.id]);
    await pool.query("DELETE FROM notifications WHERE actor_user_id IN ($1, $2)", [sparkCommenter, vibeCommenter]);
  });

  // ---------------------------------------------------------------------
  // Rate limiting
  // ---------------------------------------------------------------------

  it("floods past the per-requester create rate-limit bucket and gets RATE_LIMITED (429)", async () => {
    const author = freshUserId("part15-flood-author");
    const commenter = freshUserId("part15-flood-commenter");
    const postId = await createPost(author);

    const statuses: number[] = [];
    for (let i = 0; i < 45; i++) {
      const res = await postJson(`/comments/pulse_post/${postId}`, commenter, { text: `flood ${i}` });
      statuses.push(res.status);
    }
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
    for (const status of statuses) {
      expect([201, 429]).toContain(status);
    }
  });
});
