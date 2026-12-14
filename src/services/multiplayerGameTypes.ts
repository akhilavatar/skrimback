// -----------------------------------------------------------------------------
// Shared result shape for the three real multiplayer game engines
// (multiplayerTicTacToeEngine.ts, multiplayerSnakesLaddersEngine.ts,
// multiplayerQuizBattleEngine.ts). Deliberately NOT a single uniform
// "GameEngine" interface across all three — their move shapes, turn
// models (turn-based vs. simultaneous-rounds), and initialization inputs
// are genuinely different (see multiplayerGamesService.ts's module doc
// comment for the per-game dispatch), and forcing them into one shape
// would either lose real per-game information or need a lossy `unknown`
// escape hatch everywhere. This one shared result type is what IS common:
// every applyMove call either fails with a reason (no state mutation —
// multiplayerGamesService.ts never persists a rejected move) or succeeds
// with a full replacement state, the next turnUserId (null once the game
// ends, or always null for a non-turn-based game like Quiz Battle), and
// whether the game just ended.
// -----------------------------------------------------------------------------

export type MultiplayerMoveResult =
  | { ok: false; reason: string }
  | {
      ok: true;
      state: Record<string, unknown>;
      /** Null once `ended` is true, or always null for a non-turn-based game (Quiz Battle). */
      turnUserId: string | null;
      ended: boolean;
      /** Present (and meaningful) only when `ended` is true. `null` = a draw. */
      winnerUserId?: string | null;
    };

export type Seat = 0 | 1;
