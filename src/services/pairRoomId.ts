// -----------------------------------------------------------------------------
// Fix round 2 (CON-B17, CALL-B12): 1:1 room ids.
//
// Both 1:1 chat rooms ("chat_<a>_<b>", main-app's src/lib/chatRoomId.ts) and
// 1:1 call rooms ("dm_<a>_<b>", main-app's callEngine.ts) are built from the
// two user ids, sorted, capped at 128 characters. That makes the two people
// in such a room knowable from the id alone, which is what lets the server
// (a) check blocks between them and (b) keep everyone else out.
// -----------------------------------------------------------------------------

/** Room id prefixes main-app uses for 1:1 rooms. */
export const PAIR_ROOM_PREFIXES = ["chat_", "dm_"] as const;

/** Max room id length main-app builds before cutting the id short. */
const PAIR_ROOM_MAX_LENGTH = 128;

function buildPairRoomId(prefix: string, userIdA: string, userIdB: string): string {
  const [first, second] = [userIdA, userIdB].sort();
  const raw = `${prefix}${first}_${second}`;
  return raw.length <= PAIR_ROOM_MAX_LENGTH ? raw : raw.slice(0, PAIR_ROOM_MAX_LENGTH);
}

/** True for any room id shaped like a 1:1 room ("chat_..." or "dm_..."). */
export function isPairRoomId(roomId: string): boolean {
  return PAIR_ROOM_PREFIXES.some((prefix) => roomId.startsWith(prefix));
}

/**
 * The other person in a 1:1 room, from `userId`'s side. Returns null when
 * `userId` isn't one of the two people the id was built from, or the room
 * isn't a 1:1 room at all (groups, streams, Worlds, Veil).
 */
export function pairRoomPeer(roomId: string, userId: string): string | null {
  for (const prefix of PAIR_ROOM_PREFIXES) {
    if (!roomId.startsWith(prefix)) continue;
    const rest = roomId.slice(prefix.length);
    let peer: string | null = null;
    if (rest.startsWith(`${userId}_`)) peer = rest.slice(userId.length + 1);
    else if (rest.endsWith(`_${userId}`)) peer = rest.slice(0, rest.length - userId.length - 1);
    if (!peer || peer === userId) return null;
    return buildPairRoomId(prefix, userId, peer) === roomId ? peer : null;
  }
  return null;
}

/**
 * Whether `userId` may be in this 1:1 room. Only the two people the id was
 * built from. An id that was cut short at 128 characters can't be checked
 * exactly, so it is let through (the existing invite check still applies).
 */
export function canUserBeInPairRoom(roomId: string, userId: string): boolean {
  if (!isPairRoomId(roomId)) return true;
  if (roomId.length >= PAIR_ROOM_MAX_LENGTH) return true;
  return pairRoomPeer(roomId, userId) !== null;
}
