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
// -----------------------------------------------------------------------------
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { config } from "./config.js";
import { requireJwtAuth } from "./middleware/requireJwtAuth.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { sendValidationError } from "./utils/httpResponse.js";
import { logAudit } from "./logger.js";
import { getVeilAccount, saveVeilIdentity, saveVeilSettings, setDecoyPin, setRealPin, verifyVeilPin, VEIL_AVATAR_IDS } from "./services/veilAccountService.js";
import { findAdultWord } from "./services/creatorGames/gameCheck.js";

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
