// -----------------------------------------------------------------------------
// src/services/moneyAgeGate.ts
//
// Creator round 3: every account is a creator, but the tools that move
// money need an 18+ date of birth on file (SkrimChat is 18+ — owner
// decision 1 in DECISIONS.md, MINIMUM_AGE in userProfileService.ts).
// Used by: charging for a World (POST /worlds with isPaid, PUT
// /worlds/:id/pricing turning paid on), saving a payout UPI id (PUT
// /creator/payout-method) and ads (GET /promote/eligibility, POST
// /ad-campaigns, POST /ad-campaigns/:id/pay).
//
// An account with NO date of birth fails closed here (asked to add it),
// unlike getOwnAgeStatus's own "no DOB = not a minor" reading, because a
// money tool must know the person is an adult, not just not know otherwise.
// -----------------------------------------------------------------------------

import type { Response } from "express";
import { getOwnAgeStatus, MINIMUM_AGE } from "./userProfileService.js";

export const AGE_CHECK_NEEDED = "AGE_CHECK_NEEDED" as const;

export type MoneyAgeResult =
  | { ok: true }
  | { ok: false; code: typeof AGE_CHECK_NEEDED; reason: "no_date_of_birth" | "under_age"; error: string };

export async function checkMoneyAge(userId: string): Promise<MoneyAgeResult> {
  const status = await getOwnAgeStatus(userId);
  if (!status.hasDateOfBirth) {
    return {
      ok: false,
      code: AGE_CHECK_NEEDED,
      reason: "no_date_of_birth",
      error: `Add your date of birth in Settings > Personal Details to use money tools. They are for people ${MINIMUM_AGE} and over.`,
    };
  }
  if (status.isMinor) {
    return {
      ok: false,
      code: AGE_CHECK_NEEDED,
      reason: "under_age",
      error: `Money tools are for people ${MINIMUM_AGE} and over.`,
    };
  }
  return { ok: true };
}

/** Sends the 403 and returns false when the caller can't use money tools. */
export async function requireMoneyAge(userId: string, res: Response): Promise<boolean> {
  const r = await checkMoneyAge(userId);
  if (r.ok) return true;
  res.status(403).json({ success: false, code: r.code, reason: r.reason, error: r.error });
  return false;
}
