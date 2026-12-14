// -----------------------------------------------------------------------------
// PART 14 — Reactions backend (src/reactionsRegistry.ts: PUT/DELETE
// /reactions/:contentType/:contentId), live against the real server + real
// Postgres, no mocks.
//
// Covers: setting a reaction moves the real reactionCounts (retrofitted
// into pulsePostsService.ts/sparksService.ts/vibesService.ts's list/get/
// create responses, replacing Phase 0b's hardcoded `{}` placeholder) and
// myReaction; switching to a different reaction type moves the count and
// fires exactly one notification-worthy event (not two — proven by
// querying the notifications table directly, not just the HTTP response);
// re-tapping the same reaction type is a no-op with no duplicate
// notification; removing a reaction zeroes the count and clears
// myReaction; reacting to your own content fires no notification (reuses
// Phase 0a's existing recipientUserId===actorUserId skip); the same
// mechanics hold for sparks and vibes, not just pulse posts;
// contentType/reactionType/contentId validation; unauthenticated 401; and
// the dedicated write rate-limit bucket under flooding.
// -----------------------------------------------------------------------------

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { freshUserId } from "./helpers/roomHelpers.js";
import { pool } from "../src/db/pool.js";

const ALL_REACTION_TYPES = ["pulse", "blaze", "lovii", "giggles", "omg", "feels", "mad", "clap", "nope"] as const;
const ZERO_COUNTS = Object.fromEntries(ALL_REACTION_TYPES.map((t) => [t, 0])) as Record<string, number>;

describe("Part 14 — Reactions (Phase 1)", () => {
  let server: TestServerHandle;

  beforeAll(async () => {
    server = await getTestServer();
  });

  afterAll(async () => {
    await pool.query("DELETE FROM content_reactions WHERE user_id LIKE 'part14-%'");
    await pool.query("DELETE FROM pulse_posts WHERE author_user_id LIKE 'part14-%'");
    await pool.query("DELETE FROM sparks WHERE author_user_id LIKE 'part14-%'");
    await pool.query("DELETE FROM vibes WHERE author_user_id LIKE 'part14-%'");
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'part14-%' OR actor_user_id LIKE 'part14-%'");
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

  async function putReaction(contentType: string, contentId: string, userId: string | null, reactionType?: string): Promise<Response> {
    return fetch(`${server.baseUrl}/reactions/${contentType}/${contentId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...(userId ? authHeaders(userId) : {}) },
      body: JSON.stringify(reactionType === undefined ? {} : { reactionType }),
    });
  }

  async function deleteReaction(contentType: string, contentId: string, userId: string | null): Promise<Response> {
    return fetch(`${server.baseUrl}/reactions/${contentType}/${contentId}`, {
      method: "DELETE",
      headers: userId ? authHeaders(userId) : {},
    });
  }

  async function createPost(author: string): Promise<string> {
    const res = await postJson("/posts", author, { caption: "part14 post" });
    const { post } = await res.json();
    return post.id;
  }

  async function reactionNotificationCount(recipient: string, contentId: string): Promise<number> {
    const result = await pool.query(
      `SELECT COUNT(*)::int AS count FROM notifications WHERE recipient_user_id = $1 AND content_id = $2 AND type = 'reaction'`,
      [recipient, contentId],
    );
    return result.rows[0].count;
  }

  // ---------------------------------------------------------------------
  // Auth
  // ---------------------------------------------------------------------

  it("rejects unauthenticated requests with 401", async () => {
    const fakeId = "00000000-0000-0000-0000-000000000000";
    expect((await putReaction("pulse_post", fakeId, null, "blaze")).status).toBe(401);
    expect((await deleteReaction("pulse_post", fakeId, null)).status).toBe(401);
  });

  // ---------------------------------------------------------------------
  // Core set/list/get behavior
  // ---------------------------------------------------------------------

  it("a fresh post has all-zero reactionCounts and null myReaction", async () => {
    const author = freshUserId("part14-fresh-author");
    const res = await postJson("/posts", author, { caption: "fresh" });
    const { post } = await res.json();
    expect(post.reactionCounts).toEqual(ZERO_COUNTS);
    expect(post.myReaction).toBeNull();
  });

  it("setting a reaction moves the count and myReaction, reflected in PUT response, GET, and list", async () => {
    const author = freshUserId("part14-set-author");
    const reactor = freshUserId("part14-set-reactor");
    const postId = await createPost(author);

    const putRes = await putReaction("pulse_post", postId, reactor, "blaze");
    expect(putRes.status).toBe(200);
    const putBody = await putRes.json();
    expect(putBody.reactionCounts).toEqual({ ...ZERO_COUNTS, blaze: 1 });
    expect(putBody.myReaction).toBe("blaze");

    const getAsReactor = await getJson(`/posts/${postId}`, reactor);
    const reactorBody = await getAsReactor.json();
    expect(reactorBody.post.reactionCounts.blaze).toBe(1);
    expect(reactorBody.post.myReaction).toBe("blaze");

    // The author never reacted themselves — their own view of myReaction is null,
    // even though the count itself is shared/global.
    const getAsAuthor = await getJson(`/posts/${postId}`, author);
    const authorBody = await getAsAuthor.json();
    expect(authorBody.post.reactionCounts.blaze).toBe(1);
    expect(authorBody.post.myReaction).toBeNull();

    const listRes = await getJson("/posts", reactor);
    const listBody = await listRes.json();
    const listed = listBody.posts.find((p: { id: string }) => p.id === postId);
    expect(listed.reactionCounts.blaze).toBe(1);
    expect(listed.myReaction).toBe("blaze");
  });

  it("switching to a different reaction type moves the count (old decrements, new increments) and fires exactly one notification", async () => {
    const author = freshUserId("part14-switch-author");
    const reactor = freshUserId("part14-switch-reactor");
    const postId = await createPost(author);

    const firstRes = await putReaction("pulse_post", postId, reactor, "blaze");
    expect((await firstRes.json()).reactionCounts).toEqual({ ...ZERO_COUNTS, blaze: 1 });
    const countAfterFirstReact = await reactionNotificationCount(author, postId);
    expect(countAfterFirstReact).toBe(1); // the initial reaction is itself a genuinely new reaction

    const secondRes = await putReaction("pulse_post", postId, reactor, "omg");
    expect(secondRes.status).toBe(200);
    const secondBody = await secondRes.json();
    expect(secondBody.reactionCounts).toEqual({ ...ZERO_COUNTS, omg: 1 });
    expect(secondBody.myReaction).toBe("omg");

    // The switch itself must be exactly ONE notification-worthy event —
    // not two (e.g. not a separate "un-blazed" notification plus a
    // "nova'd" notification for the same single PUT call).
    const countAfterSwitch = await reactionNotificationCount(author, postId);
    expect(countAfterSwitch - countAfterFirstReact).toBe(1);
  });

  it("re-tapping the same reaction type is a no-op — success, but no duplicate notification", async () => {
    const author = freshUserId("part14-notap-author");
    const reactor = freshUserId("part14-notap-reactor");
    const postId = await createPost(author);

    const firstRes = await putReaction("pulse_post", postId, reactor, "feels");
    expect(firstRes.status).toBe(200);
    expect(await reactionNotificationCount(author, postId)).toBe(1);

    const secondRes = await putReaction("pulse_post", postId, reactor, "feels");
    expect(secondRes.status).toBe(200);
    const secondBody = await secondRes.json();
    expect(secondBody.reactionCounts.feels).toBe(1);
    expect(await reactionNotificationCount(author, postId)).toBe(1);
  });

  it("removing a reaction drops the count to zero and clears myReaction", async () => {
    const author = freshUserId("part14-remove-author");
    const reactor = freshUserId("part14-remove-reactor");
    const postId = await createPost(author);

    await putReaction("pulse_post", postId, reactor, "giggles");
    const deleteRes = await deleteReaction("pulse_post", postId, reactor);
    expect(deleteRes.status).toBe(200);
    const deleteBody = await deleteRes.json();
    expect(deleteBody.reactionCounts).toEqual(ZERO_COUNTS);
    expect(deleteBody.myReaction).toBeNull();

    const getRes = await getJson(`/posts/${postId}`, reactor);
    const getBody = await getRes.json();
    expect(getBody.post.reactionCounts).toEqual(ZERO_COUNTS);
    expect(getBody.post.myReaction).toBeNull();
  });

  it("removing a reaction that was never set is an idempotent no-op (still 200)", async () => {
    const author = freshUserId("part14-idempotent-author");
    const bystander = freshUserId("part14-idempotent-bystander");
    const postId = await createPost(author);

    const res = await deleteReaction("pulse_post", postId, bystander);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.reactionCounts).toEqual(ZERO_COUNTS);
  });

  it("reacting to your own content fires no notification (reuses Phase 0a's self-skip)", async () => {
    const author = freshUserId("part14-self-author");
    const postId = await createPost(author);

    const res = await putReaction("pulse_post", postId, author, "mad");
    expect(res.status).toBe(200);
    expect(await reactionNotificationCount(author, postId)).toBe(0);
  });

  // ---------------------------------------------------------------------
  // Validation
  // ---------------------------------------------------------------------

  it("rejects an unknown contentType with 400", async () => {
    const res = await putReaction("comment", "00000000-0000-0000-0000-000000000000", freshUserId("part14-badtype"), "blaze");
    expect(res.status).toBe(400);
  });

  it("rejects an unknown reactionType with 400", async () => {
    const author = freshUserId("part14-badreaction-author");
    const postId = await createPost(author);
    const res = await putReaction("pulse_post", postId, freshUserId("part14-badreaction"), "love");
    expect(res.status).toBe(400);
  });

  it("rejects a malformed (non-uuid) contentId with 400", async () => {
    const res = await putReaction("pulse_post", "not-a-uuid", freshUserId("part14-baduuid"), "blaze");
    expect(res.status).toBe(400);
  });

  it("reacting to a nonexistent (but well-formed) contentId is rejected 404", async () => {
    const res = await putReaction("pulse_post", "00000000-0000-0000-0000-000000000000", freshUserId("part14-ghost"), "blaze");
    expect(res.status).toBe(404);
  });

  // ---------------------------------------------------------------------
  // Sparks and Vibes — the same mechanics, not just pulse posts
  // ---------------------------------------------------------------------

  it("works the same for sparks", async () => {
    const author = freshUserId("part14-spark-author");
    const reactor = freshUserId("part14-spark-reactor");
    const createRes = await postJson("/sparks", author, { type: "text", textContent: "part14 spark" });
    const { spark } = await createRes.json();
    expect(spark.reactionCounts).toEqual(ZERO_COUNTS);

    const putRes = await putReaction("spark", spark.id, reactor, "clap");
    expect(putRes.status).toBe(200);
    expect((await putRes.json()).reactionCounts.clap).toBe(1);

    const getRes = await getJson(`/sparks/${spark.id}`, reactor);
    const getBody = await getRes.json();
    expect(getBody.spark.reactionCounts.clap).toBe(1);
    expect(getBody.spark.myReaction).toBe("clap");
    expect(await reactionNotificationCount(author, spark.id)).toBe(1);
  });

  it("works the same for vibes", async () => {
    const author = freshUserId("part14-vibe-author");
    const reactor = freshUserId("part14-vibe-reactor");
    const createRes = await postJson("/vibes", author, { videoUrl: "https://example.com/part14.mp4" });
    const { vibe } = await createRes.json();
    expect(vibe.reactionCounts).toEqual(ZERO_COUNTS);

    const putRes = await putReaction("vibe", vibe.id, reactor, "pulse");
    expect(putRes.status).toBe(200);
    expect((await putRes.json()).reactionCounts.pulse).toBe(1);

    const getRes = await getJson(`/vibes/${vibe.id}`, reactor);
    const getBody = await getRes.json();
    expect(getBody.vibe.reactionCounts.pulse).toBe(1);
    expect(getBody.vibe.myReaction).toBe("pulse");
    expect(await reactionNotificationCount(author, vibe.id)).toBe(1);
  });

  // ---------------------------------------------------------------------
  // Rate limiting
  // ---------------------------------------------------------------------

  it("floods past the per-requester write rate-limit bucket and gets RATE_LIMITED (429)", async () => {
    const author = freshUserId("part14-flood-author");
    const reactor = freshUserId("part14-flood-reactor");
    const postId = await createPost(author);

    const statuses: number[] = [];
    for (let i = 0; i < 65; i++) {
      const res = await putReaction("pulse_post", postId, reactor, i % 2 === 0 ? "blaze" : "omg");
      statuses.push(res.status);
    }
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
    for (const status of statuses) {
      expect([200, 429]).toContain(status);
    }
  });
});
