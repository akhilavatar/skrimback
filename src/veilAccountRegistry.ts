// -----------------------------------------------------------------------------
// Veil account routes — PIN / decoy PIN / settings that follow you to a new
// phone (see services/veilAccountService.ts).
//
//   GET    /veil/account            { hasPin, hasDecoy, settings, settingsUpdatedAt }
//   POST   /veil/pin/verify         { pin } -> { match: "real" | "decoy" | null }   (10 tries / 15 min)
//   PUT    /veil/pin                { pin, currentPin? }   currentPin needed once a PIN exists
//   PUT    /veil/decoy-pin          { pin | null, currentPin? }
//   PUT    /veil/settings           { settings }   (small JSON object)
//   PUT    /veil/identity           { name | null, avatar | null }   Veil name + built-in avatar (round 4)
//   POST   /veil/opened             real unlock happened: restarts the safety-wipe clock (round 5)
//   PUT    /veil/safety-wipe        { days: 3 | 7 | 14 | 30 | null }   (round 5)
//   POST   /veil/photos             { url, deleteAfterSeconds? }   register your uploaded Veil photo (round 6)
//   POST   /veil/photos/delete      { url }   delete your Veil photo file now (round 6)
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { logAudit } from "./logger.js";
import { getVeilAccount, markVeilOpened, saveVeilIdentity, saveVeilSettings, setDecoyPin, setRealPin, setVeilSafetyWipe, verifyVeilPin, VEIL_AVATAR_IDS, VEIL_WIPE_DAY_CHOICES } from "./services/veilAccountService.js";
import { findAdultWord } from "./services/creatorGames/gameCheck.js";
import { deleteVeilPhoto, ownVeilPhotoKey, registerVeilPhoto } from "./services/veilPhotosService.js";

const verifyLimiter = new TokenBucketRateLimiter("http-veil-pin-verify");
const writeLimiter = new TokenBucketRateLimiter("http-veil-account-write");

const PIN = z.string().regex(/^\d{6}$/, "PIN must be 6 digits");

export const veilAccountRouter = Router();

const me = (req: Request) => req.authUser!.userId;
const tooMany = (res: Response) => res.status(429).json({ success: false, error: "Too many tries. Wait a few minutes and try again." });
const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch(next);
};

veilAccountRouter.get("/veil/account", requireJwtAuth, wrap(async (req, res) => {
  if (!(await writeLimiter.consume(me(req), config.veilAccountRateLimits.write))) { tooMany(res); return; }
  res.json({ success: true, ...(await getVeilAccount(me(req))) });
}));

veilAccountRouter.post("/veil/pin/verify", requireJwtAuth, wrap(async (req, res) => {
  const body = z.object({ pin: PIN }).safeParse(req.body);
  if (!body.success) { sendValidationError(res, body.error.issues[0]?.message ?? "Invalid request body"); return; }
  if (!(await verifyLimiter.consume(me(req), config.veilAccountRateLimits.verify))) { tooMany(res); return; }
  const match = await verifyVeilPin(me(req), body.data.pin);
  // VEL-B06: record every PIN check (never the PIN itself).
  logAudit("veil_pin_verify", { actorUserId: me(req), result: match ?? "wrong" }, false);
  res.json({ success: true, match });
}));

const pinMessages: Record<string, [number, string]> = {
  wrong_current_pin: [403, "Your current Veil PIN is needed to change this."],
  same_as_real: [400, "Decoy PIN must be different from your real PIN."],
  no_real_pin: [400, "Set your Veil PIN first."],
};

veilAccountRouter.put("/veil/pin", requireJwtAuth, wrap(async (req, res) => {
  const body = z.object({ pin: PIN, currentPin: PIN.optional() }).safeParse(req.body);
  if (!body.success) { sendValidationError(res, body.error.issues[0]?.message ?? "Invalid request body"); return; }
  // Uses the strict bucket too: a wrong currentPin is a guess.
  if (!(await verifyLimiter.consume(me(req), config.veilAccountRateLimits.verify))) { tooMany(res); return; }
  const out = await setRealPin(me(req), body.data.pin, body.data.currentPin);
  logAudit("veil_pin_set", { actorUserId: me(req), outcome: out }, out === "ok");
  if (out !== "ok") { const [s, e] = pinMessages[out]!; res.status(s).json({ success: false, code: out, error: e }); return; }
  res.json({ success: true });
}));

veilAccountRouter.put("/veil/decoy-pin", requireJwtAuth, wrap(async (req, res) => {
  const body = z.object({ pin: PIN.nullable(), currentPin: PIN.optional() }).safeParse(req.body);
  if (!body.success) { sendValidationError(res, body.error.issues[0]?.message ?? "Invalid request body"); return; }
  if (!(await verifyLimiter.consume(me(req), config.veilAccountRateLimits.verify))) { tooMany(res); return; }
  const out = await setDecoyPin(me(req), body.data.pin, body.data.currentPin);
  logAudit(body.data.pin === null ? "veil_decoy_pin_removed" : "veil_decoy_pin_set", { actorUserId: me(req), outcome: out }, out === "ok");
  if (out !== "ok") { const [s, e] = pinMessages[out]!; res.status(s).json({ success: false, code: out, error: e }); return; }
  res.json({ success: true });
}));

veilAccountRouter.put("/veil/settings", requireJwtAuth, wrap(async (req, res) => {
  const body = z.object({ settings: z.record(z.string(), z.unknown()) }).safeParse(req.body);
  if (!body.success) { sendValidationError(res, body.error.issues[0]?.message ?? "Invalid request body"); return; }
  if (JSON.stringify(body.data.settings).length > 4000) { sendValidationError(res, "Settings are too large"); return; }
  if (!(await writeLimiter.consume(me(req), config.veilAccountRateLimits.write))) { tooMany(res); return; }
  res.json({ success: true, settingsUpdatedAt: await saveVeilSettings(me(req), body.data.settings) });
}));

// Connect & Veil round 4: your Veil name (2-24 letters, numbers, spaces, . _ -)
// and a built-in avatar. Inside Veil, people see these instead of your real
// name and photo. null clears it (Veil then shows your real profile again).
const VEIL_NAME = z.string().trim().min(2, "Use at least 2 characters").max(24, "Use 24 characters or fewer")
  .regex(/^[\p{L}\p{N} ._-]+$/u, "Use letters, numbers, spaces, dots, dashes or underscores");

veilAccountRouter.put("/veil/identity", requireJwtAuth, wrap(async (req, res) => {
  const body = z.object({ name: VEIL_NAME.nullable(), avatar: z.enum(VEIL_AVATAR_IDS).nullable() }).safeParse(req.body);
  if (!body.success) { sendValidationError(res, body.error.issues[0]?.message ?? "Invalid request body"); return; }
  if (body.data.name && findAdultWord(body.data.name)) { sendValidationError(res, "Please pick a different Veil name."); return; }
  if (!(await writeLimiter.consume(me(req), config.veilAccountRateLimits.write))) { tooMany(res); return; }
  const name = body.data.name ? body.data.name.replace(/\s+/g, " ") : null;
  await saveVeilIdentity(me(req), name, name ? body.data.avatar : null);
  logAudit("veil_identity_set", { actorUserId: me(req), cleared: !name }, true);
  res.json({ success: true, veilName: name, veilAvatar: name ? body.data.avatar : null });
}));

// Connect & Veil round 5: safety wipe. The app calls /veil/opened after a
// real unlock (never the decoy). If the wipe is on and Veil isn't opened for
// that many days, src/jobs/veilSafetyWipeJob.ts clears Veil.
veilAccountRouter.post("/veil/opened", requireJwtAuth, wrap(async (req, res) => {
  if (!(await writeLimiter.consume(me(req), config.veilAccountRateLimits.write))) { tooMany(res); return; }
  await markVeilOpened(me(req));
  res.json({ success: true });
}));

veilAccountRouter.put("/veil/safety-wipe", requireJwtAuth, wrap(async (req, res) => {
  const days = z.union([z.literal(VEIL_WIPE_DAY_CHOICES[0]), z.literal(VEIL_WIPE_DAY_CHOICES[1]), z.literal(VEIL_WIPE_DAY_CHOICES[2]), z.literal(VEIL_WIPE_DAY_CHOICES[3])]);
  const body = z.object({ days: days.nullable() }).safeParse(req.body);
  if (!body.success) { sendValidationError(res, "Pick 3, 7, 14 or 30 days, or off"); return; }
  if (!(await writeLimiter.consume(me(req), config.veilAccountRateLimits.write))) { tooMany(res); return; }
  await setVeilSafetyWipe(me(req), body.data.days);
  logAudit("veil_safety_wipe_set", { actorUserId: me(req), days: body.data.days }, true);
  res.json({ success: true, wipeAfterDays: body.data.days });
}));

// Connect & Veil round 6: Veil photo files (encrypted on the phone). Only the
// person who uploaded a file can register or delete it; anything else is a 404.
veilAccountRouter.post("/veil/photos", requireJwtAuth, wrap(async (req, res) => {
  const body = z.object({ url: z.string().url().max(2048), deleteAfterSeconds: z.number().int().positive().max(31_536_000).nullable().optional() }).safeParse(req.body);
  if (!body.success) { sendValidationError(res, body.error.issues[0]?.message ?? "Invalid request body"); return; }
  if (!(await writeLimiter.consume(me(req), config.veilAccountRateLimits.write))) { tooMany(res); return; }
  const key = ownVeilPhotoKey(body.data.url, me(req));
  if (!key) { res.status(404).json({ success: false, error: "Photo not found" }); return; }
  const deleteAfter = await registerVeilPhoto(me(req), key, body.data.deleteAfterSeconds ?? null);
  logAudit("veil_photo_registered", { actorUserId: me(req) }, true);
  res.json({ success: true, deleteAfter });
}));

veilAccountRouter.post("/veil/photos/delete", requireJwtAuth, wrap(async (req, res) => {
  const body = z.object({ url: z.string().url().max(2048) }).safeParse(req.body);
  if (!body.success) { sendValidationError(res, body.error.issues[0]?.message ?? "Invalid request body"); return; }
  if (!(await writeLimiter.consume(me(req), config.veilAccountRateLimits.write))) { tooMany(res); return; }
  const key = ownVeilPhotoKey(body.data.url, me(req));
  if (!key) { res.status(404).json({ success: false, error: "Photo not found" }); return; }
  await deleteVeilPhoto(me(req), key);
  logAudit("veil_photo_deleted", { actorUserId: me(req) }, true);
  res.json({ success: true });
}));
