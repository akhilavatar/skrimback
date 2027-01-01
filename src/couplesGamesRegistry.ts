// -----------------------------------------------------------------------------
// src/couplesGamesRegistry.ts
//
// Couples games round 2: play a Couples game with your partner online (see
// src/services/couplesGames/couplesSessionsService.ts). Both accounts must be
// 18+ by date of birth and share a 1:1 chat.
//
//   POST /couples-sessions                      {gameRef, conversationId} invite the other person in that chat
//                                               (gameRef: a live Couples creator game with online play, or
//                                               "skrim:knowme" / "skrim:drawguess" / "skrim:truthdare" / "skrim:memory"); pushes "couples-invite"
//   GET  /couples-sessions                      {invites, playing, sent}
//   GET  /couples-sessions/:sessionId           the session (members only, else 404)
//   POST /couples-sessions/:sessionId/accept    the invited person says yes; pushes "couples-session" accepted
//   POST /couples-sessions/:sessionId/decline   the invited person says no
//   POST /couples-sessions/:sessionId/leave     either person leaves; the moves are deleted
//   POST /couples-sessions/:sessionId/moves     {move} any JSON up to COUPLES_GAMES_MAX_MOVE_BYTES → {seq};
//                                               pushes "couples-move" {sessionId, seq, move} to the partner
//   GET  /couples-sessions/:sessionId/moves     ?after=&limit= → {moves: [{seq, fromMe, move}], status}
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logAudit, logWarn } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { createSessionSchema, sessionIdParamSchema, sendMoveSchema, listMovesQuerySchema } from "./validators/couplesGamesSchemas.js";
import {
  createSession, listMySessions, getSession, acceptSession, declineSession, leaveSession, sendMove, listMoves, type SessionOutcome,
} from "./services/couplesGames/couplesSessionsService.js";

const couplesGamesRouter = Router();
const readLimiter = new TokenBucketRateLimiter("http-couples-games-read");
const writeLimiter = new TokenBucketRateLimiter("http-couples-games-write");
const moveLimiter = new TokenBucketRateLimiter("http-couples-games-move");

function limited(res: Response, userId: string, route: string) {
  logWarn("Couples games rate limited", { userId, route });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

function sendOutcome<T>(res: Response, out: SessionOutcome<T>, ok: (value: T) => void) {
  if (out.outcome === "not_found") { res.status(404).json({ success: false, error: "Not found." }); return; }
  if (out.outcome === "invalid") { sendValidationError(res, out.reason); return; }
  if (out.outcome === "conflict") { res.status(409).json({ success: false, error: out.reason }); return; }
  ok(out.value);
}

couplesGamesRouter.post("/couples-sessions", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const body = createSessionSchema.safeParse(req.body);
  if (!body.success) { sendValidationError(res, body.error.issues[0]?.message ?? "Invalid invite"); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.couplesGames.writeRateLimit))) { limited(res, userId, "create"); return; }
    const out = await createSession(userId, body.data);
    sendOutcome(res, out, (session) => {
      logAudit("couples_session_created", { actorUserId: userId, sessionId: session.sessionId, gameRef: session.gameRef }, true);
      res.status(201).json({ success: true, session });
    });
  })().catch(next);
});

couplesGamesRouter.get("/couples-sessions", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.couplesGames.readRateLimit))) { limited(res, userId, "list"); return; }
    res.status(200).json({ success: true, ...(await listMySessions(userId)) });
  })().catch(next);
});

couplesGamesRouter.get("/couples-sessions/:sessionId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = sessionIdParamSchema.safeParse(req.params);
  if (!p.success) { res.status(404).json({ success: false, error: "Not found." }); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.couplesGames.readRateLimit))) { limited(res, userId, "get"); return; }
    const session = await getSession(userId, p.data.sessionId);
    if (!session) { res.status(404).json({ success: false, error: "Not found." }); return; }
    res.status(200).json({ success: true, session });
  })().catch(next);
});

function simpleRoute(action: "accept" | "decline" | "leave") {
  return (req: Request, res: Response, next: NextFunction) => {
    const p = sessionIdParamSchema.safeParse(req.params);
    if (!p.success) { res.status(404).json({ success: false, error: "Not found." }); return; }
    const userId = req.authUser!.userId;
    (async () => {
      if (!(await writeLimiter.consume(userId, config.couplesGames.writeRateLimit))) { limited(res, userId, action); return; }
      if (action === "accept") {
        const out = await acceptSession(userId, p.data.sessionId);
        sendOutcome(res, out, (session) => {
          logAudit("couples_session_accepted", { actorUserId: userId, sessionId: p.data.sessionId }, true);
          res.status(200).json({ success: true, session });
        });
        return;
      }
      const out = action === "decline" ? await declineSession(userId, p.data.sessionId) : await leaveSession(userId, p.data.sessionId);
      sendOutcome(res, out, () => {
        logAudit(`couples_session_${action === "decline" ? "declined" : "left"}`, { actorUserId: userId, sessionId: p.data.sessionId }, true);
        res.status(200).json({ success: true });
      });
    })().catch(next);
  };
}
couplesGamesRouter.post("/couples-sessions/:sessionId/accept", requireJwtAuth, simpleRoute("accept"));
couplesGamesRouter.post("/couples-sessions/:sessionId/decline", requireJwtAuth, simpleRoute("decline"));
couplesGamesRouter.post("/couples-sessions/:sessionId/leave", requireJwtAuth, simpleRoute("leave"));

couplesGamesRouter.post("/couples-sessions/:sessionId/moves", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = sessionIdParamSchema.safeParse(req.params);
  if (!p.success) { res.status(404).json({ success: false, error: "Not found." }); return; }
  const body = sendMoveSchema.safeParse(req.body ?? {});
  if (!body.success) { sendValidationError(res, "Send a move."); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await moveLimiter.consume(userId, config.couplesGames.moveRateLimit))) { limited(res, userId, "move"); return; }
    const out = await sendMove(userId, p.data.sessionId, body.data.move);
    sendOutcome(res, out, (v) => res.status(201).json({ success: true, ...v }));
  })().catch(next);
});

couplesGamesRouter.get("/couples-sessions/:sessionId/moves", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = sessionIdParamSchema.safeParse(req.params);
  if (!p.success) { res.status(404).json({ success: false, error: "Not found." }); return; }
  const q = listMovesQuerySchema.safeParse(req.query);
  if (!q.success) { sendValidationError(res, q.error.issues[0]?.message ?? "Invalid query"); return; }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.couplesGames.readRateLimit))) { limited(res, userId, "moves"); return; }
    const out = await listMoves(userId, p.data.sessionId, q.data.after, q.data.limit);
    sendOutcome(res, out, (v) => res.status(200).json({ success: true, ...v }));
  })().catch(next);
});

export { couplesGamesRouter };
