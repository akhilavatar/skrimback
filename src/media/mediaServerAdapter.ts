// -----------------------------------------------------------------------------
// src/media/mediaServerAdapter.ts
//
// Signaling Phase 10: real SFU integration, self-hosted LiveKit, wired into
// server.ts's handleJoin (see that file for the actual call site). This
// supersedes Signaling Phase 3g's forward-looking stub — the interface below
// is now a LIVE seam with two real implementations (mesh, unchanged; LiveKit,
// new), not a description of a future integration.
//
// Topology decision is still per this file's original design: today's
// full-mesh approach (skrimchat-app's callEngine.ts, Phase 3e) remains the
// default for small rooms; `selectMediaServerAdapter` below is the ONE place
// that decides when a room graduates to the LiveKit SFU instead — see its
// doc comment for the exact threshold and why it's monotonic (a room never
// downgrades back to mesh once it's crossed over, even if participants
// leave).
//
// What did NOT change from Phase 3g's original design, restated because it
// still matters: the WS message TYPES clients speak for mesh calls
// (offer/answer/ice-candidate/ice-restart/renegotiate-offer/renegotiate-
// answer/hangup/call-decline/call-busy/call-timeout/call-cancel/host-*) are
// completely untouched — mesh rooms work exactly as before. An SFU-routed
// room does NOT reuse those message types at all: clients that receive a
// `media-routing-plan` with `topology: "sfu"` connect DIRECTLY to LiveKit
// (a separate WebSocket connection, LiveKit's own client SDK/protocol) using
// the credential this file mints — this signaling server's WS connection is
// no longer in the media-signaling path for that room (it remains the path
// for room membership, chat, presence, and E2EE key-distribution HTTP calls,
// all unchanged). This is the reason Phase 10 needed only ONE new WS message
// type (`media-routing-plan`) rather than a whole new relay protocol: LiveKit
// brings its own signaling, so this repo's job is deciding topology and
// handing out a scoped credential, not proxying SDP/ICE for the SFU case.
//
// E2EE: every SFU-routed room MUST use Insertable Streams frame encryption
// (AES-GCM) — this is enforced at the WS layer (server.ts's handleJoin
// rejects a join to an SFU-routed room from any client that doesn't declare
// `supportsInsertableStreams: true` on its `join` message), not in this
// file. The frame-encryption key itself is distributed through the EXISTING
// Sender Key infrastructure (src/groupKeyRegistry.ts, Encryption Phase E3) —
// `encryptionGroupId` below tells the client which `groupId` to use for
// that, rather than leaving the "groupId = roomId" convention implicit (see
// this repo's own "Final architecture review" finding on implicit groupId
// conventions being a real risk). This file mints no key material itself and
// never sees plaintext or key bytes, same as groupKeyRegistry.ts.
//
// Honest disclosure (see CLAUDE.md's Phase 10 section for the full
// statement): even with mandatory frame encryption, the LiveKit server
// itself always sees call METADATA — who is in a call, join/leave timing,
// approximate bitrate/resolution (from packet sizes and simulcast layer
// selection), and voice-activity detection (from RTP header extensions).
// This is normal for any SFU architecture (the same is true of Signal/
// WhatsApp's group-call SFUs) and does not change what frame encryption
// protects: the actual audio/video content, never metadata.
// -----------------------------------------------------------------------------

import { AccessToken } from "livekit-server-sdk";
import { config, type LiveKitConfig } from "../config.js";
import { logWarn } from "../logger.js";
import { parseWorldVoiceRoomId } from "../types/room.types.js";

/**
 * A scoped credential letting exactly ONE participant connect to the SFU for
 * exactly this room — never shared between participants (each gets their
 * own, minted fresh per join; see LiveKitMediaServerAdapter below). `null`
 * for a mesh plan, where there is no media server to authenticate against.
 */
export interface SfuParticipantCredential {
  /** LiveKit access token (JWT), scoped to `identity` + `roomName` only — see LiveKitMediaServerAdapter.mintCredential. */
  token: string;
  /** The LiveKit room name this token is valid for. Always equal to the signaling roomId today (one LiveKit room per signaling room) — carried explicitly rather than leaving the caller to assume that, in case that 1:1 mapping ever needs to change. */
  roomName: string;
  /** The LiveKit participant identity this token authenticates as — always the caller's authenticated userId (never client-supplied), matching how this server treats identity everywhere else. */
  identity: string;
}

/**
 * The outcome of asking "how should media flow for this room, right now,
 * for THIS specific participant?" — an adapter's answer for a given room,
 * its current participant list, and the one participant this plan is being
 * computed for (credentials are inherently per-participant, so unlike
 * Signaling Phase 3g's original design, this is no longer a single
 * room-wide object every participant shares).
 */
export interface MediaRoutingPlan {
  roomId: string;

  /** Which topology this plan describes. Only two values exist today; an adapter is free to introduce its own more granular variants later (e.g. distinguishing a single-SFU-instance plan from a cascaded multi-SFU one) without needing to change this union everywhere it's consumed, since `topology` is a string, not a fixed enum. */
  topology: "mesh" | "sfu";

  /**
   * For a mesh plan: every unordered pair of participants who should have
   * a direct RTCPeerConnection to each other — today, that's every
   * possible pair (see `MeshMediaServerAdapter` below), matching what
   * skrimchat-app's callEngine.ts already does independently. Empty for an
   * SFU plan: clients each connect once to the media server rather than to
   * each other.
   */
  peerLinks: ReadonlyArray<readonly [string, string]>;

  /**
   * The media server endpoint the participant this plan was computed for
   * should connect to instead of relaying peer-to-peer, for an SFU-style
   * plan. `null` for the mesh adapter — there is no media server in that
   * plan; participants relay directly, mediated only by this signaling
   * server's existing offer/answer/ICE relay.
   */
  mediaServerEndpoint: string | null;

  /** This participant's scoped SFU credential. `null` for a mesh plan (see SfuParticipantCredential's doc comment). */
  participantCredential: SfuParticipantCredential | null;

  /**
   * The `groupId` this room's participants should use with
   * src/groupKeyRegistry.ts's Sender Key distribution routes
   * (`POST`/`GET /groups/:groupId/sender-keys`) to distribute/consume the
   * Insertable Streams frame-encryption key for this call. Equal to
   * `roomId` for an SFU-routed CALL — made an explicit field (rather than
   * leaving clients to assume the convention) precisely because this
   * repo's own prior architecture review flagged the implicit-groupId
   * convention as a real, previously-undocumented risk. `null` for a mesh
   * plan: mesh calls are already genuinely end-to-end via DTLS-SRTP alone
   * (see Encryption Phase E4) and don't need a frame-encryption key
   * distributed at all.
   *
   * ALSO `null` for a world-voice room (Phase 16 decision #2), even though
   * it's SFU-routed — mandatory Insertable Streams encryption is scoped to
   * CALLS only; world voice rooms are deliberately unencrypted audio (open,
   * continuously-changing membership makes per-session Sender Keys
   * impractical, and who's in the room is already visible metadata — the
   * world roster itself). See LiveKitMediaServerAdapter.planRoutingForRoom.
   */
  encryptionGroupId: string | null;
}

/**
 * The seam each topology implements. Deliberately small: just enough to
 * describe "what should happen for this room, for this participant," not
 * how signaling messages are parsed/validated/authorized (those stay
 * exactly as they are — see the module doc comment's "WS message contract"
 * note above).
 */
export interface MediaServerAdapter {
  /** Short, stable identifier — useful for logging/metrics once more than one adapter exists. */
  readonly name: string;

  /**
   * Decides the routing plan for a room given its current participant list,
   * scoped to `forUserId` (whose credential, if any, this plan carries).
   * Called once per participant that needs a plan: the newly-joining
   * participant on every join, and — only at the exact moment a room
   * crosses from mesh to SFU (see selectMediaServerAdapter) — every
   * ALREADY-connected participant too, so every client in an SFU-routed
   * room always holds its own valid credential. Async because minting a
   * real LiveKit access token requires an async JWT signing call
   * (see LiveKitMediaServerAdapter below) — MeshMediaServerAdapter has no
   * actual async work but implements the same signature for a single,
   * uniform call site in server.ts.
   *
   * `role` (Phase 16 step 7): optional, defaults to `"speaker"` wherever
   * it's consulted — a CALL never passes this (server.ts's handleJoin only
   * computes a role for a world-voice roomId), so every existing call site
   * keeps its exact pre-Phase-16 behavior (every participant can publish).
   * Only meaningful to `LiveKitMediaServerAdapter` (see its `mintToken`);
   * `MeshMediaServerAdapter` ignores it entirely — mesh has no per-role
   * grant concept.
   */
  planRoutingForRoom(
    roomId: string,
    participantUserIds: readonly string[],
    forUserId: string,
    role?: "host" | "speaker" | "listener",
  ): Promise<MediaRoutingPlan>;

  /**
   * Whether this adapter is a reasonable choice for a room of this size.
   * `selectMediaServerAdapter` below is the ONE place this is actually
   * consulted to choose between adapters.
   */
  supportsParticipantCount(count: number): boolean;
}

/**
 * Mesh doesn't scale indefinitely (quadratic upload cost per participant —
 * see skrimchat-app's callEngine.ts doc comment). As of Signaling Phase 10
 * this is no longer just advisory: `selectMediaServerAdapter` below uses
 * this EXACT constant as the real cutover trigger — a room with this many
 * participants or fewer uses mesh; the participant that brings a room to
 * MESH_RECOMMENDED_MAX_PARTICIPANTS + 1 triggers cutover to the LiveKit SFU
 * for that room, for the rest of that room's lifetime (see
 * selectMediaServerAdapter's doc comment on why this is monotonic). Room
 * CAPACITY enforcement (Phase 3b's `rooms.capacity`) remains a separate,
 * orthogonal, admin-configured concept — this constant is purely about
 * which media topology a room of a given size uses, not whether a
 * participant is allowed to join at all.
 */
const MESH_RECOMMENDED_MAX_PARTICIPANTS = 8;

/**
 * Describes skrimchat-app's EXISTING full-mesh approach (Phase 3e) — every
 * participant connects directly to every other participant, and this
 * signaling server just relays offer/answer/ICE/etc. between whichever
 * userIds a message names, exactly as it does today. Rooms at or under
 * MESH_RECOMMENDED_MAX_PARTICIPANTS use this adapter; nothing about mesh
 * rooms' behavior changed in Phase 10.
 */
export class MeshMediaServerAdapter implements MediaServerAdapter {
  readonly name = "mesh";

  async planRoutingForRoom(roomId: string, participantUserIds: readonly string[]): Promise<MediaRoutingPlan> {
    const peerLinks: Array<readonly [string, string]> = [];
    for (let i = 0; i < participantUserIds.length; i++) {
      for (let j = i + 1; j < participantUserIds.length; j++) {
        peerLinks.push([participantUserIds[i], participantUserIds[j]]);
      }
    }

    return {
      roomId,
      topology: "mesh",
      peerLinks,
      mediaServerEndpoint: null,
      participantCredential: null,
      encryptionGroupId: null,
    };
  }

  supportsParticipantCount(count: number): boolean {
    return count <= MESH_RECOMMENDED_MAX_PARTICIPANTS;
  }
}

/**
 * How long a minted LiveKit access token remains valid for establishing the
 * INITIAL connection (and any later reconnect, e.g. after an ICE-restart-
 * equivalent on LiveKit's side) — not a bound on how long the call itself
 * can last; LiveKit, like this server's own JWT auth, only checks the token
 * at connect time, not per-packet. 6 hours comfortably covers any realistic
 * call/stream duration plus reconnects without being an effectively-forever
 * credential.
 */
const SFU_TOKEN_TTL = "6h";

/**
 * Real self-hosted LiveKit integration. Rooms above
 * MESH_RECOMMENDED_MAX_PARTICIPANTS use this adapter (see
 * selectMediaServerAdapter). Mints a scoped, single-participant,
 * single-room LiveKit access token per `planRoutingForRoom` call — this
 * class never issues a token that isn't bound to exactly one identity and
 * one room, so a leaked token can't be replayed into a different room or
 * used to impersonate a different participant.
 */
export class LiveKitMediaServerAdapter implements MediaServerAdapter {
  readonly name = "livekit";

  constructor(private readonly liveKitConfig: LiveKitConfig) {}

  async planRoutingForRoom(
    roomId: string,
    _participantUserIds: readonly string[],
    forUserId: string,
    role: "host" | "speaker" | "listener" = "speaker",
  ): Promise<MediaRoutingPlan> {
    const token = await this.mintToken(roomId, forUserId, role);
    const isWorldVoiceRoom = parseWorldVoiceRoomId(roomId) !== null;

    return {
      roomId,
      topology: "sfu",
      // SFU topology: clients connect once to LiveKit, not to each other —
      // no peer-to-peer links to describe.
      peerLinks: [],
      mediaServerEndpoint: this.liveKitConfig.url,
      participantCredential: { token, roomName: roomId, identity: forUserId },
      // See this file's module doc comment: groupId === roomId is an
      // explicit convention carried on the wire for a CALL, not left
      // implicit. `null` for a world-voice room (Phase 16 decision #2) —
      // see MediaRoutingPlan.encryptionGroupId's doc comment.
      encryptionGroupId: isWorldVoiceRoom ? null : roomId,
    };
  }

  supportsParticipantCount(count: number): boolean {
    return count > MESH_RECOMMENDED_MAX_PARTICIPANTS;
  }

  /**
   * Phase 16 step 7: `canPublish` is now role-driven, not hardcoded `true`.
   * A CALL never passes a role other than the default `"speaker"` (see
   * `planRoutingForRoom`'s doc comment), so every call participant still
   * gets `canPublish: true` exactly as before this phase — this is a pure
   * addition for world-voice rooms' listener/speaker/host distinction, not
   * a behavior change for calls. `canSubscribe` stays `true` unconditionally
   * for every role — even a listener needs to RECEIVE every published
   * track, only publishing is role-gated.
   *
   * Known, deliberate limitation (out of this phase's scope, flagged
   * plainly — same posture as Phase 10's own "cannot retroactively
   * re-verify already-connected participants" note): this only sets the
   * role at MINT time (join/reconnect). A listener later promoted to
   * speaker mid-session (voice-room-approve-speaker, server.ts) does NOT
   * retroactively gain publish permission on their EXISTING LiveKit
   * connection — LiveKit access tokens are immutable once issued. A real
   * live permission escalation would need a server-side
   * `RoomServiceClient.updateParticipantPermissions` call, which this
   * phase does not build (not part of the "mintToken/mintCredential" scope
   * this step was given). In practice this self-heals on the promoted
   * participant's next reconnect (their token is re-minted with their
   * now-current Redis-tracked role — see server.ts's
   * resolveVoiceRoomParticipantRole), but not instantaneously while
   * already connected.
   */
  private async mintToken(roomId: string, userId: string, role: "host" | "speaker" | "listener"): Promise<string> {
    const accessToken = new AccessToken(this.liveKitConfig.apiKey, this.liveKitConfig.apiSecret, {
      identity: userId,
      ttl: SFU_TOKEN_TTL,
    });
    accessToken.addGrant({
      roomJoin: true,
      room: roomId,
      canPublish: role !== "listener",
      canSubscribe: true,
      // Metadata/attribute updates aren't part of this phase's scope —
      // left at their secure default (false) rather than granted
      // speculatively.
    });
    return accessToken.toJwt();
  }
}

export const meshMediaServerAdapter = new MeshMediaServerAdapter();

/**
 * `undefined` unless LiveKit is actually configured in this environment
 * (see config.ts's `buildLiveKitConfig` — all three LIVEKIT_* env vars must
 * be set). Constructed once at module load, same lifetime as
 * meshMediaServerAdapter — cheap (just holds the config + a JWKS-free JWT
 * signer), no network call happens until a token is actually minted.
 */
export function createLiveKitMediaServerAdapter(liveKitConfig: LiveKitConfig | undefined): LiveKitMediaServerAdapter | undefined {
  return liveKitConfig ? new LiveKitMediaServerAdapter(liveKitConfig) : undefined;
}

/**
 * The ONE place that decides mesh vs. SFU for a room of a given size —
 * server.ts's handleJoin is this function's only caller.
 *
 * Threshold: MESH_RECOMMENDED_MAX_PARTICIPANTS (8, see that constant's doc
 * comment) participants or fewer -> mesh; the join that brings a room to 9
 * -> SFU. Documented again in CLAUDE.md so main-app and any future phase
 * have one authoritative source for the exact cutover point.
 *
 * Monotonic by design: participant COUNT alone only looks at the room's
 * CURRENT size, never its history — see the `persistedTopology` paragraph
 * below for what actually makes "a room that once crossed over stays on
 * SFU for the rest of its lifetime" hold true against a LATER join, not
 * just against re-evaluation on `leave`.
 *
 * Graceful degradation: if LiveKit isn't configured in this environment
 * (`liveKitAdapter` is `undefined` — see createLiveKitMediaServerAdapter),
 * a room that would otherwise cut over to SFU stays on mesh instead, with a
 * one-time warning log per call site rather than a crash or a blocked join
 * — see config.ts's LiveKitConfig doc comment for why this can legitimately
 * be unset (no LiveKit ECS service provisioned yet).
 *
 * Fix P2.4b (room-authorization/SFU verification pass 2, 2026-07-15):
 * `persistedTopology` (server.ts's handleJoin reads this via
 * authorizationService.ts's getRoomMediaTopology, backed by
 * `rooms.media_topology` — see migrations/1732200000000_room-media-topology.cjs)
 * is this room's already-committed decision, if any. Before this fix, a
 * room that crossed to SFU and later shrank back under the threshold (e.g.
 * enough participants left) would hand the NEXT joiner a 'mesh' plan while
 * existing members were still SFU-committed — a genuine, live-reproducible
 * topology split, since `handleJoin` not re-evaluating on `leave` only
 * protects EXISTING members from being re-evaluated, not a LATER join.
 * When `persistedTopology === 'sfu'`, this function ignores
 * `participantCount` entirely and resolves to the SFU adapter (subject to
 * the same graceful-degradation fallback below if LiveKit isn't
 * configured) — this is what makes the "stays on SFU for its lifetime"
 * claim actually hold against a later join, not just a later leave.
 * `null`/`'mesh'` (nothing persisted yet, or a room that's never crossed
 * over) falls through to the original participant-count logic unchanged.
 */
export function selectMediaServerAdapter(
  participantCount: number,
  liveKitAdapter: LiveKitMediaServerAdapter | undefined,
  persistedTopology: "mesh" | "sfu" | null = null,
): MediaServerAdapter {
  if (persistedTopology !== "sfu" && meshMediaServerAdapter.supportsParticipantCount(participantCount)) {
    return meshMediaServerAdapter;
  }

  if (liveKitAdapter) {
    return liveKitAdapter;
  }

  logWarn(
    persistedTopology === "sfu"
      ? "Room previously persisted as SFU-routed but no LiveKit SFU is configured in this environment " +
          "(LIVEKIT_URL/LIVEKIT_API_KEY/LIVEKIT_API_SECRET unset) — continuing with mesh for this join."
      : "Room exceeds the mesh-recommended participant count but no LiveKit SFU is configured in this environment " +
          "(LIVEKIT_URL/LIVEKIT_API_KEY/LIVEKIT_API_SECRET unset) — continuing with mesh.",
    { participantCount, meshRecommendedMax: MESH_RECOMMENDED_MAX_PARTICIPANTS, persistedTopology },
  );
  return meshMediaServerAdapter;
}

/**
 * CALL-B13: removes someone from a call's LiveKit room right away (a host
 * removing a participant). Without this, a removed person's existing SFU
 * connection kept receiving media until it dropped by itself. No-op when
 * LiveKit isn't configured (mesh calls only) or the person isn't in the room.
 */
export async function kickFromSfuRoom(roomId: string, userId: string): Promise<void> {
  const lk = config.livekit;
  if (!lk) return;
  try {
    const { RoomServiceClient } = await import("livekit-server-sdk");
    const host = lk.url.replace(/^wss:/, "https:").replace(/^ws:/, "http:");
    await new RoomServiceClient(host, lk.apiKey, lk.apiSecret).removeParticipant(roomId, userId);
  } catch (err) {
    // "participant not found" is the normal case for mesh calls or someone already gone.
    logWarn("Couldn't remove participant from LiveKit room", { roomId, userId, message: err instanceof Error ? err.message : String(err) });
  }
}

/**
 * Medium round 7 (WLD-B33): a host mute also stops the person's microphone
 * in LiveKit, so it isn't only a message their app may ignore. No-op when
 * LiveKit isn't configured or they aren't publishing.
 */
export async function muteInSfuRoom(roomId: string, userId: string): Promise<void> {
  const lk = config.livekit;
  if (!lk) return;
  try {
    const { RoomServiceClient, TrackType } = await import("livekit-server-sdk");
    const host = lk.url.replace(/^wss:/, "https:").replace(/^ws:/, "http:");
    const client = new RoomServiceClient(host, lk.apiKey, lk.apiSecret);
    const participant = await client.getParticipant(roomId, userId);
    for (const track of participant.tracks ?? []) {
      if (track.type === TrackType.AUDIO && !track.muted) await client.mutePublishedTrack(roomId, userId, track.sid, true);
    }
  } catch (err) {
    logWarn("Couldn't mute participant in LiveKit room", { roomId, userId, message: err instanceof Error ? err.message : String(err) });
  }
}
