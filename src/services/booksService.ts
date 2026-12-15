/**
 * SkrimChat Books — a titled collection of article chapters.
 *
 *  - Only articles (pulse_posts.kind = 'article') can be chapters, and only
 *    the book's author can add/remove them.
 *  - Chapters are numbered 1..n with no gaps; removing one renumbers the
 *    rest, and the removed article becomes a normal standalone article.
 *  - Deleting a book keeps every chapter as a standalone article.
 */
import { pool } from "../db/pool.js";
import type { ArticleCover } from "./pulsePostsService.js";

export type BookStatus = "ongoing" | "completed";

export interface BookChapterView {
  postId: string;
  chapterNumber: number;
  title: string | null;
  /** Characters in the chapter's body (client turns this into read time). */
  length: number;
  createdAt: string;
}

export interface BookView {
  id: string;
  authorUserId: string;
  title: string;
  description: string | null;
  cover: ArticleCover | null;
  status: BookStatus;
  chapterCount: number;
  createdAt: string;
  updatedAt: string;
  chapters?: BookChapterView[];
}

interface BookRow {
  id: string;
  author_user_id: string;
  title: string;
  description: string | null;
  cover: ArticleCover | null;
  status: BookStatus;
  chapter_count?: string | number;
  created_at: Date | string;
  updated_at: Date | string;
}

const iso = (d: Date | string) => new Date(d).toISOString();

function mapBook(r: BookRow): BookView {
  return {
    id: r.id,
    authorUserId: r.author_user_id,
    title: r.title,
    description: r.description,
    cover: r.cover,
    status: r.status,
    chapterCount: Number(r.chapter_count ?? 0),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

const SELECT_BOOK = `
  SELECT b.*, (SELECT count(*) FROM pulse_posts p WHERE p.book_id = b.id) AS chapter_count
    FROM books b`;

export async function createBook(authorUserId: string, input: { title: string; description?: string; cover?: ArticleCover }): Promise<BookView> {
  const r = await pool.query<BookRow>(
    `INSERT INTO books (author_user_id, title, description, cover) VALUES ($1, $2, $3, $4) RETURNING *, 0 AS chapter_count`,
    [authorUserId, input.title.trim(), input.description?.trim() || null, input.cover ? JSON.stringify(input.cover) : null],
  );
  return mapBook(r.rows[0]);
}

/** Books by one author, most recently updated first. */
export async function listBooksByAuthor(authorUserId: string): Promise<BookView[]> {
  const r = await pool.query<BookRow>(`${SELECT_BOOK} WHERE b.author_user_id = $1 ORDER BY b.updated_at DESC LIMIT 100`, [authorUserId]);
  return r.rows.map(mapBook);
}

/**
 * A book with its chapters in order (null if it doesn't exist). BOK-B06:
 * someone other than the author doesn't see chapters that are still
 * scheduled (not unlocked yet).
 */
export async function getBook(id: string, viewerId?: string): Promise<BookView | null> {
  const r = await pool.query<BookRow>(`${SELECT_BOOK} WHERE b.id = $1`, [id]);
  if (!r.rows[0]) return null;
  const book = mapBook(r.rows[0]);
  const ch = await pool.query<{ id: string; chapter_number: number; title: string | null; len: number; created_at: Date | string }>(
    `SELECT id, chapter_number, title, length(caption) AS len, created_at FROM pulse_posts
      WHERE book_id = $1 AND (author_user_id = $2 OR unlock_at IS NULL OR unlock_at <= now())
      ORDER BY chapter_number`,
    [id, viewerId ?? book.authorUserId],
  );
  book.chapters = ch.rows.map((c) => ({ postId: c.id, chapterNumber: c.chapter_number, title: c.title, length: Number(c.len) || 0, createdAt: iso(c.created_at) }));
  if (viewerId && viewerId !== book.authorUserId) book.chapterCount = book.chapters.length;
  return book;
}

export type BookOutcome<T = BookView> = { outcome: "ok"; book: T } | { outcome: "not_found" } | { outcome: "forbidden" } | { outcome: "invalid"; reason: string };

async function ownedBook(id: string, requesterId: string): Promise<BookOutcome<BookRow>> {
  const r = await pool.query<BookRow>(`SELECT * FROM books WHERE id = $1`, [id]);
  const row = r.rows[0];
  if (!row) return { outcome: "not_found" };
  if (row.author_user_id !== requesterId) return { outcome: "forbidden" };
  return { outcome: "ok", book: row };
}

export async function updateBook(
  id: string,
  requesterId: string,
  patch: { title?: string; description?: string | null; cover?: ArticleCover | null; status?: BookStatus },
): Promise<BookOutcome> {
  const owned = await ownedBook(id, requesterId);
  if (owned.outcome !== "ok") return owned;
  await pool.query(
    `UPDATE books SET
       title = COALESCE($2, title),
       description = CASE WHEN $3 THEN $4 ELSE description END,
       cover = CASE WHEN $5 THEN $6::jsonb ELSE cover END,
       status = COALESCE($7, status),
       updated_at = now()
     WHERE id = $1`,
    [
      id,
      patch.title?.trim() || null,
      patch.description !== undefined, patch.description?.trim() || null,
      patch.cover !== undefined, patch.cover ? JSON.stringify(patch.cover) : null,
      patch.status ?? null,
    ],
  );
  return { outcome: "ok", book: (await getBook(id))! };
}

/** Deletes a book; its chapters become standalone articles. */
export async function deleteBook(id: string, requesterId: string): Promise<BookOutcome<null>> {
  const owned = await ownedBook(id, requesterId);
  if (owned.outcome !== "ok") return owned as BookOutcome<null>;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`UPDATE pulse_posts SET book_id = NULL, chapter_number = NULL WHERE book_id = $1`, [id]);
    await client.query(`DELETE FROM books WHERE id = $1`, [id]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  return { outcome: "ok", book: null };
}

/** Adds one of your own articles to the end of one of your books. */
export async function addChapter(bookId: string, postId: string, requesterId: string): Promise<BookOutcome<{ chapterNumber: number; bookTitle: string }>> {
  const owned = await ownedBook(bookId, requesterId);
  if (owned.outcome !== "ok") return owned as any;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Serialise chapter numbering per book.
    await client.query(`SELECT id FROM books WHERE id = $1 FOR UPDATE`, [bookId]);
    const p = await client.query<{ author_user_id: string; kind: string; book_id: string | null }>(
      `SELECT author_user_id, kind, book_id FROM pulse_posts WHERE id = $1 FOR UPDATE`,
      [postId],
    );
    const post = p.rows[0];
    if (!post) { await client.query("ROLLBACK"); return { outcome: "not_found" }; }
    if (post.author_user_id !== requesterId) { await client.query("ROLLBACK"); return { outcome: "forbidden" }; }
    if (post.kind !== "article") { await client.query("ROLLBACK"); return { outcome: "invalid", reason: "Only articles can be added to a book." }; }
    if (post.book_id) { await client.query("ROLLBACK"); return { outcome: "invalid", reason: "This article is already a chapter of a book." }; }
    const n = await client.query<{ next: number }>(`SELECT COALESCE(max(chapter_number), 0) + 1 AS next FROM pulse_posts WHERE book_id = $1`, [bookId]);
    const chapterNumber = Number(n.rows[0].next);
    await client.query(`UPDATE pulse_posts SET book_id = $2, chapter_number = $3 WHERE id = $1`, [postId, bookId, chapterNumber]);
    await client.query(`UPDATE books SET updated_at = now() WHERE id = $1`, [bookId]);
    await client.query("COMMIT");
    return { outcome: "ok", book: { chapterNumber, bookTitle: owned.book.title } };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

/** Removes a chapter (it becomes a standalone article); later chapters move up by one. */
export async function removeChapter(bookId: string, postId: string, requesterId: string): Promise<BookOutcome> {
  const owned = await ownedBook(bookId, requesterId);
  if (owned.outcome !== "ok") return owned;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT id FROM books WHERE id = $1 FOR UPDATE`, [bookId]);
    const p = await client.query<{ chapter_number: number }>(`SELECT chapter_number FROM pulse_posts WHERE id = $1 AND book_id = $2`, [postId, bookId]);
    if (!p.rows[0]) { await client.query("ROLLBACK"); return { outcome: "not_found" }; }
    const removed = p.rows[0].chapter_number;
    await client.query(`UPDATE pulse_posts SET book_id = NULL, chapter_number = NULL WHERE id = $1`, [postId]);
    // Renumber one at a time in order so the unique (book, chapter) index never clashes.
    const later = await client.query<{ id: string; chapter_number: number }>(
      `SELECT id, chapter_number FROM pulse_posts WHERE book_id = $1 AND chapter_number > $2 ORDER BY chapter_number`,
      [bookId, removed],
    );
    for (const row of later.rows) {
      await client.query(`UPDATE pulse_posts SET chapter_number = $2 WHERE id = $1`, [row.id, row.chapter_number - 1]);
    }
    await client.query(`UPDATE books SET updated_at = now() WHERE id = $1`, [bookId]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  return { outcome: "ok", book: (await getBook(bookId))! };
}

/** Book titles for a set of book ids (used to label chapters in the feed). */
export async function getBookTitles(ids: string[]): Promise<Record<string, string>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (unique.length === 0) return {};
  const r = await pool.query<{ id: string; title: string }>(`SELECT id, title FROM books WHERE id = ANY($1::uuid[])`, [unique]);
  return Object.fromEntries(r.rows.map((x) => [x.id, x.title]));
}

/**
 * "Written on SkrimChat" shelf: recently updated books that have at least
 * one chapter, newest first. Books by people the caller has blocked (or who
 * blocked the caller) are left out.
 */
export async function listShelfBooks(callerUserId: string, limit = 30): Promise<BookView[]> {
  const r = await pool.query<BookRow>(
    `${SELECT_BOOK}
      WHERE EXISTS (SELECT 1 FROM pulse_posts p WHERE p.book_id = b.id)
        AND NOT EXISTS (
          SELECT 1 FROM blocked_users bu
           WHERE (bu.blocker_id = $1 AND bu.blocked_id = b.author_user_id)
              OR (bu.blocker_id = b.author_user_id AND bu.blocked_id = $1))
      ORDER BY b.updated_at DESC
      LIMIT $2`,
    [callerUserId, Math.min(Math.max(limit, 1), 60)],
  );
  return r.rows.map(mapBook);
}

/** Tells the author's followers that a new chapter is out (best effort). */
export async function notifyNewChapter(input: { authorUserId: string; bookId: string; bookTitle: string; postId: string; chapterNumber: number }): Promise<number> {
  const { createNotification } = await import("./notificationsService.js");
  const f = await pool.query<{ follower_id: string }>(`SELECT follower_id FROM follows WHERE followee_id = $1 LIMIT 1000`, [input.authorUserId]);
  let sent = 0;
  for (const row of f.rows) {
    try {
      const n = await createNotification({
        recipientUserId: row.follower_id,
        actorUserId: input.authorUserId,
        type: "new_chapter",
        contentType: "pulse_post",
        contentId: input.postId,
        metadata: { bookId: input.bookId, bookTitle: input.bookTitle, chapterNumber: input.chapterNumber },
      });
      if (n) sent++;
    } catch { /* one failed alert never blocks the chapter */ }
  }
  return sent;
}
