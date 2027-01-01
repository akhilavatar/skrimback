// -----------------------------------------------------------------------------
// src/jobs/veilSafetyWipeJob.ts
//
// Connect & Veil round 5: Veil safety wipe. People can pick "wipe Veil if I
// don't open it for 3 / 7 / 14 / 30 days" (PUT /veil/safety-wipe). Opening
// Veil with the real PIN or passkey (never the decoy) calls POST /veil/opened,
// which restarts the clock. Every VEIL_SAFETY_WIPE_INTERVAL_MINUTES this job
// clears each Veil that is due, the same way as "Clear all Veil data":
// every Veil chat ends (the other person sees the chat ended), invites are
// cancelled, waiting Veil messages and the Veil PIN/settings are deleted, and
// veil_wipes records the time so each of the person's phones deletes its own
// Veil copy the next time it opens Veil. A phone with Veil open gets a
// "veil-wiped" push and clears right away.
// -----------------------------------------------------------------------------
import { config } from "../config.js";
import { logAudit, logError, logInfo } from "../logger.js";
import { pushToUser } from "../redis/userNotify.js";
import { listDueVeilWipes } from "../services/veilAccountService.js";
import { clearAllVeilData } from "../services/veilInvitesService.js";
import { deleteDueVeilPhotos } from "../services/veilPhotosService.js";

export async function runVeilSafetyWipe(): Promise<number> {
  const due = await listDueVeilWipes(config.veilSafetyWipe.batch);
  let done = 0;
  for (const userId of due) {
    try {
      const out = await clearAllVeilData(userId);
      done++;
      logAudit("veil_safety_wipe_done", { actorUserId: userId, chatsEnded: out.chatsEnded, invitesCancelled: out.invitesCancelled }, true);
      void pushToUser(userId, { type: "veil-wiped" }).catch(() => {});
    } catch (err) {
      logError("Veil safety wipe failed for one person", { userId, message: err instanceof Error ? err.message : String(err) });
    }
  }
  if (done) logInfo("Veil safety wipes done", { count: done });
  return done;
}

/** Connect & Veil round 6: deletes Veil photo files whose time is up (timer ended, or the 7-day limit). */
export async function runVeilPhotoCleanup(): Promise<number> {
  const n = await deleteDueVeilPhotos(500);
  if (n) logInfo("Old Veil photos deleted", { count: n });
  return n;
}

export function startVeilSafetyWipeScheduler(): { stop: () => void } {
  const run = () => { runVeilSafetyWipe().catch((err: unknown) => logError("Veil safety wipe job failed", { message: err instanceof Error ? err.message : String(err) })); };
  const first = setTimeout(run, 2 * 60_000);
  first.unref();
  const interval = setInterval(run, config.veilSafetyWipe.intervalMinutes * 60_000);
  interval.unref();
  const runPhotos = () => { runVeilPhotoCleanup().catch((err: unknown) => logError("Veil photo cleanup failed", { message: err instanceof Error ? err.message : String(err) })); };
  const photoInterval = setInterval(runPhotos, config.veilPhotoCleanupMinutes * 60_000);
  photoInterval.unref();
  return { stop: () => { clearTimeout(first); clearInterval(interval); clearInterval(photoInterval); } };
}
