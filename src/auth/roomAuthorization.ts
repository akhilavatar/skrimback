// -----------------------------------------------------------------------------
// Room join authorization.
//
// Phase 1 note (historical): there was no rooms/invites datastore yet, so
// authorization was claims-based — the auth service upstream minted a
// `rooms` claim on the JWT listing the room ids that user was currently
// allowed to join. `ClaimsBasedRoomAuthorizationService` below is kept,
// unused, as a documented fallback reference (e.g. if the Postgres-backed
// service from Phase 6b needs a temporary rollback path).
//
// Phase 6b: real rooms/room_members/call_invites tables now exist (see
// migrations/), so the ACTIVE implementation is
// `PostgresRoomAuthorizationService` in src/services/authorizationService.ts
// — wired in at this interface's one call site in server.ts (handleJoin).
//
// `canJoinRoom` returns `Promise<boolean>` (rather than plain `boolean`)
// specifically so a real datastore-backed implementation can do an actual
// query rather than a synchronous in-memory/claims check; the claims-based
// class below simply resolves immediately.
//
// `config.enforceRoomClaim` (env: ENFORCE_ROOM_CLAIM) controls what happens
// when a token has NO `rooms` claim at all, for the claims-based fallback:
// default `false` treats that as "authorized for any room" for backward
// compatibility with tokens minted before Phase 1 existed.
//
// `options.allowAdHocProvision` (ad hoc room-join fix): whether a
// nonexistent room for this specific join should be silently auto-created
// as an ad hoc call room rather than rejected — see
// PostgresRoomAuthorizationService.canJoinRoom's doc comment in
// src/services/authorizationService.ts for the full design. Ignored by the
// claims-based fallback below (it has no rooms table to provision into).
//
// `options.inviteeIds` (Fix P1.1e, ad hoc room invite boundary): userIds
// the joiner is declaring as invited to this room, consumed only when this
// join is also the one that creates the room (i.e. the room's creator) —
// see PostgresRoomAuthorizationService.canJoinRoom's doc comment. Ignored
// by the claims-based fallback below, same reasoning as allowAdHocProvision.
// -----------------------------------------------------------------------------

import type { AuthenticatedUser } from "../types/auth.types.js";

export interface RoomAuthorizationService {
  canJoinRoom(
    user: AuthenticatedUser,
    roomId: string,
    options?: { allowAdHocProvision?: boolean; inviteeIds?: readonly string[] },
  ): Promise<boolean>;
}

/**
 * @deprecated Superseded by PostgresRoomAuthorizationService (Phase 6b).
 * Kept unused as a documented fallback reference — do not wire this back in
 * without updating config.enforceRoomClaim guidance above.
 */
export class ClaimsBasedRoomAuthorizationService implements RoomAuthorizationService {
  constructor(private readonly enforceRoomClaim: boolean) {}

  async canJoinRoom(user: AuthenticatedUser, roomId: string): Promise<boolean> {
    const allowedRooms = user.claims.rooms;
    if (!Array.isArray(allowedRooms)) {
      return !this.enforceRoomClaim;
    }
    return allowedRooms.includes(roomId);
  }
}
