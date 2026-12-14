// -----------------------------------------------------------------------------
// Real, server-authoritative Quiz Battle engine. NOT turn-based — both
// players answer the current question independently within a shared time
// window (`roundDeadline`), so this engine's `applyMove`/`maybeAutoResolve`
// never return a `turnUserId` (always null, whether or not the game has
// ended — multiplayerGamesService.ts never writes rooms.turn_user_id for
// this game_type at all).
//
// CRITICAL, per this task's own explicit instruction: correct answers
// (QUESTION_BANK's `correctAnswerIndex`) are NEVER stored in a room's
// persisted `state` jsonb at all — `state.questions` only ever carries
// `{id, text, options}`. `correctAnswerIndex` is looked up from this
// module's own in-memory QUESTION_BANK constant by `id` at resolution/
// display time, never written to the database. `buildPublicQuizState`
// below is the ONE place a correct answer is ever exposed to a client,
// and only for a question that has already RESOLVED (its index is behind
// `currentQuestionIndex`) — never for the current or a future question,
// regardless of whether the specific viewer has personally answered it
// yet. This is a stronger, structurally simpler guarantee than "redact
// unless answered": there is no leak path through a stray field or a raw
// row dump, because the answer literally isn't in the state to begin
// with.
//
// QUESTION BANK — this app has no existing quiz content anywhere
// (confirmed by grep before this task); this is a small, new, fixed
// trivia set for this pass. `createInitialState` picks
// `config.quizBattle.questionsPerRoom` distinct questions at random per
// room (Fisher-Yates-style partial shuffle) so back-to-back matches don't
// always ask the identical sequence.
//
// TIME-BASED AUTO-RESOLUTION — see `maybeAutoResolve`'s own doc comment:
// there is no background sweep job for a round whose deadline has passed
// (same lazy-resolution posture this repo already uses for
// game_challenges' pending-request expiry). multiplayerGamesService.ts
// calls this at the top of BOTH the room-read and the move-submission
// paths, and — because any resulting state change bumps
// rooms.move_version — a client's in-flight moveVersion naturally falls
// out of date the instant a round times out, surfacing as the same
// generic "state_out_of_date, refetch and retry" rejection every other
// staleness case already produces. No separate "round expired" error code
// was needed for this.
// -----------------------------------------------------------------------------

import type { MultiplayerMoveResult, Seat } from "./multiplayerGameTypes.js";
import type { QuizBattleConfig } from "../config.js";

interface QuizBankQuestion {
  id: string;
  text: string;
  options: string[];
  correctAnswerIndex: number;
}

/** A small, fixed general-trivia set — never mutated at runtime. */
const QUESTION_BANK: readonly QuizBankQuestion[] = [
  { id: "q1", text: "What is the capital of France?", options: ["Berlin", "Madrid", "Paris", "Rome"], correctAnswerIndex: 2 },
  { id: "q2", text: "How many continents are there on Earth?", options: ["5", "6", "7", "8"], correctAnswerIndex: 2 },
  { id: "q3", text: "Which planet is known as the Red Planet?", options: ["Venus", "Mars", "Jupiter", "Saturn"], correctAnswerIndex: 1 },
  { id: "q4", text: "What is the largest ocean on Earth?", options: ["Atlantic", "Indian", "Arctic", "Pacific"], correctAnswerIndex: 3 },
  { id: "q5", text: "Who wrote the play 'Romeo and Juliet'?", options: ["Charles Dickens", "William Shakespeare", "Mark Twain", "Jane Austen"], correctAnswerIndex: 1 },
  { id: "q6", text: "What is the chemical symbol for gold?", options: ["Go", "Gd", "Au", "Ag"], correctAnswerIndex: 2 },
  { id: "q7", text: "How many players are on a standard soccer team on the field?", options: ["9", "10", "11", "12"], correctAnswerIndex: 2 },
  { id: "q8", text: "What is the smallest prime number?", options: ["0", "1", "2", "3"], correctAnswerIndex: 2 },
  { id: "q9", text: "Which gas do plants absorb from the atmosphere for photosynthesis?", options: ["Oxygen", "Nitrogen", "Carbon dioxide", "Hydrogen"], correctAnswerIndex: 2 },
  { id: "q10", text: "In what year did the first human land on the Moon?", options: ["1965", "1969", "1972", "1959"], correctAnswerIndex: 1 },
];

const QUESTION_BANK_BY_ID: ReadonlyMap<string, QuizBankQuestion> = new Map(QUESTION_BANK.map((q) => [q.id, q]));

export interface QuizAnswer {
  answerIndex: number;
  answeredAt: string;
}

export interface QuizStateQuestion {
  id: string;
  text: string;
  options: string[];
}

export interface QuizBattleState {
  questions: QuizStateQuestion[];
  currentQuestionIndex: number;
  scores: [number, number];
  /** One entry per question index; each entry is [seat0's answer, seat1's answer] — either may still be null. */
  answers: [QuizAnswer | null, QuizAnswer | null][];
  /** ISO timestamp — the deadline for `currentQuestionIndex`. Meaningless once the game has ended. */
  roundDeadline: string;
}

function pickRandomQuestions(count: number): QuizStateQuestion[] {
  const pool = [...QUESTION_BANK];
  const n = Math.min(count, pool.length);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, n).map((q) => ({ id: q.id, text: q.text, options: q.options }));
}

export function createInitialState(config: QuizBattleConfig): { state: QuizBattleState; turnUserId: null } {
  const questions = pickRandomQuestions(config.questionsPerRoom);
  const state: QuizBattleState = {
    questions,
    currentQuestionIndex: 0,
    scores: [0, 0],
    answers: questions.map(() => [null, null]),
    roundDeadline: new Date(Date.now() + config.roundDurationSeconds * 1000).toISOString(),
  };
  return { state, turnUserId: null };
}

/** Scores whatever answers exist for the CURRENT question, advances to the next one (or ends the game if that was the last question), and starts a fresh deadline. Pure — callers persist the result. */
function resolveCurrentRound(
  state: QuizBattleState,
  player0Id: string,
  player1Id: string,
  config: QuizBattleConfig,
): { state: QuizBattleState; ended: boolean; winnerUserId: string | null } {
  const idx = state.currentQuestionIndex;
  const questionMeta = state.questions[idx];
  const bankQuestion = QUESTION_BANK_BY_ID.get(questionMeta.id);
  const pair = state.answers[idx];

  const scores: [number, number] = [...state.scores];
  if (bankQuestion) {
    if (pair[0] && pair[0].answerIndex === bankQuestion.correctAnswerIndex) scores[0] += config.pointsPerCorrectAnswer;
    if (pair[1] && pair[1].answerIndex === bankQuestion.correctAnswerIndex) scores[1] += config.pointsPerCorrectAnswer;
  }

  const nextIndex = idx + 1;
  const ended = nextIndex >= state.questions.length;

  const newState: QuizBattleState = {
    ...state,
    scores,
    currentQuestionIndex: nextIndex,
    roundDeadline: ended ? state.roundDeadline : new Date(Date.now() + config.roundDurationSeconds * 1000).toISOString(),
  };

  let winnerUserId: string | null = null;
  if (ended) {
    if (scores[0] > scores[1]) winnerUserId = player0Id;
    else if (scores[1] > scores[0]) winnerUserId = player1Id;
  }

  return { state: newState, ended, winnerUserId };
}

/**
 * `move` must be `{questionIndex, answerIndex}`. Accepted from EITHER
 * player regardless of "whose turn" (there is none) — only rejected if it
 * targets a question other than the current one, the caller already
 * answered this question, or `answerIndex` is out of range. Once BOTH
 * seats have answered the current question, this resolves the round
 * immediately (no need to wait for the deadline).
 */
export function applyMove(
  state: QuizBattleState,
  seat: Seat,
  move: Record<string, unknown>,
  player0Id: string,
  player1Id: string,
  config: QuizBattleConfig,
): MultiplayerMoveResult {
  const { questionIndex, answerIndex } = move;
  if (typeof questionIndex !== "number" || !Number.isInteger(questionIndex)) {
    return { ok: false, reason: "move.questionIndex must be an integer" };
  }
  if (typeof answerIndex !== "number" || !Number.isInteger(answerIndex)) {
    return { ok: false, reason: "move.answerIndex must be an integer" };
  }
  if (questionIndex !== state.currentQuestionIndex) {
    return { ok: false, reason: "not_current_question" };
  }
  const questionMeta = state.questions[questionIndex];
  const bankQuestion = questionMeta ? QUESTION_BANK_BY_ID.get(questionMeta.id) : undefined;
  if (!questionMeta || !bankQuestion) {
    return { ok: false, reason: "invalid_question_index" };
  }
  if (answerIndex < 0 || answerIndex >= bankQuestion.options.length) {
    return { ok: false, reason: "move.answerIndex is out of range" };
  }
  const existingPair = state.answers[questionIndex];
  if (existingPair[seat] !== null) {
    return { ok: false, reason: "already_answered" };
  }

  const newAnswer: QuizAnswer = { answerIndex, answeredAt: new Date().toISOString() };
  const updatedPair: [QuizAnswer | null, QuizAnswer | null] = seat === 0 ? [newAnswer, existingPair[1]] : [existingPair[0], newAnswer];
  const answers = state.answers.map((pair, idx) => (idx === questionIndex ? updatedPair : pair));
  const stateWithAnswer: QuizBattleState = { ...state, answers };

  const bothAnswered = updatedPair[0] !== null && updatedPair[1] !== null;
  if (!bothAnswered) {
    return { ok: true, state: stateWithAnswer as unknown as Record<string, unknown>, turnUserId: null, ended: false };
  }

  const resolved = resolveCurrentRound(stateWithAnswer, player0Id, player1Id, config);
  return {
    ok: true,
    state: resolved.state as unknown as Record<string, unknown>,
    turnUserId: null,
    ended: resolved.ended,
    winnerUserId: resolved.ended ? resolved.winnerUserId : undefined,
  };
}

/**
 * Lazy time-based transition — see this file's module doc comment. A
 * no-op (`changed: false`) unless the CURRENT question's deadline has
 * already passed, in which case the round is resolved immediately with
 * whatever answers exist (an unanswered seat simply scores nothing for
 * that question), exactly as if a `resolveCurrentRound` were forced.
 * Called by multiplayerGamesService.ts before every read AND before every
 * move-validation, so a room's state is never more than one request stale
 * relative to real elapsed time.
 */
export function maybeAutoResolve(
  state: QuizBattleState,
  player0Id: string,
  player1Id: string,
  config: QuizBattleConfig,
): { state: QuizBattleState; changed: boolean; ended: boolean; winnerUserId?: string | null } {
  if (state.currentQuestionIndex >= state.questions.length) {
    return { state, changed: false, ended: true };
  }
  if (new Date(state.roundDeadline).getTime() > Date.now()) {
    return { state, changed: false, ended: false };
  }

  const resolved = resolveCurrentRound(state, player0Id, player1Id, config);
  return { state: resolved.state, changed: true, ended: resolved.ended, winnerUserId: resolved.ended ? resolved.winnerUserId : undefined };
}

export interface PublicQuizQuestion {
  id: string;
  text: string;
  options: string[];
  /** Only present once this question has RESOLVED (index < currentQuestionIndex) — see this file's module doc comment. */
  correctAnswerIndex: number | null;
  myAnswer: QuizAnswer | null;
  /** Hidden entirely for the current/a future question, even if the opponent has already answered it — a "sealed" simultaneous-answer model. */
  opponentAnswer: QuizAnswer | null;
}

export interface PublicQuizBattleState {
  questions: PublicQuizQuestion[];
  currentQuestionIndex: number;
  scores: [number, number];
  roundDeadline: string;
}

/** The one place a correct answer is ever exposed to a client — see this file's module doc comment. */
export function buildPublicQuizState(state: QuizBattleState, viewerSeat: Seat): PublicQuizBattleState {
  const opponentSeat: Seat = viewerSeat === 0 ? 1 : 0;
  const questions: PublicQuizQuestion[] = state.questions.map((q, idx) => {
    const resolved = idx < state.currentQuestionIndex;
    const bankQuestion = QUESTION_BANK_BY_ID.get(q.id);
    const pair = state.answers[idx];
    return {
      id: q.id,
      text: q.text,
      options: q.options,
      correctAnswerIndex: resolved && bankQuestion ? bankQuestion.correctAnswerIndex : null,
      myAnswer: pair[viewerSeat],
      opponentAnswer: resolved ? pair[opponentSeat] : null,
    };
  });
  return { questions, currentQuestionIndex: state.currentQuestionIndex, scores: state.scores, roundDeadline: state.roundDeadline };
}
