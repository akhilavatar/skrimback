// -----------------------------------------------------------------------------
// PART 18 — SkrimChat Books: books made of article chapters.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";

describe("Part 18 — Books", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const writer = `part18-writer-${stamp}`;
  const reader = `part18-reader-${stamp}`;
  const other = `part18-other-${stamp}`;

  beforeAll(async () => { server = await getTestServer(); });
  afterAll(async () => {
    await pool.query("DELETE FROM pulse_posts WHERE author_user_id LIKE 'part18-%'");
    await pool.query("DELETE FROM books WHERE author_user_id LIKE 'part18-%'");
    await pool.query("DELETE FROM blocked_users WHERE blocker_id LIKE 'part18-%' OR blocked_id LIKE 'part18-%'");
  });

  const send = (method: string, path: string, u: string, body?: unknown) =>
    fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const json = async (r: Response) => r.json();
  const article = async (u: string, title: string, extra: Record<string, unknown> = {}) =>
    (await json(await send("POST", "/posts", u, { kind: "article", title, caption: `Body of ${title}`, ...extra }))).post;

  it("creates a book, posts chapters into it, and lists them in order", async () => {
    const created = await send("POST", "/skrim-books", writer, { title: "The Lantern Keeper of Golconda", description: "A girl and a lantern.", cover: { theme: "sunset" } });
    expect(created.status).toBe(201);
    const book = (await json(created)).book;
    expect(book).toMatchObject({ title: "The Lantern Keeper of Golconda", status: "ongoing", chapterCount: 0 });

    const ch1 = await article(writer, "The Fort", { bookId: book.id });
    expect(ch1.book).toMatchObject({ id: book.id, title: "The Lantern Keeper of Golconda", chapterNumber: 1 });
    const standalone = await article(writer, "The Storm");
    expect(standalone.book).toBeNull();
    // an existing article can be added later
    const add = await send("POST", `/skrim-books/${book.id}/chapters`, writer, { postId: standalone.id });
    expect(add.status).toBe(200);
    expect((await json(add)).chapterNumber).toBe(2);

    const got = (await json(await send("GET", `/skrim-books/${book.id}`, reader))).book;
    expect(got.chapterCount).toBe(2);
    expect(got.chapters.map((c: any) => [c.chapterNumber, c.title])).toEqual([[1, "The Fort"], [2, "The Storm"]]);
    // chapter label travels with the post in the feed
    const feed = (await json(await send("GET", `/posts?authorIds=${writer}&limit=20`, reader))).posts;
    expect(feed.find((p: any) => p.id === standalone.id).book).toMatchObject({ title: "The Lantern Keeper of Golconda", chapterNumber: 2 });
  });

  it("removing or deleting a chapter renumbers the rest; deleting a book keeps its articles", async () => {
    const book = (await json(await send("POST", "/skrim-books", writer, { title: "Three Parts" }))).book;
    const a = await article(writer, "One", { bookId: book.id });
    const b = await article(writer, "Two", { bookId: book.id });
    const c = await article(writer, "Three", { bookId: book.id });
    let got = (await json(await send("DELETE", `/skrim-books/${book.id}/chapters/${a.id}`, writer))).book;
    expect(got.chapters.map((x: any) => [x.chapterNumber, x.title])).toEqual([[1, "Two"], [2, "Three"]]);
    expect((await json(await send("GET", `/posts/${a.id}`, writer))).post.book).toBeNull(); // now standalone

    await send("DELETE", `/posts/${b.id}`, writer);
    got = (await json(await send("GET", `/skrim-books/${book.id}`, writer))).book;
    expect(got.chapters.map((x: any) => [x.chapterNumber, x.title])).toEqual([[1, "Three"]]);

    expect((await send("DELETE", `/skrim-books/${book.id}`, writer)).status).toBe(200);
    expect((await send("GET", `/skrim-books/${book.id}`, writer)).status).toBe(404);
    expect((await json(await send("GET", `/posts/${c.id}`, writer))).post).toMatchObject({ kind: "article", book: null });
  });

  it("only the author can change a book; only articles can be chapters", async () => {
    const book = (await json(await send("POST", "/skrim-books", writer, { title: "Mine" }))).book;
    expect((await send("PATCH", `/skrim-books/${book.id}`, other, { title: "Stolen" })).status).toBe(403);
    expect((await json(await send("PATCH", `/skrim-books/${book.id}`, writer, { status: "completed", title: "Mine (done)" }))).book).toMatchObject({ status: "completed", title: "Mine (done)" });
    const theirs = await article(other, "Not yours");
    expect((await send("POST", `/skrim-books/${book.id}/chapters`, writer, { postId: theirs.id })).status).toBe(403);
    const plain = (await json(await send("POST", "/posts", writer, { caption: "just a post" }))).post;
    expect((await send("POST", `/skrim-books/${book.id}/chapters`, writer, { postId: plain.id })).status).toBe(400);
    expect((await send("POST", "/posts", other, { kind: "article", title: "x", caption: "y", bookId: book.id })).status).toBe(403);
    expect((await send("POST", "/skrim-books", writer, { title: "  " })).status).toBe(400);
  });

  it("lists an author's books, hiding them from people they blocked", async () => {
    const mine = (await json(await send("GET", "/skrim-books", writer))).books;
    expect(mine.length).toBeGreaterThanOrEqual(1);
    expect((await json(await send("GET", `/skrim-books?authorId=${writer}`, reader))).books.length).toBe(mine.length);
    await pool.query("INSERT INTO blocked_users (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [writer, reader]);
    expect((await json(await send("GET", `/skrim-books?authorId=${writer}`, reader))).books).toEqual([]);
    expect((await send("GET", `/skrim-books/${mine[0].id}`, reader)).status).toBe(404);
  });

  it("the Library's old /books address is untouched (no clash), the shelf lists books, followers get a new-chapter alert", async () => {
    expect((await send("GET", "/books", reader)).status).toBe(404);
    const fan = `part18-fan-${stamp}`;
    await pool.query("INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [fan, writer]);
    const book = (await json(await send("POST", "/skrim-books", writer, { title: "Shelf Book" }))).book;
    const ch = await article(writer, "Alert me", { bookId: book.id });
    await new Promise((r) => setTimeout(r, 300));
    const n = await pool.query("SELECT metadata FROM notifications WHERE recipient_user_id = $1 AND type = 'new_chapter' AND content_id = $2", [fan, ch.id]);
    expect(n.rowCount).toBe(1);
    expect(n.rows[0].metadata).toMatchObject({ bookTitle: "Shelf Book", chapterNumber: 1 });
    const shelf = (await json(await send("GET", "/skrim-books/shelf", fan))).books;
    expect(shelf.some((b: any) => b.id === book.id && b.chapterCount === 1)).toBe(true);
    await pool.query("DELETE FROM notifications WHERE recipient_user_id = $1", [fan]);
    await pool.query("DELETE FROM follows WHERE follower_id = $1", [fan]);
  });
});

