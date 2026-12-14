// -----------------------------------------------------------------------------
// Real, server-authoritative Snakes & Ladders engine. Turn-based, symmetric
// state (no toPublicState needed — the raw state IS the public state).
//
// CRITICAL, per this task's own explicit instruction: the dice roll is
// generated HERE, server-side, via node:crypto's randomInt — never
// trusted from the client. A client's `move` for this game is only ever
// `{action: "roll"}`; there is no `diceValue` field anywhere in the move
// shape, so there is nothing for a client to even attempt to influence.
// `randomInt` (not `Math.random`) is used for the same reason this repo
// already prefers `node:crypto` for every other place a value must be
// genuinely unpredictable to the client (session tokens, pairing tokens,
// etc.) — a real die roll a player is betting a match's outcome on
// deserves the same treatment, not a weaker PRNG.
//
// Seat 0 moves first (same fixed convention as multiplayerTicTacToeEngine.ts).
//
// BOARD LAYOUT — fixed, not env-configurable, per this task's own explicit
// note that "this doesn't need to be dynamically configurable, a good
// fixed board is genuinely fine." A standard 100-square layout with 9
// ladders and 10 snakes.
// -----------------------------------------------------------------------------

import { randomInt } from "node:crypto";
import type { MultiplayerMoveResult, Seat } from "./multiplayerGameTypes.js";

export interface SnakesLaddersState {
  /** [seat0Position, seat1Position], each 0-100. 0 = not yet started (off-board). */
  positions: [number, number];
  lastRoll?: {
    seat: Seat;
    roll: number;
    from: number;
    to: number;
    overshoot: boolean;
  };
}

const BOARD_FINISH = 100;

/** start-square -> destination-square. A value greater than the key is a ladder (climb up); lower is a snake (slide down). */
const SNAKES_AND_LADDERS_BOARD: Readonly<Record<number, number>> = {
  // Ladders
  1: 38,
  4: 14,
  9: 31,
  21: 42,
  28: 84,
  36: 44,
  51: 67,
  71: 91,
  80: 100,
  // Snakes
  16: 6,
  47: 26,
  49: 11,
  56: 53,
  62: 19,
  64: 60,
  87: 24,
  93: 73,
  95: 75,
  98: 78,
};

export function createInitialState(player0Id: string): { state: SnakesLaddersState; turnUserId: string } {
  return { state: { positions: [0, 0] }, turnUserId: player0Id };
}

/**
 * `move` must be `{action: "roll"}` — the only legal action for this game.
 * Standard rule (documented explicitly, per this task's own instruction to
 * state the choice clearly): a roll that would overshoot square 100 does
 * NOT move the player at all — the turn simply passes, same as most real
 * physical Snakes & Ladders sets. Landing exactly on a snake or ladder's
 * start square immediately repositions the player before the turn ends.
 * Caller (multiplayerGamesService.ts's submitMove) has already verified
 * it's this seat's turn and the room is active before calling this.
 */
export function applyMove(
  state: SnakesLaddersState,
  seat: Seat,
  move: Record<string, unknown>,
  player0Id: string,
  player1Id: string,
): MultiplayerMoveResult {
  if (move.action !== "roll") {
    return { ok: false, reason: 'move.action must be "roll"' };
  }

  const current = state.positions[seat];
  const roll = randomInt(1, 7); // 1-6 inclusive, real server-generated die roll
  const target = current + roll;

  let finalPosition: number;
  let overshoot: boolean;
  if (target > BOARD_FINISH) {
    // Overshoot — the move doesn't happen, turn passes.
    finalPosition = current;
    overshoot = true;
  } else {
    overshoot = false;
    finalPosition = SNAKES_AND_LADDERS_BOARD[target] ?? target;
  }

  const positions: [number, number] = [...state.positions];
  positions[seat] = finalPosition;

  const newState = {
    positions,
    lastRoll: { seat, roll, from: current, to: finalPosition, overshoot },
  } as unknown as Record<string, unknown>;

  if (finalPosition === BOARD_FINISH) {
    return { ok: true, state: newState, turnUserId: null, ended: true, winnerUserId: seat === 0 ? player0Id : player1Id };
  }

  return { ok: true, state: newState, turnUserId: seat === 0 ? player1Id : player0Id, ended: false };
}
