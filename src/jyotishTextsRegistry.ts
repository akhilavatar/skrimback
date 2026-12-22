// -----------------------------------------------------------------------------
// src/jyotishTextsRegistry.ts — Jyotish Mitra round 2: explanation library.
//
// For everyone signed in:
//   GET  /jyotish/texts?lang=te&keys=a,b | &prefix=glossary.
//        approved explanations (falls back to approved English)
//   GET  /jyotish/learn              round 49: every Learn page with its facts table
//                                    (texts come from /jyotish/texts?prefix=learn.)
//   GET  /jyotish/languages          languages offered to users (round 16: with
//                                    coverage; editors see all 50 with ?all=1)
//
// For the astrologer and translators (JYOTISH_EDITOR_USER_IDS /
// JYOTISH_APPROVER_USER_IDS; everyone else gets 404 as if these didn't exist):
//   GET    /jyotish/editor/me                 { canEdit, canApprove } (200 for all)
//   GET    /jyotish/editor/catalog?lang=      every key with missing/draft/approved
//   GET    /jyotish/editor/texts/:key?lang=   published, draft, English, history
//   PUT    /jyotish/editor/texts/:key         save a draft {lang,title,simple,detail?,tone?}
//   POST   /jyotish/editor/texts/:key/approve {lang}  publish the draft (approvers)
//   POST   /jyotish/editor/texts/:key/discard {lang}  throw the draft away
//   Round 16:
//   GET    /jyotish/editor/export?lang=       the whole catalog as CSV for translators
//   POST   /jyotish/editor/import             {lang, rows[<=200]} saves drafts only
//   POST   /jyotish/editor/approve-all        {lang, expectedCount} (approvers)
//   Round 30:
//   GET    /jyotish/editor/starter            languages that have starter drafts, with counts
//   POST   /jyotish/editor/load-starter       {lang} fills only EMPTY slots with starter
//                                             drafts; nothing is published until approved
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { approveAllBodySchema, editorKeyParamSchema, editorLangQuerySchema, exportQuerySchema, importBodySchema, langBodySchema, saveDraftSchema, textsQuerySchema } from "./validators/jyotishSchemas.js";
import { approveDraft, catalogKeysWithPrefix, catalogStatus, discardDraft, getEditorText, getPublishedTexts, saveDraft } from "./services/jyotish/textService.js";
import { catalogEntry } from "./services/jyotish/textCatalog.js";
import { RTL_LANGUAGES } from "./services/jyotish/languages.js";
import { approveAll, exportCsv, forgetCoverage, importRows, languageList } from "./services/jyotish/languageService.js";
import "./services/jyotish/uiStrings.js";
import { learnGroups } from "./services/jyotish/learnTopics.js";
import { loadStarter, starterSummary } from "./services/jyotish/starterService.js";

const readLimiter = new TokenBucketRateLimiter("http-jyotish-texts");
const writeLimiter = new TokenBucketRateLimiter("http-jyotish-editor-write");

export const jyotishTextsRouter = Router();

const canApprove = (userId: string) => config.jyotish.approverUserIds.includes(userId);
const canEdit = (userId: string) => canApprove(userId) || config.jyotish.editorUserIds.includes(userId);

function notFound(res: Response): void {
  res.status(404).json({ success: false, error: "Not found." });
}
function tooMany(res: Response): void {
  res.status(429).json({ success: false, error: "Too many requests. Try again in a minute." });
}

jyotishTextsRouter.get("/jyotish/texts", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = textsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.jyotish.textsReadRateLimit))) return tooMany(res);
    const { lang, keys, prefix } = parsed.data;
    const all = Array.from(new Set([...keys, ...(prefix ? catalogKeysWithPrefix(prefix) : [])])).slice(0, 400);
    const texts = await getPublishedTexts(all, lang);
    res.set("Cache-Control", "private, max-age=300").json({ success: true, lang, rtl: RTL_LANGUAGES.has(lang), texts });
  })().catch(next);
});

jyotishTextsRouter.get("/jyotish/learn", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.jyotish.textsReadRateLimit))) return tooMany(res);
    res.set("Cache-Control", "private, max-age=3600").json({ success: true, groups: learnGroups() });
  })().catch(next);
});

jyotishTextsRouter.get("/jyotish/languages", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  // Editors and approvers can ask for every language, with how much of each is approved.
  const all = req.query.all === "1" && canEdit(userId);
  (async () => {
    if (!(await readLimiter.consume(userId, config.jyotish.textsReadRateLimit))) return tooMany(res);
    const languages = await languageList(all);
    res.set("Cache-Control", all ? "private, no-store" : "private, max-age=600").json({ success: true, languages });
  })().catch(next);
});

jyotishTextsRouter.get("/jyotish/editor/me", requireJwtAuth, (req: Request, res: Response) => {
  const userId = req.authUser!.userId;
  res.json({ success: true, canEdit: canEdit(userId), canApprove: canApprove(userId) });
});

jyotishTextsRouter.get("/jyotish/editor/catalog", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  if (!canEdit(userId)) return notFound(res);
  const parsed = editorLangQuerySchema.safeParse(req.query);
  if (!parsed.success) return sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid language");
  (async () => {
    const status = await catalogStatus(parsed.data.lang);
    res.json({ success: true, lang: parsed.data.lang, ...status });
  })().catch(next);
});

jyotishTextsRouter.get("/jyotish/editor/texts/:key", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  if (!canEdit(userId)) return notFound(res);
  const p = editorKeyParamSchema.safeParse(req.params);
  const q = editorLangQuerySchema.safeParse(req.query);
  if (!p.success || !q.success) return sendValidationError(res, "Invalid text or language");
  (async () => {
    const text = await getEditorText(p.data.key, q.data.lang);
    if (!text) return notFound(res);
    res.json({ success: true, text, canApprove: canApprove(userId) });
  })().catch(next);
});

jyotishTextsRouter.put("/jyotish/editor/texts/:key", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  if (!canEdit(userId)) return notFound(res);
  const p = editorKeyParamSchema.safeParse(req.params);
  const b = saveDraftSchema.safeParse(req.body);
  if (!p.success) return sendValidationError(res, "Invalid text key");
  if (!b.success) return sendValidationError(res, b.error.issues[0]?.message ?? "Invalid text");
  const entry = catalogEntry(p.data.key);
  if (!entry) return notFound(res);
  if (!entry.hasTone && b.data.tone) return sendValidationError(res, "This text doesn't take a tone");
  (async () => {
    if (!(await writeLimiter.consume(userId, config.jyotish.editorWriteRateLimit))) return tooMany(res);
    await saveDraft(p.data.key, b.data.lang, { title: b.data.title, simple: b.data.simple, detail: b.data.detail || null, tone: b.data.tone ?? null }, userId);
    logAudit("jyotish_text_draft_saved", { key: p.data.key, lang: b.data.lang, actorUserId: userId }, true);
    res.json({ success: true });
  })().catch(next);
});

jyotishTextsRouter.post("/jyotish/editor/texts/:key/approve", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  if (!canEdit(userId)) return notFound(res);
  if (!canApprove(userId)) {
    res.status(403).json({ success: false, error: "Only the astrologer can approve texts." });
    return;
  }
  const p = editorKeyParamSchema.safeParse(req.params);
  const b = langBodySchema.safeParse(req.body);
  if (!p.success || !b.success) return sendValidationError(res, "Invalid text or language");
  (async () => {
    if (!(await writeLimiter.consume(userId, config.jyotish.editorWriteRateLimit))) return tooMany(res);
    const ok = await approveDraft(p.data.key, b.data.lang, userId);
    if (!ok) {
      res.status(409).json({ success: false, error: "There is no draft to approve." });
      return;
    }
    forgetCoverage();
    logAudit("jyotish_text_approved", { key: p.data.key, lang: b.data.lang, actorUserId: userId }, true);
    res.json({ success: true });
  })().catch(next);
});

jyotishTextsRouter.post("/jyotish/editor/texts/:key/discard", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  if (!canEdit(userId)) return notFound(res);
  const p = editorKeyParamSchema.safeParse(req.params);
  const b = langBodySchema.safeParse(req.body);
  if (!p.success || !b.success) return sendValidationError(res, "Invalid text or language");
  (async () => {
    if (!(await writeLimiter.consume(userId, config.jyotish.editorWriteRateLimit))) return tooMany(res);
    const ok = await discardDraft(p.data.key, b.data.lang, userId);
    if (!ok) {
      res.status(409).json({ success: false, error: "There is no draft to throw away." });
      return;
    }
    logAudit("jyotish_text_draft_discarded", { key: p.data.key, lang: b.data.lang, actorUserId: userId }, true);
    res.json({ success: true });
  })().catch(next);
});

jyotishTextsRouter.get("/jyotish/editor/export", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  if (!canEdit(userId)) return notFound(res);
  const q = exportQuerySchema.safeParse(req.query);
  if (!q.success) return sendValidationError(res, q.error.issues[0]?.message ?? "Invalid language");
  (async () => {
    if (!(await readLimiter.consume(userId, config.jyotish.textsReadRateLimit))) return tooMany(res);
    const csv = await exportCsv(q.data.lang);
    logAudit("jyotish_texts_exported", { lang: q.data.lang, actorUserId: userId }, true);
    res
      .set("Content-Type", "text/csv; charset=utf-8")
      .set("Content-Disposition", `attachment; filename="jyotish-mitra-${q.data.lang}.csv"`)
      .set("Cache-Control", "private, no-store")
      // A byte-order mark so Excel opens the file as UTF-8 (Telugu, Hindi, Urdu and the rest show correctly).
      .send("\uFEFF" + csv);
  })().catch(next);
});

jyotishTextsRouter.post("/jyotish/editor/import", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  if (!canEdit(userId)) return notFound(res);
  const b = importBodySchema.safeParse(req.body);
  if (!b.success) return sendValidationError(res, b.error.issues[0]?.message ?? "Invalid import");
  (async () => {
    if (!(await writeLimiter.consume(userId, config.jyotish.editorWriteRateLimit))) return tooMany(res);
    const result = await importRows(b.data.lang, b.data.rows, userId);
    logAudit("jyotish_texts_imported", { lang: b.data.lang, saved: result.saved, unchanged: result.unchanged, skipped: result.skipped.length, actorUserId: userId }, true);
    res.json({ success: true, ...result });
  })().catch(next);
});

jyotishTextsRouter.post("/jyotish/editor/approve-all", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  if (!canEdit(userId)) return notFound(res);
  if (!canApprove(userId)) {
    res.status(403).json({ success: false, error: "Only the astrologer can approve texts." });
    return;
  }
  const b = approveAllBodySchema.safeParse(req.body);
  if (!b.success) return sendValidationError(res, b.error.issues[0]?.message ?? "Invalid request");
  (async () => {
    if (!(await writeLimiter.consume(userId, config.jyotish.editorWriteRateLimit))) return tooMany(res);
    const r = await approveAll(b.data.lang, b.data.expectedCount, userId);
    if (!r.ok) {
      res.status(409).json({ success: false, error: `The number of drafts changed: there are ${r.count} now. Check them again before approving.`, count: r.count });
      return;
    }
    logAudit("jyotish_texts_approved_all", { lang: b.data.lang, count: r.count, actorUserId: userId }, true);
    res.json({ success: true, approved: r.count });
  })().catch(next);
});

// ---- Round 30: starter drafts ----
jyotishTextsRouter.get("/jyotish/editor/starter", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  if (!canEdit(userId)) return notFound(res);
  (async () => {
    res.json({ success: true, packs: await starterSummary() });
  })().catch(next);
});

jyotishTextsRouter.post("/jyotish/editor/load-starter", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  if (!canEdit(userId)) return notFound(res);
  const b = langBodySchema.safeParse(req.body);
  if (!b.success) return sendValidationError(res, b.error.issues[0]?.message ?? "Invalid request");
  (async () => {
    if (!(await writeLimiter.consume(userId, config.jyotish.editorWriteRateLimit))) return tooMany(res);
    const r = await loadStarter(b.data.lang);
    if (!r) {
      res.status(404).json({ success: false, error: "There are no starter drafts for this language yet." });
      return;
    }
    logAudit("jyotish_starter_loaded", { lang: b.data.lang, loaded: r.loaded, kept: r.kept, skipped: r.skipped, actorUserId: userId }, true);
    res.json({ success: true, ...r });
  })().catch(next);
});
