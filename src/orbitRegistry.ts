// -----------------------------------------------------------------------------
// src/orbitRegistry.ts
//
// Orbit v1, Phase 1 (scoped build order) — the safety-critical backend:
// fuzzed presence/matching, server-enforced safety-mode filtering, and
// real report/block wired to the matching query. Per the completed
// scoping report, these ship together in one pass — none is safely
// shippable alone (see migration 1732900000000_orbit-safety-backend.cjs's
// doc comment).
//
// CONFIRMED CURRENT STATE before this task: nothing existed server-side.
// Every Orbit call in main-app (src/hooks/useOrbit.ts,
// src/lib/mock/mockOrbit.ts) goes through apiClient to routes including
// `/presence/orbit/users` and `/presence/orbit/update`, both of which
// failed and silently fell back to a 15-profile hardcoded mock. This
// router builds those two routes for real (repurposing the exact route
// names main-app already calls, for continuity — GET
// /presence/orbit/users now IS the real matching endpoint main-app's
// `getOrbitUsersAsync` fetches, and POST /presence/orbit/update now IS
// the real presence-update endpoint `updatePresenceAsync` calls, extended
// to also accept the lat/lon main-app's current call doesn't send yet —
// see updatePresenceSchema's doc comment). The remaining routes below are
// new (profile management, safety-mode, block, report) — main-app has no
// existing call for any of them (`femaleSafetyMode` today is 100%
// localStorage; there is no report call anywhere in main-app's Orbit code
// at all) — not yet consumed by main-app, same "signaling-side only, real
// backend built ahead of the client wiring" posture as every other
// feature in this repo's history.
//
// Explicitly NOT built in Phase 1, per the scoping report's own
// recommendation and that task's explicit instruction: free-text
// anonymous chat, Orbit rooms (`/presence/orbit/rooms`), Orbit events
// (`/presence/orbit/events`), reputation scoring, crossed-paths history,
// and `nobody_first` safety-mode enforcement (deferred to Phase 2's
// icebreaker records — see orbitService.ts's findNearby doc comment).
//
// Orbit v1, Phase 2 (this pass) — real per-pair icebreaker request
// records (src/services/orbitService.ts's createRequest/listRequests/
// respondToRequest), replacing main-app's useOrbit.ts `sendRequest()`
// mock (localStorage + setTimeout + Math.random() coin flip, no sender
// identity, no transport, no second device could ever see it) with real,
// server-persisted state. Also closes Phase 1's deferred `nobody_first`
// enforcement gap now that real request records exist to check against
// (see createRequest's doc comment for the exact rule, confirmed against
// main-app's real OrbitSettingsSheet.tsx copy). Still explicitly NOT
// built, same as Phase 1's exclusions above, PLUS this phase's own
// explicit scope boundary: free-text messaging, the reveal->handoff
// mechanism, Orbit rooms, and reputation scoring — an icebreaker request
// carries only a preset `type`, never free text.
//
// Routes (all requireJwtAuth — accessToken-only, same single checkpoint
// every other authenticated route in this repo uses; this is
// anonymous-stranger-contact + location data, so every route here is
// gated, none are public):
//   POST /presence/orbit/profile        — create/update own profile.
//     Response includes the caller's OWN publicId (safe — a user always
//     already knows their own real identity).
//   GET  /presence/orbit/profile        — read own profile.
//   POST /presence/orbit/update         — presence update: {lat, lon,
//     mood, duration, radiusKm?, ageMin?, ageMax?}. THE only place raw
//     coordinates ever enter this service — see orbitService.ts's
//     updatePresence doc comment for the full data-flow guarantee.
//     SAFETY-CRITICAL: rejects (403, code UNDERAGE) if the caller has a
//     real users.date_of_birth on file indicating under 18 — see that
//     function's isCallerUnderage doc comment.
//   GET  /presence/orbit/preferences    — Feature: real Discovery Radius +
//     Age Filter: read the caller's own {radiusKm, ageMin, ageMax}.
//   POST /presence/orbit/preferences    — same fields, update-only
//     (independent of a fresh location fix) — see
//     orbitService.ts's updatePreferencesOnly doc comment.
//   GET  /presence/orbit/users          — nearby matching. Server-side
//     proximity (geohash-cell adjacency), safety-mode filtering, and
//     block exclusion are ALL enforced inside the SQL query itself (see
//     orbitService.ts's findNearby) — never a post-fetch app-side filter.
//     Candidates are keyed by publicId, never a real user_id — see the
//     "Identifier boundary" note below.
//   GET  /presence/orbit/safety-mode    — read own safety_mode.
//   POST /presence/orbit/safety-mode    — {safetyMode}. Set own
//     safety_mode.
//   POST /presence/orbit/block          — {blockedPublicId}.
//   DELETE /presence/orbit/block/:publicId — unblock.
//   POST /presence/orbit/report         — {reportedPublicId, reason,
//     details?}. Real, server-persisted (orbit_reports), not a
//     localStorage mock.
//   POST /orbit/requests                — {toPublicId, type}. Phase 2: send
//     a real icebreaker request — see createRequest's doc comment for the
//     block-list and nobody_first exclusions.
//   GET  /orbit/requests                — Phase 2: {incoming, outgoing}
//     for the caller, each entry naming its counterpart by
//     counterpartPublicId.
//   POST /orbit/requests/:id/accept     — Phase 2: recipient-only.
//   POST /orbit/requests/:id/decline    — Phase 2: recipient-only.
//   POST /orbit/requests/:id/reveal     — the identity-exposure gap fix's
//     new addition: the ONLY endpoint on this whole router that ever
//     resolves and returns a real user_id belonging to someone other than
//     the caller. Gated on accepted status + caller being one of the two
//     real parties — see revealRequest's doc comment.
//
// IDENTIFIER BOUNDARY (fix, this pass): GET /presence/orbit/users,
// GET /orbit/requests, and POST /orbit/requests used to expose/require the
// real Cognito user_id directly, with no pseudonym layer — disclosing
// every candidate's real account identity at MATCH time, before any
// icebreaker was even sent, let alone accepted. Every route above now
// speaks orbit_profiles.public_id (migration
// 1733100000000_orbit-public-id.cjs) to any client instead — see
// orbitService.ts's "Identifier boundary" section (resolvePublicId,
// mapUserIdsToPublicIds, PublicOrbitRequestView) for the resolution
// machinery, and the block/report routes below for why those two also
// moved onto this same boundary even though the original report only
// named the three request/matching routes.
// -----------------------------------------------------------------------------

import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo, logWarn, logAudit } from "./logger.js";
import { sendValidationError } from "./utils/httpResponse.js";
import {
  upsertProfileSchema,
  updatePresenceSchema,
  updatePreferencesSchema,
  setSafetyModeSchema,
  blockUserSchema,
  createReportSchema,
  publicIdParamSchema,
  createRequestSchema,
  requestIdParamSchema,
} from "./validators/orbitSchemas.js";
import {
  upsertProfile,
  getProfile,
  updatePresence,
  findNearby,
  getSafetyMode,
  setSafetyMode,
  createBlock,
  removeBlock,
  listOrbitBlocks,
  createReport,
  createRequest,
  listRequestsForClient,
  countRequestsSentToday,
  ORBIT_DAILY_REQUEST_LIMIT,
  respondToRequest,
  revealRequest,
  resolvePublicId,
  getPreferences,
  updatePreferencesOnly,
  stopPresence,
} from "./services/orbitService.js";
import { orbitRequestsTotal } from "./metrics/definitions.js";

const profileLimiter = new TokenBucketRateLimiter("http-orbit-profile");
const presenceLimiter = new TokenBucketRateLimiter("http-orbit-presence-update");
const nearbyLimiter = new TokenBucketRateLimiter("http-orbit-nearby");
const safetyModeLimiter = new TokenBucketRateLimiter("http-orbit-safety-mode");
const blockLimiter = new TokenBucketRateLimiter("http-orbit-block");
const reportLimiter = new TokenBucketRateLimiter("http-orbit-report");
const requestCreateLimiter = new TokenBucketRateLimiter("http-orbit-request-create");
const requestManageLimiter = new TokenBucketRateLimiter("http-orbit-request-manage");
const preferencesLimiter = new TokenBucketRateLimiter("http-orbit-preferences");

const RL = config.orbitRateLimits;

const orbitRouter = Router();

function rateLimited(res: Response, action: string): void {
  orbitRequestsTotal.inc({ action, outcome: "rate_limited" });
  res.status(429).json({ success: false, error: "Too many requests. Try again later." });
}

// -----------------------------------------------------------------------------
// Profile
// -----------------------------------------------------------------------------

orbitRouter.post("/presence/orbit/profile", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = upsertProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await profileLimiter.consume(userId, RL.profile);
    if (!allowed) {
      logWarn("Orbit profile update rate limited", { userId });
      rateLimited(res, "profile_update");
      return;
    }

    const profile = await upsertProfile(userId, parsed.data);
    logInfo("Orbit profile updated", { userId });
    logAudit("orbit_profile_updated", { actorUserId: userId }, true);
    orbitRequestsTotal.inc({ action: "profile_update", outcome: "success" });
    res.status(200).json({ success: true, profile });
  })().catch(next);
});

orbitRouter.get("/presence/orbit/profile", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await profileLimiter.consume(userId, RL.profile);
    if (!allowed) {
      logWarn("Orbit profile read rate limited", { userId });
      rateLimited(res, "profile_get");
      return;
    }

    const profile = await getProfile(userId);
    if (!profile) {
      orbitRequestsTotal.inc({ action: "profile_get", outcome: "not_found" });
      res.status(404).json({ success: false, error: "No Orbit profile yet. Create one via POST /presence/orbit/profile." });
      return;
    }
    orbitRequestsTotal.inc({ action: "profile_get", outcome: "success" });
    res.status(200).json({ success: true, profile });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// Presence update — the only route that ever receives raw coordinates.
// -----------------------------------------------------------------------------

orbitRouter.post("/presence/orbit/update", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = updatePresenceSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await presenceLimiter.consume(userId, RL.presenceUpdate);
    if (!allowed) {
      logWarn("Orbit presence update rate limited", { userId });
      rateLimited(res, "presence_update");
      return;
    }

    const result = await updatePresence(userId, parsed.data);
    if (result.outcome === "no_profile") {
      orbitRequestsTotal.inc({ action: "presence_update", outcome: "not_found" });
      res.status(404).json({ success: false, error: "No Orbit profile yet. Create one via POST /presence/orbit/profile before updating presence." });
      return;
    }
    if (result.outcome === "underage") {
      // SAFETY-CRITICAL rejection — see orbitService.ts's isCallerUnderage
      // doc comment. Logged via logAudit (not just logInfo) since this is a
      // real safety-policy enforcement action, worth a durable audit trail.
      logAudit("orbit_presence_blocked_underage", { actorUserId: userId }, false);
      orbitRequestsTotal.inc({ action: "presence_update", outcome: "forbidden" });
      res.status(403).json({ success: false, error: "Orbit requires users to be 18 or older.", code: "UNDERAGE" });
      return;
    }
    if (result.outcome === "needs_dob") {
      // Medium round 6 (ORB-B23): Orbit needs a real date of birth on file.
      orbitRequestsTotal.inc({ action: "presence_update", outcome: "forbidden" });
      res.status(403).json({ success: false, error: "Add your date of birth to use Orbit.", code: "DOB_REQUIRED" });
      return;
    }

    // Deliberately not logging req.body/parsed.data here — see
    // orbitService.ts's updatePresence doc comment: raw lat/lon must
    // never reach a log line. Only the non-location fields are logged.
    logInfo("Orbit presence updated", { userId, mood: parsed.data.mood, duration: parsed.data.duration });
    logAudit("orbit_presence_updated", { actorUserId: userId, mood: parsed.data.mood, duration: parsed.data.duration }, true);
    orbitRequestsTotal.inc({ action: "presence_update", outcome: "success" });
    res.status(200).json({ success: true, presence: result.presence });
  })().catch(next);
});

// Improvements round 8 (SET-I08): "Stop sharing location" ends your Orbit
// presence now. Safe to call when nothing is live.
orbitRouter.post("/presence/orbit/stop", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    const stopped = await stopPresence(userId);
    logAudit("orbit_presence_stopped", { actorUserId: userId, stopped }, true);
    res.status(200).json({ success: true, stopped });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// Feature: real Discovery Radius + Age Filter — a dedicated, lightweight
// preferences update/read, independent of a fresh location fix. See
// orbitService.ts's getPreferences/updatePreferencesOnly doc comments for
// why this is separate from POST /presence/orbit/update above.
// -----------------------------------------------------------------------------

orbitRouter.get("/presence/orbit/preferences", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await preferencesLimiter.consume(userId, RL.preferences);
    if (!allowed) {
      logWarn("Orbit preferences read rate limited", { userId });
      rateLimited(res, "preferences_get");
      return;
    }

    const preferences = await getPreferences(userId);
    orbitRequestsTotal.inc({ action: "preferences_get", outcome: "success" });
    res.status(200).json({ success: true, preferences });
  })().catch(next);
});

orbitRouter.post("/presence/orbit/preferences", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = updatePreferencesSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await preferencesLimiter.consume(userId, RL.preferences);
    if (!allowed) {
      logWarn("Orbit preferences update rate limited", { userId });
      rateLimited(res, "preferences_set");
      return;
    }

    const result = await updatePreferencesOnly(userId, parsed.data);
    if (result.outcome === "no_presence") {
      orbitRequestsTotal.inc({ action: "preferences_set", outcome: "not_found" });
      res.status(404).json({
        success: false,
        error: "No active Orbit presence yet. Call POST /presence/orbit/update first.",
      });
      return;
    }

    logInfo("Orbit preferences updated", { userId, preferences: result.preferences });
    logAudit("orbit_preferences_updated", { actorUserId: userId, preferences: result.preferences }, true);
    orbitRequestsTotal.inc({ action: "preferences_set", outcome: "success" });
    res.status(200).json({ success: true, preferences: result.preferences });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// Nearby matching
// -----------------------------------------------------------------------------

orbitRouter.get("/presence/orbit/users", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await nearbyLimiter.consume(userId, RL.nearby);
    if (!allowed) {
      logWarn("Orbit nearby-matching rate limited", { userId });
      rateLimited(res, "nearby");
      return;
    }

    const result = await findNearby(userId);
    if (result.outcome === "no_presence") {
      orbitRequestsTotal.inc({ action: "nearby", outcome: "not_found" });
      res.status(404).json({
        success: false,
        error: "No active Orbit presence. Call POST /presence/orbit/update first.",
      });
      return;
    }

    orbitRequestsTotal.inc({ action: "nearby", outcome: "success" });
    res.status(200).json(result.candidates);
  })().catch(next);
});

// -----------------------------------------------------------------------------
// Safety mode
// -----------------------------------------------------------------------------

orbitRouter.get("/presence/orbit/safety-mode", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await safetyModeLimiter.consume(userId, RL.safetyMode);
    if (!allowed) {
      logWarn("Orbit safety-mode read rate limited", { userId });
      rateLimited(res, "safety_mode_get");
      return;
    }

    const safetyMode = await getSafetyMode(userId);
    orbitRequestsTotal.inc({ action: "safety_mode_get", outcome: "success" });
    res.status(200).json({ success: true, safetyMode });
  })().catch(next);
});

orbitRouter.post("/presence/orbit/safety-mode", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = setSafetyModeSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await safetyModeLimiter.consume(userId, RL.safetyMode);
    if (!allowed) {
      logWarn("Orbit safety-mode update rate limited", { userId });
      rateLimited(res, "safety_mode_set");
      return;
    }

    const safetyMode = await setSafetyMode(userId, parsed.data.safetyMode);
    logInfo("Orbit safety mode updated", { userId, safetyMode });
    logAudit("orbit_safety_mode_updated", { actorUserId: userId, safetyMode }, true);
    orbitRequestsTotal.inc({ action: "safety_mode_set", outcome: "success" });
    res.status(200).json({ success: true, safetyMode });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// Block
// -----------------------------------------------------------------------------

orbitRouter.post("/presence/orbit/block", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = blockUserSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const userId = req.authUser!.userId;
  const { blockedPublicId } = parsed.data;

  (async () => {
    const allowed = await blockLimiter.consume(userId, RL.block);
    if (!allowed) {
      logWarn("Orbit block rate limited", { userId });
      rateLimited(res, "block");
      return;
    }

    // Identifier boundary: resolve the client-supplied public_id to a
    // real user_id server-side — see resolvePublicId's doc comment. A
    // public_id that doesn't resolve is rejected outright, never silently
    // treated as if it were already a real user_id.
    const blockedUserId = await resolvePublicId(blockedPublicId);
    if (!blockedUserId) {
      orbitRequestsTotal.inc({ action: "block", outcome: "invalid" });
      res.status(400).json({ success: false, error: "Unable to resolve this target. It may no longer exist." });
      return;
    }
    if (blockedUserId === userId) {
      orbitRequestsTotal.inc({ action: "block", outcome: "invalid" });
      res.status(400).json({ success: false, error: "Cannot block yourself." });
      return;
    }

    // Underlying enforcement (orbit_blocks, keyed by real user_id, both
    // directions checked in findNearby/createRequest) is UNCHANGED — only
    // the client-facing identifier changed.
    await createBlock(userId, blockedUserId);
    logInfo("Orbit block created", { userId, blockedUserId });
    logAudit("orbit_block_created", { actorUserId: userId, blockedUserId }, true);
    orbitRequestsTotal.inc({ action: "block", outcome: "success" });
    res.status(200).json({ success: true });
  })().catch(next);
});

// Medium round 6 (ORB-B06): the blocked list lives on the server, so a new
// device (or another account on the same phone) shows the right list.
orbitRouter.get("/presence/orbit/blocks", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;
  (async () => {
    const allowed = await blockLimiter.consume(userId, RL.block);
    if (!allowed) {
      rateLimited(res, "block_list");
      return;
    }
    const blocks = await listOrbitBlocks(userId);
    orbitRequestsTotal.inc({ action: "block_list", outcome: "success" });
    res.status(200).json({ success: true, blocks });
  })().catch(next);
});

orbitRouter.delete("/presence/orbit/block/:publicId", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = publicIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid publicId");
    return;
  }
  const userId = req.authUser!.userId;
  const { publicId: blockedPublicId } = paramsParsed.data;

  (async () => {
    const allowed = await blockLimiter.consume(userId, RL.block);
    if (!allowed) {
      logWarn("Orbit unblock rate limited", { userId });
      rateLimited(res, "unblock");
      return;
    }

    const blockedUserId = await resolvePublicId(blockedPublicId);
    if (!blockedUserId) {
      // Unresolvable public_id and "no block against this (real) target"
      // are deliberately reported identically — both are "there is
      // nothing here to remove," and neither should let a client probe
      // which public_ids resolve to a real profile via this route.
      orbitRequestsTotal.inc({ action: "unblock", outcome: "not_found" });
      res.status(404).json({ success: false, error: "No such block." });
      return;
    }

    const removed = await removeBlock(userId, blockedUserId);
    if (!removed) {
      orbitRequestsTotal.inc({ action: "unblock", outcome: "not_found" });
      res.status(404).json({ success: false, error: "No such block." });
      return;
    }
    logInfo("Orbit block removed", { userId, blockedUserId });
    logAudit("orbit_block_removed", { actorUserId: userId, blockedUserId }, true);
    orbitRequestsTotal.inc({ action: "unblock", outcome: "success" });
    res.status(200).json({ success: true });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// Report — real, server-persisted.
// -----------------------------------------------------------------------------

const KNOWN_REPORT_REASONS = new Set(["harassment", "fake_profile", "spam", "underage", "inappropriate_content", "other"]);

/** Bounded label for the Prometheus `reason` cardinality the same way paymentsRegistry.ts bounds `purchaseType` — the DB column itself stays open (see createReportSchema's doc comment), only the metric label is capped. */
function boundedReportReason(reason: string): string {
  return KNOWN_REPORT_REASONS.has(reason) ? reason : "other";
}

orbitRouter.post("/presence/orbit/report", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = createReportSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const userId = req.authUser!.userId;
  const { reportedPublicId, reason, details } = parsed.data;

  (async () => {
    const allowed = await reportLimiter.consume(userId, RL.report);
    if (!allowed) {
      logWarn("Orbit report rate limited", { userId });
      rateLimited(res, "report");
      return;
    }

    const reportedUserId = await resolvePublicId(reportedPublicId);
    if (!reportedUserId) {
      orbitRequestsTotal.inc({ action: "report", outcome: "invalid" });
      res.status(400).json({ success: false, error: "Unable to resolve this target. It may no longer exist." });
      return;
    }
    if (reportedUserId === userId) {
      orbitRequestsTotal.inc({ action: "report", outcome: "invalid" });
      res.status(400).json({ success: false, error: "Cannot report yourself." });
      return;
    }

    // orbit_reports is still stored keyed by real user_id internally
    // (operator/moderation tooling needs the real identity to act on a
    // report) — only the CLIENT-FACING response is translated below.
    const report = await createReport(userId, reportedUserId, reason, details);
    logInfo("Orbit report created", { userId, reportedUserId, reason: boundedReportReason(reason) });
    logAudit("orbit_report_created", { actorUserId: userId, reportedUserId, reason: boundedReportReason(reason) }, true);
    orbitRequestsTotal.inc({ action: "report", outcome: "success" });
    // Deliberately NOT echoing back `report.reportedUserId` (the real,
    // resolved id) — that would leak the exact public_id->user_id mapping
    // this whole boundary exists to prevent. `reportedPublicId` here is
    // simply the value the client already sent, not re-derived from the
    // resolved real id.
    res.status(201).json({
      success: true,
      report: {
        id: report.id,
        reporterUserId: report.reporterUserId,
        reportedPublicId,
        reason: report.reason,
        details: report.details,
        status: report.status,
        createdAt: report.createdAt,
      },
    });
  })().catch(next);
});

// -----------------------------------------------------------------------------
// Icebreaker requests — Orbit v1, Phase 2. Real per-pair request records,
// replacing main-app's useOrbit.ts sendRequest() mock. See
// orbitService.ts's createRequest/listRequestsForClient/respondToRequest
// doc comments for the block-list, nobody_first, and recipient-only-
// response enforcement this router delegates to.
//
// IDENTIFIER BOUNDARY (fixed as part of the Orbit identity-exposure gap
// correction): every route below speaks public_id, never a real user_id,
// to any client — see orbitService.ts's "Identifier boundary" section and
// PublicOrbitRequestView. The one deliberate exception is
// POST /orbit/requests/:id/reveal, further below — the sole,
// mutual-consent-gated place a real user_id is ever disclosed.
//
// POST /orbit/requests                    — {toPublicId, type}. Create.
// GET  /orbit/requests                    — {incoming, outgoing} for the
//   caller, split by direction (mirrors useOrbit.ts's local
//   direction: 'sent' | 'received' shape), each entry naming its
//   counterpart by counterpartPublicId, never a real user_id.
// POST /orbit/requests/:id/accept         — recipient-only.
// POST /orbit/requests/:id/decline        — recipient-only.
// POST /orbit/requests/:id/reveal         — accepted + caller must be one
//   of the two real parties. Returns revealedUserId — the real identity
//   disclosure this whole boundary exists to gate.
// -----------------------------------------------------------------------------

orbitRouter.post("/orbit/requests", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const parsed = createRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    sendValidationError(res, parsed.error.issues[0]?.message ?? "Invalid request body");
    return;
  }
  const userId = req.authUser!.userId;
  const { toPublicId, type } = parsed.data;

  (async () => {
    const pairKey = `${userId}:${toPublicId}`;
    const allowed = await requestCreateLimiter.consume(pairKey, RL.requestCreate);
    if (!allowed) {
      logWarn("Orbit request-create rate limited", { userId, toPublicId });
      rateLimited(res, "request_create");
      return;
    }

    const result = await createRequest(userId, toPublicId, type);
    if (result.outcome === "sender_no_profile") {
      orbitRequestsTotal.inc({ action: "request_create", outcome: "not_found" });
      res.status(404).json({ success: false, error: "No Orbit profile yet. Create one via POST /presence/orbit/profile before sending icebreakers." });
      return;
    }
    if (result.outcome === "invalid_target") {
      orbitRequestsTotal.inc({ action: "request_create", outcome: "invalid" });
      res.status(400).json({ success: false, error: "Unable to resolve this target. It may no longer exist." });
      return;
    }
    if (result.outcome === "self") {
      orbitRequestsTotal.inc({ action: "request_create", outcome: "invalid" });
      res.status(400).json({ success: false, error: "Cannot send an icebreaker to yourself." });
      return;
    }
    if (result.outcome === "blocked") {
      orbitRequestsTotal.inc({ action: "request_create", outcome: "forbidden" });
      res.status(403).json({ success: false, error: "Unable to send an icebreaker to this user." });
      return;
    }
    if (result.outcome === "nobody_first_blocked") {
      orbitRequestsTotal.inc({ action: "request_create", outcome: "forbidden" });
      res.status(403).json({
        success: false,
        error: "This user only accepts icebreakers from people they've messaged first.",
        code: "NOBODY_FIRST",
      });
      return;
    }

    if (result.outcome === "underage" || result.outcome === "needs_dob") {
      // Medium round 6 (ORB-B07/B23): the 18+ check covers icebreakers too.
      orbitRequestsTotal.inc({ action: "request_create", outcome: "forbidden" });
      if (result.outcome === "underage") {
        logAudit("orbit_request_blocked_underage", { actorUserId: userId }, false);
        res.status(403).json({ success: false, error: "Orbit requires users to be 18 or older.", code: "UNDERAGE" });
      } else {
        res.status(403).json({ success: false, error: "Add your date of birth to use Orbit.", code: "DOB_REQUIRED" });
      }
      return;
    }

    if (result.outcome === "daily_limit") {
      orbitRequestsTotal.inc({ action: "request_create", outcome: "rate_limited" });
      res.status(429).json({
        success: false,
        error: `You've sent ${ORBIT_DAILY_REQUEST_LIMIT} icebreakers in the last 24 hours. Verify your account for more, or try again later.`,
        code: "DAILY_LIMIT",
      });
      return;
    }

    logInfo("Orbit request created", { userId, toPublicId, type });
    logAudit("orbit_request_created", { actorUserId: userId, toPublicId, type }, true);
    orbitRequestsTotal.inc({ action: "request_create", outcome: "success" });
    res.status(201).json({ success: true, request: result.request });
  })().catch(next);
});

orbitRouter.get("/orbit/requests", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const userId = req.authUser!.userId;

  (async () => {
    const allowed = await requestManageLimiter.consume(userId, RL.requestManage);
    if (!allowed) {
      logWarn("Orbit request-list rate limited", { userId });
      rateLimited(res, "request_list");
      return;
    }

    const [{ incoming, outgoing }, sentToday, me] = await Promise.all([
      listRequestsForClient(userId),
      countRequestsSentToday(userId),
      getProfile(userId),
    ]);
    orbitRequestsTotal.inc({ action: "request_list", outcome: "success" });
    res.status(200).json({
      success: true,
      incoming,
      outgoing,
      // The daily icebreaker allowance, counted on the server.
      dailyLimit: me?.verified ? null : ORBIT_DAILY_REQUEST_LIMIT,
      remainingToday: me?.verified ? null : Math.max(0, ORBIT_DAILY_REQUEST_LIMIT - sentToday),
    });
  })().catch(next);
});

function handleRespondToRequest(newStatus: "accepted" | "declined") {
  const action = newStatus === "accepted" ? "request_accept" : "request_decline";
  return (req: Request, res: Response, next: NextFunction) => {
    const paramsParsed = requestIdParamSchema.safeParse(req.params);
    if (!paramsParsed.success) {
      sendValidationError(res, "Invalid request id");
      return;
    }
    const userId = req.authUser!.userId;
    const { id } = paramsParsed.data;

    (async () => {
      const allowed = await requestManageLimiter.consume(userId, RL.requestManage);
      if (!allowed) {
        logWarn(`Orbit ${action} rate limited`, { userId, requestId: id });
        rateLimited(res, action);
        return;
      }

      const result = await respondToRequest(userId, id, newStatus);
      if (result.outcome === "not_found") {
        orbitRequestsTotal.inc({ action, outcome: "not_found" });
        res.status(404).json({ success: false, error: "No such request." });
        return;
      }
      if (result.outcome === "forbidden") {
        orbitRequestsTotal.inc({ action, outcome: "forbidden" });
        res.status(403).json({ success: false, error: "Only the recipient can respond to this request." });
        return;
      }
      if (result.outcome === "underage") {
        orbitRequestsTotal.inc({ action, outcome: "forbidden" });
        logAudit("orbit_request_blocked_underage", { actorUserId: userId, requestId: id }, false);
        res.status(403).json({ success: false, error: "Orbit requires users to be 18 or older.", code: "UNDERAGE" });
        return;
      }
      if (result.outcome === "conflict") {
        orbitRequestsTotal.inc({ action, outcome: "conflict" });
        res.status(409).json({ success: false, error: `Request already ${result.status}.` });
        return;
      }

      logInfo(`Orbit request ${newStatus}`, { userId, requestId: id });
      logAudit(`orbit_request_${newStatus}`, { actorUserId: userId, requestId: id }, true);
      orbitRequestsTotal.inc({ action, outcome: "success" });
      res.status(200).json({ success: true, request: result.request });
    })().catch(next);
  };
}

orbitRouter.post("/orbit/requests/:id/accept", requireJwtAuth, handleRespondToRequest("accepted"));
orbitRouter.post("/orbit/requests/:id/decline", requireJwtAuth, handleRespondToRequest("declined"));

// -----------------------------------------------------------------------------
// Reveal — the ONLY endpoint in this entire router that ever resolves a
// public_id (well, here, translates a request's stored real user_ids)
// back to a real user_id and returns it to a client. Gated strictly on:
// the request must be 'accepted', AND the caller must be one of the two
// real parties to that specific request. See orbitService.ts's
// revealRequest doc comment.
// -----------------------------------------------------------------------------

orbitRouter.post("/orbit/requests/:id/reveal", requireJwtAuth, (req: Request, res: Response, next: NextFunction) => {
  const paramsParsed = requestIdParamSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    sendValidationError(res, "Invalid request id");
    return;
  }
  const userId = req.authUser!.userId;
  const { id } = paramsParsed.data;

  (async () => {
    const allowed = await requestManageLimiter.consume(userId, RL.requestManage);
    if (!allowed) {
      logWarn("Orbit request-reveal rate limited", { userId, requestId: id });
      rateLimited(res, "request_reveal");
      return;
    }

    const result = await revealRequest(userId, id);
    if (result.outcome === "not_found") {
      orbitRequestsTotal.inc({ action: "request_reveal", outcome: "not_found" });
      res.status(404).json({ success: false, error: "No such request." });
      return;
    }
    if (result.outcome === "forbidden") {
      orbitRequestsTotal.inc({ action: "request_reveal", outcome: "forbidden" });
      res.status(403).json({ success: false, error: "This request must be accepted, and you must be one of its two parties, to reveal identity." });
      return;
    }

    logInfo("Orbit request revealed", { userId, requestId: id });
    logAudit("orbit_request_revealed", { actorUserId: userId, requestId: id }, true);
    orbitRequestsTotal.inc({ action: "request_reveal", outcome: "success" });
    res.status(200).json({ success: true, revealedUserId: result.revealedUserId, revealedUsername: result.revealedUsername, request: result.request });
  })().catch(next);
});

export { orbitRouter };
