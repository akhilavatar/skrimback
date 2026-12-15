/**
 * SkrimChat Books routes.
 *   POST   /skrim-books                         create a book            {title, description?, cover?}
 *   GET    /skrim-books?authorId=…              an author's books (default: yours)
 *   GET    /skrim-books/:id                     a book with its chapters
 *   PATCH  /skrim-books/:id                     edit title/description/cover/status (author only)
 *   DELETE /skrim-books/:id                     delete (chapters become standalone articles)
 *   POST   /skrim-books/:id/chapters            add one of your articles as the next chapter {postId}
 *   DELETE /skrim-books/:id/chapters/:postId    remove a chapter (it becomes a standalone article)
 * People who block each other can't see each other's books.
 * (Under /skrim-books, not /books: the Library's PDF code already uses /books.)
 */
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { logAudit } from "./logger.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { config } from "./config.js";
import { createBookSchema, updateBookSchema, bookIdParamSchema, bookChapterParamSchema, addChapterSchema } from "./validators/contentSchemas.js";
import { createBook, listBooksByAuthor, listShelfBooks, getBook, updateBook, deleteBook, addChapter, removeChapter, notifyNewChapter, type BookOutcome } from "./services/booksService.js";
import { areBlockedEitherDirection } from "./services/privacyService.js";

const booksRouter = Router();
/** BOK-B06: ?authorId= is checked like every other user id. */
const authorQuerySchema = z.object({ authorId: z.string().regex(/^[A-Za-z0-9._:@-]{1,128}$/).optional() });
const audit = (action: string, actorUserId: string, meta: Record<string, unknown>) => logAudit(`skrim_book_${action}`, { actorUserId, ...meta }, true);
const readLimiter = new TokenBucketRateLimiter("http-books-read");
const writeLimiter = new TokenBucketRateLimiter("http-books-write");
const READ_LIMIT = config.contentRateLimits.read;
const WRITE_LIMIT = config.contentRateLimits.write;

function limited(res: Response) {
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

function sendOutcome(res: Response, out: BookOutcome<any>, ok: (book: any) => unknown) {
  if (out.outcome === "not_found") { res.status(404).json({ success: false, error: "Not found." }); return; }
  if (out.outcome === "forbidden") { res.status(403).json({ success: false, error: "Only the book's author can do that." }); return; }
  if (out.outcome === "invalid") { sendValidationError(res, out.reason); return; }
  res.status(200).json({ success: true, ...(ok(out.book) as object) });
}

booksRouter.post("/skrim-books", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const body = createBookSchema.safeParse(req.body);
  if (!body.success) { sendValidationError(res, body.error.issues[0]?.message ?? "Invalid book"); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, WRITE_LIMIT))) { limited(res); return; }
    const book = await createBook(userId, body.data);
    audit("created", userId, { bookId: book.id });
    res.status(201).json({ success: true, book });
  })().catch(next);
});

booksRouter.get("/skrim-books", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  const qp = authorQuerySchema.safeParse(req.query);
  if (!qp.success) { sendValidationError(res, "Invalid author id"); return; }
  const authorId = qp.data.authorId || userId;
  (async () => {
    if (!(await readLimiter.consume(userId, READ_LIMIT))) { limited(res); return; }
    if (authorId !== userId && (await areBlockedEitherDirection(userId, authorId))) { res.status(200).json({ success: true, books: [] }); return; }
    res.status(200).json({ success: true, books: await listBooksByAuthor(authorId) });
  })().catch(next);
});

/** GET /skrim-books/shelf — "Written on SkrimChat": recently updated books with chapters. */
booksRouter.get("/skrim-books/shelf", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, READ_LIMIT))) { limited(res); return; }
    res.status(200).json({ success: true, books: await listShelfBooks(userId) });
  })().catch(next);
});

booksRouter.get("/skrim-books/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = bookIdParamSchema.safeParse(req.params);
  if (!p.success) { sendValidationError(res, "Invalid book id"); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, READ_LIMIT))) { limited(res); return; }
    const book = await getBook(p.data.id, userId);
    if (!book || (book.authorUserId !== userId && (await areBlockedEitherDirection(userId, book.authorUserId)))) {
      res.status(404).json({ success: false, error: "Book not found." });
      return;
    }
    res.status(200).json({ success: true, book });
  })().catch(next);
});

booksRouter.patch("/skrim-books/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = bookIdParamSchema.safeParse(req.params);
  const body = updateBookSchema.safeParse(req.body);
  if (!p.success) { sendValidationError(res, "Invalid book id"); return; }
  if (!body.success) { sendValidationError(res, body.error.issues[0]?.message ?? "Invalid update"); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, WRITE_LIMIT))) { limited(res); return; }
    const out = await updateBook(p.data.id, userId, body.data);
    if (out.outcome === "ok") audit("updated", userId, { bookId: p.data.id });
    sendOutcome(res, out, (book) => ({ book }));
  })().catch(next);
});

booksRouter.delete("/skrim-books/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = bookIdParamSchema.safeParse(req.params);
  if (!p.success) { sendValidationError(res, "Invalid book id"); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, WRITE_LIMIT))) { limited(res); return; }
    const out = await deleteBook(p.data.id, userId);
    if (out.outcome === "ok") audit("deleted", userId, { bookId: p.data.id });
    sendOutcome(res, out, () => ({}));
  })().catch(next);
});

booksRouter.post("/skrim-books/:id/chapters", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = bookIdParamSchema.safeParse(req.params);
  const body = addChapterSchema.safeParse(req.body);
  if (!p.success || !body.success) { sendValidationError(res, "Invalid book or post id"); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, WRITE_LIMIT))) { limited(res); return; }
    const out = await addChapter(p.data.id, body.data.postId, userId);
    if (out.outcome !== "ok") { sendOutcome(res, out, () => ({})); return; }
    audit("chapter_added", userId, { bookId: p.data.id, postId: body.data.postId });
    void notifyNewChapter({ authorUserId: userId, bookId: p.data.id, bookTitle: out.book.bookTitle, postId: body.data.postId, chapterNumber: out.book.chapterNumber }).catch(() => {});
    res.status(200).json({ success: true, chapterNumber: out.book.chapterNumber, book: await getBook(p.data.id, userId) });
  })().catch(next);
});

booksRouter.delete("/skrim-books/:id/chapters/:postId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = bookChapterParamSchema.safeParse(req.params);
  if (!p.success) { sendValidationError(res, "Invalid book or post id"); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, WRITE_LIMIT))) { limited(res); return; }
    const out = await removeChapter(p.data.id, p.data.postId, userId);
    if (out.outcome === "ok") audit("chapter_removed", userId, { bookId: p.data.id, postId: p.data.postId });
    sendOutcome(res, out, (book) => ({ book }));
  })().catch(next);
});

export { booksRouter };
