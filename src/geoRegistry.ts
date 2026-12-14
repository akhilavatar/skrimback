// -----------------------------------------------------------------------------
// src/geoRegistry.ts — automatic location (India). Signed-in users only.
//
//   GET  /geo/states            states/UTs with their districts (for pickers)
//   GET  /geo/pincode/:pin      6-digit PIN → district, state, villages
//   POST /geo/reverse {lat,lon} phone location → village, district, state, PIN
//
// /geo/reverse is a POST so coordinates never appear in URLs or access logs.
// Coordinates are never stored or logged (see geoService.ts).
// -----------------------------------------------------------------------------
import { Router } from "express";
import { z } from "zod";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { lookupPincode, reverseGeocode, statesWithDistricts } from "./services/geoService.js";

const limiter = new TokenBucketRateLimiter("http-geo");
const READ = { max: 60, windowMs: 60_000 };
const REVERSE = { max: 10, windowMs: 60_000 };

export const geoRouter = Router();

let statesCache: ReturnType<typeof statesWithDistricts> | null = null;
geoRouter.get("/geo/states", requireJwtAuth, (req, res, next) => {
  (async () => {
    if (!(await limiter.consume(`${req.authUser!.userId}:read`, READ))) return res.status(429).json({ success: false, error: "Too many requests." });
    statesCache ||= statesWithDistricts();
    res.set("Cache-Control", "private, max-age=86400").json({ success: true, states: statesCache });
  })().catch(next);
});

geoRouter.get("/geo/pincode/:pin", requireJwtAuth, (req, res, next) => {
  (async () => {
    if (!(await limiter.consume(`${req.authUser!.userId}:read`, READ))) return res.status(429).json({ success: false, error: "Too many requests." });
    const r = lookupPincode(String(req.params.pin));
    if (!r) return res.status(404).json({ success: false, error: "We couldn't find this PIN code." });
    res.json({ success: true, ...r });
  })().catch(next);
});

const reverseSchema = z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) });
geoRouter.post("/geo/reverse", requireJwtAuth, (req, res, next) => {
  (async () => {
    if (!(await limiter.consume(`${req.authUser!.userId}:reverse`, REVERSE))) return res.status(429).json({ success: false, error: "Too many requests. Try again in a minute." });
    const parsed = reverseSchema.safeParse(req.body);
    if (!parsed.success) return sendValidationError(res, "Invalid location.");
    const area = await reverseGeocode(parsed.data.lat, parsed.data.lon);
    if (!area) return res.status(404).json({ success: false, error: "We couldn't find your area. Please pick it yourself.", code: "NOT_FOUND" });
    res.json({ success: true, area });
  })().catch(next);
});
