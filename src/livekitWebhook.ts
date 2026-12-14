// -----------------------------------------------------------------------------
// src/livekitWebhook.ts
//
// Signaling Phase 10: receives LiveKit's server-to-server webhook
// deliveries (room/participant/track lifecycle events) at
// POST /webhooks/livekit. This is genuinely new INBOUND attack surface —
// unlike every other route in this repo, the caller is LiveKit's own
// server, not an app client, so there is no Cognito JWT to check
// (requireJwtAuth doesn't apply here at all). The only thing standing
// between this endpoint and an attacker who can guess the URL and POST
// fabricated events (e.g. a forged "room_finished"/"participant_left" to
// desync this service's SFU metrics, or in a worse design, to trigger
// state changes) is LiveKit's own HMAC webhook signature, verified via
// `livekit-server-sdk`'s `WebhookReceiver` — a payload that doesn't carry a
// valid signature is REJECTED (401) before any event is processed. Never
// trust `req.body` here without going through `webhookReceiver.receive()`
// first.
//
// Mounting note: `WebhookReceiver.receive()` needs the RAW, unparsed
// request body (the HMAC is computed over the exact bytes LiveKit sent) —
// if Express's global `express.json()` (applied by
// `src/middleware/httpSecurity.ts`, mounted in server.ts) ran first, it
// would have already consumed the body stream, leaving nothing for this
// route's own `express.raw()` to read. That's why server.ts mounts THIS
// router before calling `applyHttpSecurity(app)` — see server.ts's comment
// at that call site. One consequence: this route deliberately does NOT get
// helmet's headers, compression, or requestContext's requestId/traceId
// correlation, since those are all part of that same later middleware
// chain. That's an acceptable tradeoff for a server-to-server webhook
// responder (no browser is ever involved, so CORS/security-header
// hardening isn't meaningful here the way it is for client-facing routes)
// — LiveKit's own event `id`/`createdAt` fields are logged instead for
// correlation.
//
// Recommended additional protection (infra-level, not something this file
// can enforce — see CLAUDE.md's Phase 10 section, matching the existing
// documented precedent for GET /metrics): restrict this path at the
// ALB/security-group layer to LiveKit's own egress source where possible,
// on top of (never instead of) the signature check below.
// -----------------------------------------------------------------------------

import express, { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { WebhookReceiver, authorizeHeader, type WebhookEvent } from "livekit-server-sdk";
import { config } from "./config.js";
import { logInfo, logWarn } from "./logger.js";
import { sfuActiveSessions, sfuActiveParticipants, sfuWebhookEventsTotal } from "./metrics/definitions.js";

// `undefined` unless LiveKit is configured in this environment — same
// graceful-degradation precondition as mediaServerAdapter.ts's
// createLiveKitMediaServerAdapter. A webhook can't validly arrive at all
// if there's no LiveKit deployment configured to send one, so this simply
// rejects with 503 below rather than constructing a receiver with empty
// credentials.
const webhookReceiver = config.livekit ? new WebhookReceiver(config.livekit.apiKey, config.livekit.apiSecret) : undefined;

function applyWebhookEvent(event: WebhookEvent): void {
  switch (event.event) {
    case "room_started":
      sfuActiveSessions.inc();
      logInfo("LiveKit room started", { roomName: event.room?.name, roomSid: event.room?.sid, eventId: event.id });
      break;
    case "room_finished":
      sfuActiveSessions.dec();
      logInfo("LiveKit room finished", { roomName: event.room?.name, roomSid: event.room?.sid, eventId: event.id });
      break;
    case "participant_joined":
      sfuActiveParticipants.inc();
      logInfo("LiveKit participant joined", {
        roomName: event.room?.name,
        identity: event.participant?.identity,
        eventId: event.id,
      });
      break;
    case "participant_left":
    case "participant_connection_aborted":
      sfuActiveParticipants.dec();
      logInfo("LiveKit participant left", {
        roomName: event.room?.name,
        identity: event.participant?.identity,
        event: event.event,
        eventId: event.id,
      });
      break;
    default:
      // track_published/track_unpublished/egress_*/ingress_* — received
      // and counted (sfuWebhookEventsTotal below covers every event type)
      // but no gauge/state change is needed for this phase's scope.
      break;
  }
}

const livekitWebhookRouter = Router();

livekitWebhookRouter.post(
  "/webhooks/livekit",
  // `type: () => true` matches every Content-Type — deliberately not
  // narrowed to LiveKit's actual `application/webhook+json`, so this
  // never silently fails to capture the raw body if that ever changes.
  express.raw({ type: () => true, limit: "1mb" }),
  (req: Request, res: Response, _next: NextFunction) => {
    if (!webhookReceiver) {
      logWarn("Received a LiveKit webhook but LiveKit isn't configured in this environment; rejecting.");
      res.status(503).json({ success: false, error: "LiveKit is not configured on this instance." });
      return;
    }

    const authHeader = req.header(authorizeHeader);
    const rawBody = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";

    webhookReceiver
      .receive(rawBody, authHeader)
      .then((event) => {
        sfuWebhookEventsTotal.inc({ event: event.event || "unrecognized", outcome: "valid" });
        applyWebhookEvent(event);
        res.status(200).json({ success: true });
      })
      .catch((err: unknown) => {
        // Signature verification failure, malformed payload, or an
        // expired/replayed event — WebhookReceiver.receive() rejects for
        // all of these without distinguishing them further; treated
        // uniformly as an untrusted payload.
        logWarn("Rejected LiveKit webhook: signature verification failed", {
          message: err instanceof Error ? err.message : String(err),
        });
        sfuWebhookEventsTotal.inc({ event: "unknown", outcome: "invalid_signature" });
        res.status(401).json({ success: false, error: "Invalid webhook signature." });
      });
  },
);

export { livekitWebhookRouter };
