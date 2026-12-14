// -----------------------------------------------------------------------------
// PART 20 — Per-post comment settings (enforced) and profile pins.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 20 — comment settings & pins", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const author = `part20-author-${stamp}`;
  const fan = `part20-fan-${stamp}`;
  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query("DELETE FROM content_comments WHERE author_user_id LIKE 'part20-%'");
    await pool.query("DELETE FROM pulse_posts WHERE author_user_id LIKE 'part20-%'");
    await pool.query("DELETE FROM users WHERE user_id LIKE 'part20-%'");
  });
  const send = (method: string, path: string, u: string, body?: unknown) =>
    fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const post = async (u: string, caption: string) => (await (await send("POST", "/posts", u, { caption })).json()).post;

  it("comments off and filtered words are enforced for everyone except the author", async () => {
    const p = await post(author, "settings test");
    expect((await send("POST", `/comments/pulse_post/${p.id}`, fan, { text: "first!" })).status).toBe(201);

    expect((await send("PATCH", `/posts/${p.id}/comment-settings`, fan, { commentsDisabled: true })).status).toBe(403);
    const set = await send("PATCH", `/posts/${p.id}/comment-settings`, author, { filteredWords: ["Spam", "scam"] });
    expect(await set.json()).toMatchObject({ commentsDisabled: false, filteredWords: ["spam", "scam"] });
    const blocked = await send("POST", `/comments/pulse_post/${p.id}`, fan, { text: "this is a SCAM link" });
    expect(blocked.status).toBe(403);
    expect((await blocked.json()).code).toBe("COMMENT_FILTERED");
    expect((await send("POST", `/comments/pulse_post/${p.id}`, fan, { text: "lovely" })).status).toBe(201);

    await send("PATCH", `/posts/${p.id}/comment-settings`, author, { commentsDisabled: true });
    const off = await send("POST", `/comments/pulse_post/${p.id}`, fan, { text: "hello?" });
    expect(off.status).toBe(403);
    expect((await off.json()).code).toBe("COMMENTS_OFF");
    expect((await send("POST", `/comments/pulse_post/${p.id}`, author, { text: "author can still reply" })).status).toBe(201);

    const seenByFan = await (await send("GET", `/posts/${p.id}/comment-settings`, fan)).json();
    expect(seenByFan).toEqual({ success: true, commentsDisabled: true }); // filtered words stay private
    const seenByAuthor = await (await send("GET", `/posts/${p.id}/comment-settings`, author)).json();
    expect(seenByAuthor.filteredWords).toEqual(["spam", "scam"]);
  });

  it("pins up to 3 of your own posts, in order, visible to others", async () => {
    await send("PATCH", "/users/me", author, { username: `p20a${stamp}`, displayName: "Pinner" });
    const a = await post(author, "a"), b = await post(author, "b"), c = await post(author, "c"), d = await post(author, "d");
    const theirs = await post(fan, "not yours");
    expect((await send("PUT", "/users/me/pinned-posts", author, { postIds: [a.id, b.id, c.id, d.id] })).status).toBe(400);
    expect((await send("PUT", "/users/me/pinned-posts", author, { postIds: [theirs.id] })).status).toBe(403);
    const ok = await send("PUT", "/users/me/pinned-posts", author, { postIds: [c.id, a.id] });
    expect((await ok.json()).postIds).toEqual([c.id, a.id]);
    expect((await (await send("GET", `/users/${author}/pinned-posts`, fan)).json()).postIds).toEqual([c.id, a.id]);
    await send("DELETE", `/posts/${c.id}`, author);
    expect((await (await send("GET", `/users/${author}/pinned-posts`, fan)).json()).postIds).toEqual([a.id]); // deleted pins drop out
  });
});
