// -----------------------------------------------------------------------------
// src/railRegistry.ts — Skrim Rail, the train tracker inside SkrimChat.
//
// Every route answers 404 until RAIL_ENABLED=true (config.rail.enabled).
//
//   GET /rail/status                 round 3: on/off, data sources and counts (for "About data")
//   GET /rail/search?q=              round 3: trains by number or name, stations by code or name
//   GET /rail/trains/:number         round 3: one train and its stops (times in minutes after
//                                    00:00 India time on the run date; see src/data/rail/time.ts)
//   GET /rail/stations/:code         round 3: one station and every train that calls there
//
// Timetable data only: nothing here is about users, so reads aren't logged.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { railSearchQuerySchema, stationParamSchema, trainParamSchema } from "./validators/railSchemas.js";
import { getStation, getTrain, listSources, railCounts, searchRail } from "./services/rail/railService.js";

const readLimiter = new TokenBucketRateLimiter("http-rail-read");

export const railRouter = Router();

const tooMany = (res: Response) => res.status(429).json({ success: false, error: "Too many requests. Try again in a minute." });

// The switch: until Skrim Rail is turned on, it doesn't exist.
railRouter.use("/rail", (_req: Request, res: Response, next: NextFunction) => {
  if (!config.rail.enabled) {
    res.status(404).json({ success: false, error: "Skrim Rail isn't switched on." });
    return;
  }
  next();
});

railRouter.get("/rail/status", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.rail.readRateLimit))) return tooMany(res);
    const [sources, counts] = await Promise.all([listSources(), railCounts()]);
    res.set("Cache-Control", "private, max-age=300").json({ success: true, enabled: true, sources, counts });
  })().catch(next);
});

railRouter.get("/rail/search", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = railSearchQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid search");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.rail.readRateLimit))) return tooMany(res);
    const result = await searchRail(parsed.data.q);
    res.set("Cache-Control", "private, max-age=300").json({ success: true, ...result });
  })().catch(next);
});

railRouter.get("/rail/trains/:number", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = trainParamSchema.safeParse(req.params);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid train number");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.rail.readRateLimit))) return tooMany(res);
    const result = await getTrain(parsed.data.number);
    if (!result) {
      res.status(404).json({ success: false, error: "We don't have that train." });
      return;
    }
    res.set("Cache-Control", "private, max-age=600").json({ success: true, ...result });
  })().catch(next);
});

railRouter.get("/rail/stations/:code", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = stationParamSchema.safeParse(req.params);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid station code");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.rail.readRateLimit))) return tooMany(res);
    const result = await getStation(parsed.data.code);
    if (!result) {
      res.status(404).json({ success: false, error: "We don't have that station." });
      return;
    }
    res.set("Cache-Control", "private, max-age=600").json({ success: true, ...result });
  })().catch(next);
});
