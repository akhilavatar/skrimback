// -----------------------------------------------------------------------------
// Connect & Veil round 3: quiet alerts for Veil while the app is closed.
//
// Veil never uses the normal "new message" notification. A person can turn
// on "Alerts when the app is closed" in Veil settings (saved in their Veil
// settings JSON as signals.closedAppAlerts). Then, when a Veil message or
// invite reaches them while they are offline, they get one push that says
// only "Skrim" (see pushSubscriptionsService.ts deliverQuietPush), at most
// once per VEIL_QUIET_PUSH_COOLDOWN_SECONDS across all their Veil chats.
// -----------------------------------------------------------------------------
import { redis } from "../redis/client.js";
import { getPresence } from "../redis/presence.js";
import { config } from "../config.js";
import { logError } from "../logger.js";
import { deliverQuietPush } from "./pushSubscriptionsService.js";
import { wantsClosedAppVeilAlerts } from "./veilAccountService.js";

export async function maybeQuietVeilPush(userId: string): Promise<void> {
  try {
    const presence = await getPresence(userId);
    if (presence.status !== "offline") return;
    if (!(await wantsClosedAppVeilAlerts(userId))) return;
    const fresh = await redis.set(`veil-quiet-push:${userId}`, "1", "EX", config.veilQuietPushCooldownSeconds, "NX");
    if (fresh !== "OK") return;
    await deliverQuietPush(userId);
  } catch (err) {
    logError("Failed to send a quiet Veil push", { message: err instanceof Error ? err.message : String(err) });
  }
}
