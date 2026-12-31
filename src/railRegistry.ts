// -----------------------------------------------------------------------------
// src/railRegistry.ts — Skrim Rail, the train tracker inside SkrimChat.
//
// On by default; every route answers 404 when RAIL_ENABLED=false (config.rail.enabled).
//
//   GET /rail/status                 round 3: on/off, data sources and counts (for "About data")
//   GET /rail/search?q=              round 3: trains by number or name, stations by code or name
//   GET /rail/between?from=&to=&date=  trains that call at both, in that order, boarding on that date
//   POST /rail/time-issues           "This time is wrong" at one stop (admins: GET /rail/admin/time-issues, DELETE /:id)
//   GET /rail/trains/:number         round 3: one train and its stops (times in minutes after
//                                    00:00 India time on the run date; see src/data/rail/time.ts)
//   GET /rail/stations/:code         round 3: one station and every train that calls there
//   GET /rail/trains/:number/route   round 4: the train's route line ([lon, lat] points, km of
//                                    each stop, "tracks" / "mixed" / "straight"), or route: null
//   GET /rail/trains/:number/live?date=  round 5: where the train should be now by its timetable
//                                    (label "timetable_estimate"), its expected time at every stop.
//                                    round 7: riders' places on top ("live_riders", "last_known",
//                                    "cell_based"), with the delay worked out from them.
//                                    date = the run date (the day it left its first station);
//                                    without it, the run that matters now.
//   POST /rail/journeys              round 6: "I'm on this train" (needs the current consent version)
//   GET  /rail/journeys/active       round 6: the caller's open journey, or null
//   POST /rail/journeys/:id/points   round 6: a batch of the phone's places (own open journey only)
//   POST /rail/journeys/:id/end      round 6: stop sharing
//   GET  /rail/stations/:code/board?hours=2  round 8: trains due there soon, with live delays
//   GET    /rail/watches             round 9: trains the caller follows
//   POST   /rail/watches             round 9: follow a train run (late and close-to-station alerts)
//   PATCH  /rail/watches/:id         round 9: change the alerts
//   DELETE /rail/watches/:id         round 9: stop following
//   POST   /rail/shares              round 10: a "share my journey" link for a run (train-level only)
//   GET    /rail/shares              round 10: the caller's open links
//   DELETE /rail/shares/:token       round 10: turn a link off
//   GET    /rail/share/:token        round 10: open a link: the run, the sharer's two stations and
//                                    the train's live view. Never the sharer's own location or id.
//   POST   /rail/reports             round 11: a rider's report at a station (platform, arrived,
//                                    departed, crowd); one of each per account, run and station
//   GET    /rail/trains/:number/reports?date=  round 11: the run's reports summed up per station
//                                    (never who reported), plus the caller's own reports
//   GET    /rail/live-map            live-map round 2: every train on the move now, with its next minute
//   GET    /rail/network             live-map round 2: the lines and end stations drawn under them
//   POST   /rail/passing             live-map round 5: trains that just passed a place, or soon will.
//                                    The place is used for the answer only: never stored or logged.
//   GET    /rail/trips               live-map round 6: the caller's own travel log
//   POST   /rail/trips               live-map round 6: add a trip (train, two stations, the day boarded)
//   DELETE /rail/trips/:id           live-map round 6: remove one
//   GET    /rail/trains/:number/stats  live-map round 7: speed between stops, and delay history from riders
//   GET    /rail/station-game        live-map round 8: today's Station Khoj (clues so far; the answer only when over)
//   POST   /rail/station-game/guess  live-map round 8: one guess
// round 11: the station board rows carry the platform riders reported.
//   GET    /rail/me                  round 12: what Skrim Rail keeps about the caller (counts, dates)
//   DELETE /rail/me                  round 12: delete all of the caller's Skrim Rail data ({confirm:"DELETE"})
//   GET    /rail/admin/quality       round 12: data quality counts (Skrim Rail admins only)
//   GET    /rail/admin/trains/:number/corrections   round 12: a train's stop-time corrections
//   PUT    /rail/admin/trains/:number/stops/:seq    round 12: correct one stop's times
//   DELETE /rail/admin/trains/:number/stops/:seq    round 12: drop a correction
// /rail/status also says whether the caller is a Skrim Rail admin (round 12).
// round 14: a place in POST /rail/journeys/:id/points may be a phone tower's ids
// (kind "cell", cell {radio, mcc, mnc, lac, cid}); it's looked up in rail_cells.
// /rail/status also gives the base map settings (round 4) and the consent version (round 6).
// PRIVACY: places are never logged; audit entries carry counts only.
//
// Timetable data only: nothing here is about users, so reads aren't logged.
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { timeIssueSchema, timeIssueParamSchema, betweenQuerySchema, stationGuessSchema, addTripSchema, tripParamSchema, addReportSchema, correctionSchema, createShareSchema, deleteMineSchema, passingSchema, shareTokenParamSchema, stopParamSchema } from "./validators/railSchemas.js";
import { deleteMine, mySummary } from "./services/rail/privacyService.js";
import { isRailAdmin, listCorrections, railQuality, removeCorrection, setCorrection } from "./services/rail/adminService.js";
import { addReport, myReports, runReports } from "./services/rail/reportService.js";
import { resolveCellPoints } from "./services/rail/cellService.js";
import { addWatchSchema, boardQuerySchema, endJourneySchema, updateWatchSchema, watchParamSchema, journeyParamSchema, liveQuerySchema, pointsBodySchema, railSearchQuerySchema, startJourneySchema, stationParamSchema, trainParamSchema } from "./validators/railSchemas.js";
import { activeJourney, addPoints, endJourney, startJourney } from "./services/rail/journeyService.js";
import { pickRunDate } from "./data/rail/estimate.js";
import { logAudit, logError } from "./logger.js";
import { liveView, trainBundle } from "./services/rail/liveService.js";
import { liveMap, networkLines } from "./services/rail/liveMapService.js";
import { trainsPassing } from "./services/rail/passingService.js";
import { addTrip, deleteTrip, listTrips } from "./services/rail/tripService.js";
import { recordDelay, trainStats } from "./services/rail/statsService.js";
import { guessStation, todaysGame } from "./services/rail/stationGameService.js";
import { dropRider, processFixes } from "./services/rail/crowdService.js";
import { stationBoard } from "./services/rail/boardService.js";
import { addWatch, deleteWatch, listWatches, updateWatch } from "./services/rail/watchService.js";
import { createShare, listShares, openShare, revokeShare } from "./services/rail/shareService.js";
import { addDays, istDate, runsOn } from "./data/rail/time.js";
import { addTimeIssue, clearTimeIssue, listTimeIssues } from "./services/rail/timeIssueService.js";
import { trainsBetween } from "./services/rail/betweenService.js";
import { getRoute, getStation, getTrain, listSources, railCounts, railDemoInfo, searchRail } from "./services/rail/railService.js";

const readLimiter = new TokenBucketRateLimiter("http-rail-read");
const writeLimiter = new TokenBucketRateLimiter("http-rail-write");
const pointsLimiter = new TokenBucketRateLimiter("http-rail-points");
const reportsLimiter = new TokenBucketRateLimiter("http-rail-reports");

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
    const [sources, counts, demo] = await Promise.all([listSources(), railCounts(), railDemoInfo()]);
    res.set("Cache-Control", "private, max-age=300").json({
      success: true,
      enabled: true,
      sources,
      counts,
      // live-map round 1: the made-up demo network, when it is loaded (local testing only)
      demo,
      map: {
        pmtilesUrl: config.rail.mapPmtilesUrl,
        glyphsUrl: config.rail.mapGlyphsUrl,
        // 3D round R5: hills under the 3D map (null = none)
        terrain: config.rail.mapTerrainUrl
          ? { url: config.rail.mapTerrainUrl, encoding: config.rail.mapTerrainEncoding, exaggeration: config.rail.mapTerrainExaggeration, attribution: config.rail.mapTerrainAttribution }
          : null,
      },
      consentVersion: config.rail.consentVersion,
      pointRetentionHours: config.rail.pointRetentionHours,
      isAdmin: isRailAdmin(userId),
    });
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

railRouter.get("/rail/between", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = betweenQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.rail.readRateLimit))) return tooMany(res);
    const date = parsed.data.date ?? istDate(Date.now());
    const result = await trainsBetween(parsed.data.from, parsed.data.to, date);
    if (!result) {
      res.status(404).json({ success: false, error: "We don't have that station." });
      return;
    }
    res.set("Cache-Control", "private, max-age=300").json({ success: true, date, ...result });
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

railRouter.get("/rail/trains/:number/route", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = trainParamSchema.safeParse(req.params);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid train number");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.rail.readRateLimit))) return tooMany(res);
    const route = await getRoute(parsed.data.number);
    res.set("Cache-Control", "private, max-age=3600").json({ success: true, route });
  })().catch(next);
});

railRouter.get("/rail/trains/:number/live", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = trainParamSchema.safeParse(req.params);
  const q = liveQuerySchema.safeParse(req.query);
  if (!p.success || !q.success) {
    sendValidationError(res, (!p.success ? p.error.issues[0]?.message : !q.success ? q.error.issues[0]?.message : undefined) ?? "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.rail.readRateLimit))) return tooMany(res);
    const now = Date.now();
    const date = q.data.date;
    if (date) {
      const today = istDate(now);
      if (date < addDays(today, -4) || date > addDays(today, 1)) {
        sendValidationError(res, "Pick a run date from the last four days, today or tomorrow.");
        return;
      }
      const b = await trainBundle(p.data.number, now);
      if (b && !runsOn(b.train.runDays, date)) {
        sendValidationError(res, "This train doesn't run on that date.");
        return;
      }
    }
    const live = await liveView(p.data.number, now, date);
    if (live === null) {
      res.status(404).json({ success: false, error: "We don't have that train." });
      return;
    }
    if (live === "no_run") {
      res.json({ success: true, live: null });
      return;
    }
    res.set("Cache-Control", "private, max-age=20").json({ success: true, live });
  })().catch(next);
});

// ----------------------------------------------------------------- round 6

railRouter.post("/rail/journeys", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = startJourneySchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid journey");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.rail.writeRateLimit))) return tooMany(res);
    const b = parsed.data;
    if (b.consentVersion !== config.rail.consentVersion) {
      res.status(409).json({ success: false, error: "Please read and agree to the sharing terms again; they changed.", consentVersion: config.rail.consentVersion });
      return;
    }
    const now = Date.now();
    const bundle = await trainBundle(b.trainNumber, now);
    if (!bundle) {
      res.status(404).json({ success: false, error: "We don't have that train." });
      return;
    }
    const codes = bundle.stops.map((s) => s.code);
    const fromIdx = b.fromCode ? codes.indexOf(b.fromCode) : 0;
    const toIdx = b.toCode ? codes.lastIndexOf(b.toCode) : codes.length - 1;
    if (fromIdx < 0 || toIdx < 0 || toIdx <= fromIdx) {
      sendValidationError(res, "Pick stations on this train's route, with the destination after the boarding station.");
      return;
    }
    const runDate = b.runDate ?? pickRunDate(bundle.est, bundle.train.runDays, now);
    if (!runDate) {
      sendValidationError(res, "This train doesn't run around today.");
      return;
    }
    const today = istDate(now);
    if (runDate < addDays(today, -3) || runDate > addDays(today, 1) || !runsOn(bundle.train.runDays, runDate)) {
      sendValidationError(res, "This train doesn't run on that date.");
      return;
    }
    const journey = await startJourney(userId, { trainNumber: b.trainNumber, runDate, fromCode: b.fromCode ?? null, toCode: b.toCode ?? null, source: b.source, consentVersion: b.consentVersion });
    logAudit("rail_journey_started", { journeyId: journey.id, trainNumber: journey.trainNumber, runDate: journey.runDate, source: journey.source, consentVersion: b.consentVersion, actorUserId: userId }, true);
    res.status(201).json({ success: true, journey });
  })().catch(next);
});

railRouter.get("/rail/journeys/active", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.rail.readRateLimit))) return tooMany(res);
    res.set("Cache-Control", "no-store").json({ success: true, journey: await activeJourney(userId) });
  })().catch(next);
});

railRouter.post("/rail/journeys/:id/points", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = journeyParamSchema.safeParse(req.params);
  const b = pointsBodySchema.safeParse(req.body);
  if (!p.success || !b.success) {
    sendValidationError(res, (!p.success ? p.error.issues[0]?.message : !b.success ? b.error.issues[0]?.message : undefined) ?? "Invalid places");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await pointsLimiter.consume(userId, config.rail.pointsRateLimit))) return tooMany(res);
    if (b.data.points.length > config.rail.maxPointsPerUpload) {
      sendValidationError(res, `Send at most ${config.rail.maxPointsPerUpload} places at a time.`);
      return;
    }
    // round 14: phone towers become rough places; unknown towers are dropped
    const resolved = await resolveCellPoints(b.data.points);
    const r = await addPoints(userId, p.data.id, resolved.points);
    if (!r) {
      res.status(404).json({ success: false, error: "That journey isn't open." });
      return;
    }
    const bundle = await trainBundle(r.journey.trainNumber);
    const crowd = bundle ? await processFixes(bundle, r.stored) : { accepted: 0, rejected: r.stored.length, ignoredRider: false };
    // live-map round 7: note the delay when this puts the train at a station (a miss here must not lose the rider's upload)
    if (bundle && crowd.accepted > 0) await recordDelay(bundle, r.journey.runDate).catch((err: unknown) => logError("Skrim Rail delay note failed", { message: err instanceof Error ? err.message : String(err) }));
    logAudit("rail_points_received", { journeyId: r.journey.id, stored: r.stored.length, dropped: r.dropped + resolved.unknownCells, unknownCells: resolved.unknownCells, accepted: crowd.accepted, rejected: crowd.rejected, actorUserId: userId }, true);
    res.json({ success: true, stored: r.stored.length, dropped: r.dropped + resolved.unknownCells, accepted: crowd.accepted, rejected: crowd.rejected });
  })().catch(next);
});

railRouter.post("/rail/journeys/:id/end", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = journeyParamSchema.safeParse(req.params);
  const b = endJourneySchema.safeParse(req.body ?? {});
  if (!p.success || !b.success) {
    sendValidationError(res, "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.rail.writeRateLimit))) return tooMany(res);
    const j = await endJourney(userId, p.data.id, b.data.reason);
    if (!j) {
      res.status(404).json({ success: false, error: "That journey isn't open." });
      return;
    }
    await dropRider(j.trainNumber, j.runDate, j.id);
    logAudit("rail_journey_ended", { journeyId: j.id, reason: b.data.reason, actorUserId: userId }, true);
    res.json({ success: true, journey: j });
  })().catch(next);
});

// ----------------------------------------------------------------- round 8

railRouter.get("/rail/stations/:code/board", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = stationParamSchema.safeParse(req.params);
  const q = boardQuerySchema.safeParse(req.query);
  if (!p.success || !q.success) {
    sendValidationError(res, (!p.success ? p.error.issues[0]?.message : !q.success ? q.error.issues[0]?.message : undefined) ?? "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.rail.readRateLimit))) return tooMany(res);
    const board = await stationBoard(p.data.code, q.data.hours);
    if (!board) {
      res.status(404).json({ success: false, error: "We don't have that station." });
      return;
    }
    res.set("Cache-Control", "private, max-age=30").json({ success: true, ...board });
  })().catch(next);
});

// ----------------------------------------------------------------- round 9

railRouter.get("/rail/watches", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.rail.readRateLimit))) return tooMany(res);
    res.set("Cache-Control", "no-store").json({ success: true, watches: await listWatches(userId) });
  })().catch(next);
});

railRouter.post("/rail/watches", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = addWatchSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid follow");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.rail.writeRateLimit))) return tooMany(res);
    const b = parsed.data;
    const now = Date.now();
    const bundle = await trainBundle(b.trainNumber, now);
    if (!bundle) {
      res.status(404).json({ success: false, error: "We don't have that train." });
      return;
    }
    const codes = bundle.stops.map((s) => s.code);
    for (const c of [b.boardCode, b.destCode]) {
      if (c && !codes.includes(c)) {
        sendValidationError(res, "Pick stations on this train's route.");
        return;
      }
    }
    if (b.boardCode && b.destCode && codes.indexOf(b.destCode) <= codes.indexOf(b.boardCode)) {
      sendValidationError(res, "The destination should come after the boarding station.");
      return;
    }
    const runDate = b.runDate ?? pickRunDate(bundle.est, bundle.train.runDays, now);
    const today = istDate(now);
    if (!runDate || runDate < addDays(today, -3) || runDate > addDays(today, 7) || !runsOn(bundle.train.runDays, runDate)) {
      sendValidationError(res, "This train doesn't run on that date.");
      return;
    }
    const last = bundle.stops[bundle.stops.length - 1];
    const r = await addWatch(userId, { trainNumber: b.trainNumber, runDate, boardCode: b.boardCode ?? null, destCode: b.destCode ?? null, lateAlertMin: b.lateAlertMin, nearStops: b.nearStops, lastArrivalMin: last.arr ?? last.dep ?? 0 });
    if (r.ok === false) {
      res.status(409).json({ success: false, error: `You can follow up to ${config.rail.maxWatches} trains at once. Stop following one first.` });
      return;
    }
    logAudit("rail_watch_added", { watchId: r.watch.id, trainNumber: r.watch.trainNumber, runDate: r.watch.runDate, actorUserId: userId }, true);
    res.status(201).json({ success: true, watch: r.watch });
  })().catch(next);
});

railRouter.patch("/rail/watches/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = watchParamSchema.safeParse(req.params);
  const b = updateWatchSchema.safeParse(req.body);
  if (!p.success || !b.success) {
    sendValidationError(res, (!p.success ? p.error.issues[0]?.message : !b.success ? b.error.issues[0]?.message : undefined) ?? "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.rail.writeRateLimit))) return tooMany(res);
    const w = await updateWatch(userId, p.data.id, b.data);
    if (!w) {
      res.status(404).json({ success: false, error: "We couldn't find that." });
      return;
    }
    logAudit("rail_watch_updated", { watchId: w.id, actorUserId: userId }, true);
    res.json({ success: true, watch: w });
  })().catch(next);
});

railRouter.delete("/rail/watches/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = watchParamSchema.safeParse(req.params);
  if (!p.success) {
    sendValidationError(res, "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.rail.writeRateLimit))) return tooMany(res);
    if (!(await deleteWatch(userId, p.data.id))) {
      res.status(404).json({ success: false, error: "We couldn't find that." });
      return;
    }
    logAudit("rail_watch_removed", { watchId: p.data.id, actorUserId: userId }, true);
    res.json({ success: true });
  })().catch(next);
});

// ----------------------------------------------------------------- round 10

railRouter.post("/rail/shares", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = createShareSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid share");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.rail.writeRateLimit))) return tooMany(res);
    const b = parsed.data;
    const now = Date.now();
    const bundle = await trainBundle(b.trainNumber, now);
    if (!bundle) {
      res.status(404).json({ success: false, error: "We don't have that train." });
      return;
    }
    const codes = bundle.stops.map((s) => s.code);
    for (const c of [b.fromCode, b.toCode]) {
      if (c && !codes.includes(c)) {
        sendValidationError(res, "Pick stations on this train's route.");
        return;
      }
    }
    if (b.fromCode && b.toCode && codes.lastIndexOf(b.toCode) <= codes.indexOf(b.fromCode)) {
      sendValidationError(res, "The destination should come after the boarding station.");
      return;
    }
    const runDate = b.runDate ?? pickRunDate(bundle.est, bundle.train.runDays, now);
    const today = istDate(now);
    if (!runDate || runDate < addDays(today, -3) || runDate > addDays(today, 7) || !runsOn(bundle.train.runDays, runDate)) {
      sendValidationError(res, "This train doesn't run on that date.");
      return;
    }
    const last = bundle.stops[bundle.stops.length - 1];
    const r = await createShare(userId, { trainNumber: b.trainNumber, runDate, fromCode: b.fromCode ?? null, toCode: b.toCode ?? null, lastArrivalMin: last.arr ?? last.dep ?? 0 });
    if (r.ok === false) {
      res.status(409).json({ success: false, error: `You can have up to ${config.rail.maxShares} share links open. Turn one off first.` });
      return;
    }
    if (!r.reused) logAudit("rail_share_created", { trainNumber: r.share.trainNumber, runDate: r.share.runDate, actorUserId: userId }, true);
    res.status(r.reused ? 200 : 201).json({ success: true, share: r.share, path: `/rail/share/${r.share.token}` });
  })().catch(next);
});

railRouter.get("/rail/shares", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.rail.readRateLimit))) return tooMany(res);
    res.set("Cache-Control", "no-store").json({ success: true, shares: await listShares(userId) });
  })().catch(next);
});

railRouter.delete("/rail/shares/:token", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = shareTokenParamSchema.safeParse(req.params);
  if (!p.success) {
    sendValidationError(res, "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.rail.writeRateLimit))) return tooMany(res);
    if (!(await revokeShare(userId, p.data.token))) {
      res.status(404).json({ success: false, error: "We couldn't find that link." });
      return;
    }
    logAudit("rail_share_revoked", { actorUserId: userId }, true);
    res.json({ success: true });
  })().catch(next);
});

railRouter.get("/rail/share/:token", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = shareTokenParamSchema.safeParse(req.params);
  if (!p.success) {
    res.status(404).json({ success: false, error: "This link doesn't work any more." });
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.rail.readRateLimit))) return tooMany(res);
    const share = await openShare(p.data.token);
    if (!share) {
      res.status(404).json({ success: false, error: "This link doesn't work any more." });
      return;
    }
    const live = await liveView(share.trainNumber, Date.now(), share.runDate);
    res.set("Cache-Control", "private, max-age=20").json({ success: true, share, live: live && live !== "no_run" ? live : null });
  })().catch(next);
});

// ----------------------------------------------------------------- round 11

railRouter.post("/rail/reports", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = addReportSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid report");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await reportsLimiter.consume(userId, config.rail.reportsRateLimit))) return tooMany(res);
    const b = parsed.data;
    const now = Date.now();
    const bundle = await trainBundle(b.trainNumber, now);
    if (!bundle) {
      res.status(404).json({ success: false, error: "We don't have that train." });
      return;
    }
    const runDate = b.runDate ?? pickRunDate(bundle.est, bundle.train.runDays, now);
    const today = istDate(now);
    if (!runDate || runDate < addDays(today, -3) || runDate > today || !runsOn(bundle.train.runDays, runDate)) {
      sendValidationError(res, "This train doesn't run on that date.");
      return;
    }
    const r = await addReport(userId, bundle, { runDate, stationCode: b.stationCode, kind: b.kind, value: b.value }, now);
    if (r.ok === false) {
      const msg = r.reason === "bad_value"
        ? (b.kind === "platform" ? "Give the platform number, like 3 or 3A." : "Pick how crowded it is.")
        : r.reason === "not_on_route" ? "Pick a station on this train's route." : "The train isn't due at this station around now.";
      sendValidationError(res, msg);
      return;
    }
    logAudit("rail_report_added", { trainNumber: b.trainNumber, kind: b.kind, actorUserId: userId }, true);
    res.status(201).json({ success: true, runDate, reports: await runReports(b.trainNumber, runDate, now) });
  })().catch(next);
});

railRouter.get("/rail/trains/:number/reports", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = trainParamSchema.safeParse(req.params);
  const q = liveQuerySchema.safeParse(req.query);
  if (!p.success || !q.success) {
    sendValidationError(res, "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.rail.readRateLimit))) return tooMany(res);
    const now = Date.now();
    const bundle = await trainBundle(p.data.number, now);
    if (!bundle) {
      res.status(404).json({ success: false, error: "We don't have that train." });
      return;
    }
    const runDate = q.data.date ?? pickRunDate(bundle.est, bundle.train.runDays, now);
    if (!runDate) {
      res.json({ success: true, runDate: null, reports: [], mine: [] });
      return;
    }
    const [reports, mine] = await Promise.all([runReports(bundle.train.number, runDate, now), myReports(userId, bundle.train.number, runDate)]);
    res.set("Cache-Control", "private, max-age=30").json({ success: true, runDate, reports, mine });
  })().catch(next);
});

// ----------------------------------------------------------------- round 12

railRouter.get("/rail/me", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.rail.readRateLimit))) return tooMany(res);
    res.set("Cache-Control", "no-store").json({ success: true, data: await mySummary(userId) });
  })().catch(next);
});

railRouter.delete("/rail/me", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = deleteMineSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    sendValidationError(res, "Confirm with DELETE");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.rail.writeRateLimit))) return tooMany(res);
    const deleted = await deleteMine(userId);
    logAudit("rail_data_deleted", { ...deleted, actorUserId: userId }, true);
    res.json({ success: true, deleted });
  })().catch(next);
});

const adminOnly = (req: Request, res: Response): boolean => {
  if (isRailAdmin(req.authUser!.userId)) return true;
  res.status(403).json({ success: false, error: "Only Skrim Rail admins can do this." });
  return false;
};

railRouter.get("/rail/admin/quality", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  if (!adminOnly(req, res)) return;
  (async () => {
    res.set("Cache-Control", "no-store").json({ success: true, quality: await railQuality() });
  })().catch(next);
});

railRouter.get("/rail/admin/trains/:number/corrections", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  if (!adminOnly(req, res)) return;
  const p = trainParamSchema.safeParse(req.params);
  if (!p.success) {
    sendValidationError(res, "Invalid train number");
    return;
  }
  (async () => {
    res.set("Cache-Control", "no-store").json({ success: true, corrections: await listCorrections(p.data.number) });
  })().catch(next);
});

railRouter.put("/rail/admin/trains/:number/stops/:seq", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  if (!adminOnly(req, res)) return;
  const p = stopParamSchema.safeParse(req.params);
  const b = correctionSchema.safeParse(req.body);
  if (!p.success || !b.success) {
    sendValidationError(res, (!p.success ? p.error.issues[0]?.message : !b.success ? b.error.issues[0]?.message : undefined) ?? "Invalid correction");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.rail.writeRateLimit))) return tooMany(res);
    const r = await setCorrection(userId, p.data.number, p.data.seq, b.data);
    if (r.ok === false) {
      if (r.reason === "no_stop") res.status(404).json({ success: false, error: "That train has no such stop." });
      else sendValidationError(res, "Times must run in order with the stops before and after.");
      return;
    }
    logAudit("rail_stop_corrected", { trainNumber: p.data.number, seq: p.data.seq, arr: b.data.arr, dep: b.data.dep, actorUserId: userId }, true);
    res.json({ success: true, corrections: await listCorrections(p.data.number) });
  })().catch(next);
});

railRouter.delete("/rail/admin/trains/:number/stops/:seq", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  if (!adminOnly(req, res)) return;
  const p = stopParamSchema.safeParse(req.params);
  if (!p.success) {
    sendValidationError(res, "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.rail.writeRateLimit))) return tooMany(res);
    if (!(await removeCorrection(p.data.number, p.data.seq))) {
      res.status(404).json({ success: false, error: "There's no correction there." });
      return;
    }
    logAudit("rail_stop_correction_removed", { trainNumber: p.data.number, seq: p.data.seq, actorUserId: userId }, true);
    res.json({ success: true, corrections: await listCorrections(p.data.number) });
  })().catch(next);
});

// ------------------------------------------------------ "This time is wrong"

railRouter.post("/rail/time-issues", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = timeIssueSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid note");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await reportsLimiter.consume(userId, config.rail.reportsRateLimit))) return tooMany(res);
    const b = parsed.data;
    if ((await addTimeIssue(userId, b.trainNumber, b.stationCode, b.note || null)) === "no_stop") {
      res.status(404).json({ success: false, error: "That train has no such stop." });
      return;
    }
    logAudit("rail_time_issue_added", { trainNumber: b.trainNumber, stationCode: b.stationCode, actorUserId: userId }, true);
    res.status(201).json({ success: true });
  })().catch(next);
});

railRouter.get("/rail/admin/time-issues", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  if (!adminOnly(req, res)) return;
  (async () => {
    res.set("Cache-Control", "no-store").json({ success: true, issues: await listTimeIssues() });
  })().catch(next);
});

railRouter.delete("/rail/admin/time-issues/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  if (!adminOnly(req, res)) return;
  const p = timeIssueParamSchema.safeParse(req.params);
  if (!p.success) {
    sendValidationError(res, "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.rail.writeRateLimit))) return tooMany(res);
    if (!(await clearTimeIssue(p.data.id))) {
      res.status(404).json({ success: false, error: "That note is already gone." });
      return;
    }
    logAudit("rail_time_issue_cleared", { issueId: p.data.id, actorUserId: userId }, true);
    res.json({ success: true, issues: await listTimeIssues() });
  })().catch(next);
});

// ------------------------------------------------------- live-map round 2

railRouter.get("/rail/live-map", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.rail.readRateLimit))) return tooMany(res);
    const map = await liveMap();
    res.set("Cache-Control", "private, max-age=10").json({ success: true, ...map });
  })().catch(next);
});

railRouter.get("/rail/network", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.rail.readRateLimit))) return tooMany(res);
    const net = await networkLines();
    res.set("Cache-Control", "private, max-age=600").json({ success: true, ...net });
  })().catch(next);
});

// ------------------------------------------------------- live-map round 5

railRouter.post("/rail/passing", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = passingSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, "Pick a place in India.");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.rail.readRateLimit))) return tooMany(res);
    const { lat, lon, radiusKm } = parsed.data;
    const r = await trainsPassing(lat, lon, radiusKm);
    res.set("Cache-Control", "no-store").json({ success: true, ...r });
  })().catch(next);
});

// ------------------------------------------------------- live-map round 6

/** The oldest day a trip can be logged for. */
const FIRST_TRIP_DAY = "1950-01-01";

railRouter.get("/rail/trips", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.rail.readRateLimit))) return tooMany(res);
    res.set("Cache-Control", "no-store").json({ success: true, trips: await listTrips(userId) });
  })().catch(next);
});

railRouter.post("/rail/trips", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = addTripSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid trip");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.rail.writeRateLimit))) return tooMany(res);
    const b = parsed.data;
    if (b.boardedOn > istDate(Date.now()) || b.boardedOn < FIRST_TRIP_DAY) {
      sendValidationError(res, "Pick the day you boarded: today or earlier.");
      return;
    }
    const bundle = await trainBundle(b.trainNumber);
    if (!bundle) {
      res.status(404).json({ success: false, error: "We don't have that train." });
      return;
    }
    const r = await addTrip(userId, bundle, b);
    if (r.ok === false) {
      if (r.reason === "too_many") res.status(409).json({ success: false, error: `Your travel log is full (${config.rail.maxTrips} trips).` });
      else sendValidationError(res, "Pick stations on this train's route, with the destination after the boarding station.");
      return;
    }
    if (!r.already) logAudit("rail_trip_added", { tripId: r.trip.id, actorUserId: userId }, true);
    res.status(r.already ? 200 : 201).json({ success: true, trip: r.trip, already: r.already });
  })().catch(next);
});

railRouter.delete("/rail/trips/:id", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = tripParamSchema.safeParse(req.params);
  if (!p.success) {
    sendValidationError(res, "Invalid request");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.rail.writeRateLimit))) return tooMany(res);
    if (!(await deleteTrip(userId, p.data.id))) {
      res.status(404).json({ success: false, error: "We couldn't find that trip." });
      return;
    }
    logAudit("rail_trip_removed", { tripId: p.data.id, actorUserId: userId }, true);
    res.json({ success: true });
  })().catch(next);
});

// ------------------------------------------------------- live-map round 7

railRouter.get("/rail/trains/:number/stats", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const p = trainParamSchema.safeParse(req.params);
  if (!p.success) {
    sendValidationError(res, p.error.issues[0]?.message ?? "Invalid train number");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.rail.readRateLimit))) return tooMany(res);
    const bundle = await trainBundle(p.data.number);
    if (!bundle) {
      res.status(404).json({ success: false, error: "We don't have that train." });
      return;
    }
    res.set("Cache-Control", "private, max-age=300").json({ success: true, stats: await trainStats(bundle) });
  })().catch(next);
});

// ------------------------------------------------------- live-map round 8

const GUESS_SAYS = {
  no_game: [404, "There's no station puzzle today."],
  new_day: [409, "A new day has started. Open today's puzzle."],
  unknown_station: [400, "Pick a station from the list."],
  over: [409, "Today's game is over."],
  again: [409, "You already tried that station."],
} as const;

railRouter.get("/rail/station-game", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await readLimiter.consume(userId, config.rail.readRateLimit))) return tooMany(res);
    res.set("Cache-Control", "no-store").json({ success: true, game: await todaysGame(userId) });
  })().catch(next);
});

railRouter.post("/rail/station-game/guess", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = stationGuessSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, "Pick a station from the list.");
    return;
  }
  const userId = req.authUser!.userId;
  (async () => {
    if (!(await writeLimiter.consume(userId, config.rail.writeRateLimit))) return tooMany(res);
    const r = await guessStation(userId, parsed.data.day, parsed.data.code);
    if (r.ok === false) {
      const [status, error] = GUESS_SAYS[r.reason];
      res.status(status).json({ success: false, error, reason: r.reason });
      return;
    }
    logAudit("rail_station_guess", { day: parsed.data.day, guesses: r.game.guesses.length, over: r.game.over, actorUserId: userId }, true);
    res.json({ success: true, game: r.game });
  })().catch(next);
});
