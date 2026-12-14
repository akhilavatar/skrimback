// -----------------------------------------------------------------------------
// Real, server-authoritative Tic Tac Toe engine. Turn-based, symmetric
// state (nothing to redact per-viewer — unlike Quiz Battle's engine, this
// module has no toPublicState/buildPublicState function; the room's raw
// state IS the public state).
//
// Seat 0 is always 'x' and moves first (an arbitrary but fixed
// convention — real coin-flip/seat-randomization happens once, at match
// time, in multiplayerGamesService.ts's attemptMatch/convertChallenge, not
// here).
// -----------------------------------------------------------------------------

import type { MultiplayerMoveResult, Seat } from "./multiplayerGameTypes.js";

export type TicTacToeCell = "x" | "o" | null;

export interface TicTacToeState {
  board: TicTacToeCell[];
}

const BOARD_SIZE = 9;

const WIN_LINES: readonly (readonly [number, number, number])[] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

function seatMark(seat: Seat): "x" | "o" {
  return seat === 0 ? "x" : "o";
}

export function createInitialState(player0Id: string): { state: TicTacToeState; turnUserId: string } {
  return { state: { board: new Array<TicTacToeCell>(BOARD_SIZE).fill(null) }, turnUserId: player0Id };
}

function findWinner(board: TicTacToeCell[]): TicTacToeCell {
  for (const [a, b, c] of WIN_LINES) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return board[a];
  }
  return null;
}

/**
 * `move` must be `{cellIndex: 0-8}`. Legal only if that cell is currently
 * empty. Server-authoritative win detection: standard 3-in-a-row (row/
 * column/diagonal), or a draw once all 9 cells are filled with no winner.
 * Caller (multiplayerGamesService.ts's submitMove) has already verified
 * it's this seat's turn and the room is active before calling this.
 */
export function applyMove(
  state: TicTacToeState,
  seat: Seat,
  move: Record<string, unknown>,
  player0Id: string,
  player1Id: string,
): MultiplayerMoveResult {
  const cellIndex = move.cellIndex;
  if (typeof cellIndex !== "number" || !Number.isInteger(cellIndex) || cellIndex < 0 || cellIndex >= BOARD_SIZE) {
    return { ok: false, reason: "move.cellIndex must be an integer 0-8" };
  }
  if (state.board[cellIndex] !== null) {
    return { ok: false, reason: "cell_occupied" };
  }

  const board = [...state.board];
  board[cellIndex] = seatMark(seat);

  const winnerMark = findWinner(board);
  if (winnerMark) {
    return { ok: true, state: { board }, turnUserId: null, ended: true, winnerUserId: seat === 0 ? player0Id : player1Id };
  }
  if (board.every((cell) => cell !== null)) {
    return { ok: true, state: { board }, turnUserId: null, ended: true, winnerUserId: null };
  }

  return { ok: true, state: { board }, turnUserId: seat === 0 ? player1Id : player0Id, ended: false };
}
