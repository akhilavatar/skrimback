// -----------------------------------------------------------------------------
// src/services/viewerCountBroadcaster.ts
//
// Extracted from server.ts so BOTH the WS message handlers (server.ts)
// and the REST stream-lifecycle routes (Signaling Phase 4's
// src/streamRegistry.ts) can trigger the SAME "live-viewer-count-update"
// broadcast without server.ts importing from streamRegistry.ts and vice
// versa (streamRegistry.ts's router is mounted BY server.ts, so the
// reverse import would be circular). Behavior is unchanged from the
// original server.ts-local version.
// -----------------------------------------------------------------------------

import { countRoleInRoom, broadcastToRoom } from "../redis/roomState.js";
import { logError } from "../logger.js";

export function broadcastViewerCount(roomId: string): void {
  countRoleInRoom(roomId, "viewer")
    .then((count) => {
      void broadcastToRoom(roomId, { type: "live-viewer-count-update", roomId, count });
    })
    .catch((err: unknown) => {
      logError("Failed to compute viewer count for broadcast", {
        roomId,
        message: err instanceof Error ? err.message : String(err),
      });
    });
}

/**
 * Signaling Phase 4: the paused-state counterpart. `count: 0` alongside
 * an explicit `paused: true` flag was chosen over, say, omitting the
 * count field entirely — it lets an already-deployed client that only
 * ever reads `count` (and doesn't yet know about `paused`) degrade
 * gracefully to "no viewers shown" rather than rendering `undefined`,
 * while a `paused`-aware client can show a clearer "stream paused"
 * state instead of "0 viewers" (which would incorrectly imply everyone
 * left, rather than the stream itself being paused).
 */
export function broadcastPausedViewerCount(roomId: string): void {
  void broadcastToRoom(roomId, { type: "live-viewer-count-update", roomId, count: 0, paused: true });
}
