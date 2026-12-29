// -----------------------------------------------------------------------------
// Vikram aur Betaal: the daily riddle, checked on the server.
//
// Everyone in India gets the same riddle on the same India date. The app is
// sent the riddle and four choices in a shuffled order; which choice is right
// stays on the server until the player answers. One try a day. A right answer
// keeps the streak going and pays coins (a little more for a longer streak,
// within the game's daily limit). A wrong answer breaks the streak, except
// that once a week a wrong answer is forgiven (the "second chance").
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";
import { config } from "../config.js";
import { creditCoins, getBalance } from "./coinsService.js";
import { logAudit } from "../logger.js";
import { RIDDLES, type Riddle } from "../data/betaal/riddles.js";
import { RIDDLES_I18N, type RiddleLang } from "../data/betaal/riddlesI18n.js";
import { WEEKLY_RIDDLES } from "../data/betaal/weeklyRiddles.js";

const DAY_MS = 86_400_000;
const IST_MS = 5.5 * 3_600_000;
export const BETAAL_LANGS = ["en", "hi", "te", "ta", "kn"] as const;
export type BetaalLang = (typeof BETAAL_LANGS)[number];

export class BetaalError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** The India date (YYYY-MM-DD) at a moment. */
export function istDay(nowMs: number): string {
  return new Date(nowMs + IST_MS).toISOString().slice(0, 10);
}
function dayMs(day: string): number { return Date.parse(`${day}T00:00:00Z`); }
export function addDays(day: string, n: number): string { return new Date(dayMs(day) + n * DAY_MS).toISOString().slice(0, 10); }
/** Days from riddle number 1's date to this date (can be negative before the start date). */
export function dayNumber(day: string): number { return Math.round((dayMs(day) - dayMs(config.gamesReward.betaalStartDate)) / DAY_MS); }
/** The Monday of this date's week. */
export function weekStart(day: string): string { const dow = (new Date(dayMs(day)).getUTCDay() + 6) % 7; return addDays(day, -dow); }

/** Which riddle in the bank this date gets. The bank runs in order from the start date, then starts again. */
export function riddleNoFor(day: string, bankSize = RIDDLES.length): number {
  const n = dayNumber(day);
  return ((n % bankSize) + bankSize) % bankSize;
}

/** The order the four choices are shown in on this date: shown[i] is the bank's choice index. Bank choice 0 is right. */
export function choiceOrder(day: string): number[] {
  let x = (Math.abs(dayNumber(day)) * 2654435761 + 97) >>> 0;
  const order = [0, 1, 2, 3];
  for (let i = 3; i > 0; i--) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    const j = x % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

function riddleIn(no: number, lang: BetaalLang): { riddle: Riddle; lang: BetaalLang } {
  if (lang !== "en") { const r = RIDDLES_I18N[lang as RiddleLang]?.[no]; if (r) return { riddle: r, lang }; }
  return { riddle: RIDDLES[no], lang: "en" };
}

interface AnswerRow { day: string; correct: boolean; saved: boolean; choice: number; riddle_no: number }

async function history(userId: string): Promise<AnswerRow[]> {
  const r = await pool.query<AnswerRow>(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, correct, saved, choice, riddle_no
       FROM betaal_daily_answers WHERE user_id = $1 ORDER BY day DESC LIMIT 800`, [userId]);
  return r.rows;
}

/** The current streak (counting today if answered, else up to yesterday) and the best streak ever. */
export function streaks(rows: { day: string; correct: boolean; saved: boolean }[], today: string): { streak: number; best: number } {
  const kept = new Set(rows.filter((r) => r.correct || r.saved).map((r) => r.day));
  let start = kept.has(today) ? today : addDays(today, -1);
  let streak = 0;
  while (kept.has(start)) { streak++; start = addDays(start, -1); }
  const days = [...kept].sort();
  let best = 0, run = 0, prev = "";
  for (const d of days) { run = prev && addDays(prev, 1) === d ? run + 1 : 1; best = Math.max(best, run); prev = d; }
  return { streak, best };
}

export interface BetaalToday {
  day: string;
  riddle: { no: number; lang: BetaalLang; text: string; choices: string[] };
  /** Set once the player has answered today. */
  answered: null | { choice: number; correct: boolean; answer: number; why: string; saved: boolean };
  streak: number;
  best: number;
  /** True when this week's free second chance hasn't been used. */
  secondChance: boolean;
  /** Round 8, once you've answered: how many answered tonight and what share got it right (null until 20 have). */
  stats: null | { total: number; rightPct: number | null };
}

function present(day: string, lang: BetaalLang) {
  const no = riddleNoFor(day);
  const { riddle, lang: used } = riddleIn(no, lang);
  const order = choiceOrder(day);
  return { no, riddle, lang: used, order, answer: order.indexOf(0), choices: order.map((i) => riddle.a[i]) };
}

export async function getToday(userId: string, lang: BetaalLang, nowMs = Date.now()): Promise<BetaalToday> {
  const day = istDay(nowMs);
  const p = present(day, lang);
  const rows = await history(userId);
  const mine = rows.find((r) => r.day === day);
  const { streak, best } = streaks(rows, day);
  const week = weekStart(day);
  return {
    day,
    riddle: { no: p.no + 1, lang: p.lang, text: p.riddle.q, choices: p.choices },
    answered: mine ? { choice: mine.choice, correct: mine.correct, answer: p.answer, why: p.riddle.why, saved: mine.saved } : null,
    streak, best,
    secondChance: !rows.some((r) => r.saved && r.day >= week),
    stats: mine ? await nightStats(day) : null,
  };
}

/** Round 8: how tonight's riddle went for everyone (counts only). */
export async function nightStats(day: string): Promise<{ total: number; rightPct: number | null }> {
  const r = await pool.query<{ total: string; right: string }>(
    `SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE correct) AS right FROM betaal_daily_answers WHERE day = $1`, [day]);
  return statsOf(Number(r.rows[0]?.total ?? 0), Number(r.rows[0]?.right ?? 0));
}
/** The share who got it right, as a whole percent, or null while fewer than `min` have answered. */
export function statsOf(total: number, right: number, min = 20): { total: number; rightPct: number | null } {
  return { total, rightPct: total >= min ? Math.round((right / total) * 100) : null };
}

/**
 * Round 8: the daily streaks of you and the people you follow, longest first. A streak counts
 * while it is alive (kept tonight or last night). Only people you follow are listed.
 */
export interface FriendStreak { rank: number; isMe: boolean; displayName: string | null; username: string | null; avatarUrl: string | null; streak: number }
export async function getFriendStreaks(userId: string, nowMs = Date.now(), limit = 30): Promise<FriendStreak[]> {
  const today = istDay(nowMs), yesterday = addDays(today, -1);
  const r = await pool.query<{ user_id: string; streak: number; display_name: string | null; username: string | null; avatar_url: string | null }>(
    `SELECT s.user_id, s.score AS streak, u.display_name, u.username, u.avatar_url
       FROM (SELECT DISTINCT ON (user_id) user_id, score, session_token FROM game_scores
              WHERE game_type = 'betaal_daily'
                AND (session_token = 'betaal-daily:' || user_id || ':' || $2 OR session_token = 'betaal-daily:' || user_id || ':' || $3)
                AND (user_id = $1 OR user_id IN (SELECT followee_id FROM follows WHERE follower_id = $1))
              ORDER BY user_id, session_token DESC) s
       LEFT JOIN users u ON u.user_id = s.user_id
      ORDER BY s.score DESC, s.user_id
      LIMIT $4`,
    [userId, today, yesterday, Math.min(Math.max(limit, 1), 50)]);
  return r.rows.map((x, i) => ({ rank: i + 1, isMe: x.user_id === userId, displayName: x.display_name, username: x.username, avatarUrl: x.avatar_url, streak: Number(x.streak) }));
}

/** Coins for a right answer with this streak (counting today). */
export function riddleCoins(streak: number): number {
  return config.gamesReward.betaalRiddleCoins + 10 * Math.min(10, Math.max(0, streak - 1));
}

export interface BetaalAnswer extends BetaalToday {
  coinsAwarded: number;
  limitReached: boolean;
  balance: number;
}

export async function answerToday(userId: string, day: string, choice: number, lang: BetaalLang, nowMs = Date.now()): Promise<BetaalAnswer> {
  const today = istDay(nowMs);
  if (day !== today) throw new BetaalError(409, "A new riddle is waiting. Open tonight's riddle again.");
  if (!Number.isInteger(choice) || choice < 0 || choice > 3) throw new BetaalError(400, "Pick one of the four answers.");
  const p = present(today, lang);
  const correct = choice === p.answer;
  const before = await history(userId);
  const hadStreak = streaks(before, addDays(today, -1)).streak > 0;
  const usedSave = before.some((r) => r.saved && r.day >= weekStart(today));
  const saved = !correct && hadStreak && !usedSave;
  const ins = await pool.query(
    `INSERT INTO betaal_daily_answers (user_id, day, riddle_no, choice, correct, saved)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (user_id, day) DO NOTHING RETURNING day`,
    [userId, today, p.no, choice, correct, saved],
  );
  if (ins.rowCount === 0) throw new BetaalError(409, "You have already answered tonight's riddle. Come back tomorrow.");

  const view = await getToday(userId, lang, nowMs);
  let coinsAwarded = 0, limitReached = false;
  if (correct) {
    coinsAwarded = riddleCoins(view.streak);
    const spent = await pool.query<{ total: string | null }>(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM coin_transactions
        WHERE user_id = $1 AND reason LIKE 'game_score_reward_betaal%'
          AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`, [userId]);
    const left = Math.max(0, config.gamesReward.betaalDailyCoinLimit - Number(spent.rows[0]?.total ?? 0));
    if (coinsAwarded > left) { coinsAwarded = left; limitReached = true; }
  }
  // The streak board: one score row per day the streak goes on (the score is the streak).
  if (correct || saved) {
    await pool.query(
      `INSERT INTO game_scores (user_id, game_type, score, session_token) VALUES ($1, 'betaal_daily', $2, $3)
         ON CONFLICT (session_token) DO NOTHING`, [userId, view.streak, `betaal-daily:${userId}:${today}`]);
  }
  const balance = coinsAwarded > 0 ? await creditCoins(userId, coinsAwarded, "game_score_reward_betaal_daily") : await getBalance(userId);
  logAudit("betaal_daily_answered", { actorUserId: userId, day: today, correct, saved, coinsAwarded }, true);
  return { ...view, coinsAwarded, limitReached, balance: balance.balance };
}

// ------------------------------------------------------------------ the weekly riddle
// A harder riddle for the whole week (Monday to Sunday, India time). One try.
// A right answer scores more the sooner in the week you solve it (1,000 on the
// first day, 100 less each day after, never below 400; by the day, not the
// minute, since round 8), goes on the weekly board, and pays coins within the
// game's daily limit.

/** Which weekly riddle a week gets (weeks counted from the start date's week). */
export function weeklyNoFor(week: string, bankSize = WEEKLY_RIDDLES.length): number {
  const n = Math.round((dayMs(week) - dayMs(weekStart(config.gamesReward.betaalStartDate))) / (7 * DAY_MS));
  return ((n % bankSize) + bankSize) % bankSize;
}
/** Choice order for a week's riddle (different from the daily orders). */
export function weeklyChoiceOrder(week: string): number[] { return choiceOrder(addDays(week, 3_000)); }

/**
 * Score for a right weekly answer (round 8): one try, so a right answer is worth a lot, and a
 * little less each day of the week (1,000 on Monday down to 400 on Sunday). Not by the minute,
 * so there is no rush to look the answer up.
 */
export function weeklyScore(secondsIntoWeek: number): number {
  const day = Math.max(0, Math.floor(secondsIntoWeek / 86_400));
  return Math.max(400, 1000 - 100 * day);
}

function weekStartMs(week: string): number { return dayMs(week) - IST_MS; }

export interface BetaalWeek {
  week: string;
  riddle: { no: number; text: string; choices: string[] };
  answered: null | { choice: number; correct: boolean; answer: number; why: string; score: number };
  /** Score a right answer would get right now. */
  scoreNow: number;
  /** Milliseconds until the next weekly riddle. */
  endsInMs: number;
}

export async function getWeek(userId: string, nowMs = Date.now()): Promise<BetaalWeek> {
  const week = weekStart(istDay(nowMs));
  const no = weeklyNoFor(week), r = WEEKLY_RIDDLES[no], order = weeklyChoiceOrder(week);
  const row = (await pool.query<{ choice: number; correct: boolean; seconds: number }>(
    `SELECT choice, correct, seconds FROM betaal_weekly_answers WHERE user_id = $1 AND week = $2`, [userId, week])).rows[0];
  const into = Math.floor((nowMs - weekStartMs(week)) / 1000);
  return {
    week,
    riddle: { no: no + 1, text: r.q, choices: order.map((i) => r.a[i]) },
    answered: row ? { choice: row.choice, correct: row.correct, answer: order.indexOf(0), why: r.why, score: row.correct ? weeklyScore(row.seconds) : 0 } : null,
    scoreNow: weeklyScore(into),
    endsInMs: weekStartMs(addDays(week, 7)) - nowMs,
  };
}

export async function answerWeek(userId: string, week: string, choice: number, nowMs = Date.now()): Promise<BetaalWeek & { coinsAwarded: number; limitReached: boolean; balance: number }> {
  const current = weekStart(istDay(nowMs));
  if (week !== current) throw new BetaalError(409, "A new weekly riddle is waiting. Open it again.");
  if (!Number.isInteger(choice) || choice < 0 || choice > 3) throw new BetaalError(400, "Pick one of the four answers.");
  const no = weeklyNoFor(current), order = weeklyChoiceOrder(current);
  const correct = order[choice] === 0;
  const seconds = Math.max(0, Math.floor((nowMs - weekStartMs(current)) / 1000));
  const ins = await pool.query(
    `INSERT INTO betaal_weekly_answers (user_id, week, riddle_no, choice, correct, seconds)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (user_id, week) DO NOTHING RETURNING week`,
    [userId, current, no, choice, correct, seconds]);
  if (ins.rowCount === 0) throw new BetaalError(409, "You have already answered this week's riddle.");
  let coinsAwarded = 0, limitReached = false;
  if (correct) {
    await pool.query(
      `INSERT INTO game_scores (user_id, game_type, score, session_token) VALUES ($1, 'betaal_weekly', $2, $3)
         ON CONFLICT (session_token) DO NOTHING`, [userId, weeklyScore(seconds), `betaal-weekly:${userId}:${current}`]);
    coinsAwarded = config.gamesReward.betaalRiddleCoins * 2;
    const spent = await pool.query<{ total: string | null }>(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM coin_transactions
        WHERE user_id = $1 AND reason LIKE 'game_score_reward_betaal%'
          AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`, [userId]);
    const left = Math.max(0, config.gamesReward.betaalDailyCoinLimit - Number(spent.rows[0]?.total ?? 0));
    if (coinsAwarded > left) { coinsAwarded = left; limitReached = true; }
  }
  const balance = coinsAwarded > 0 ? await creditCoins(userId, coinsAwarded, "game_score_reward_betaal_weekly") : await getBalance(userId);
  logAudit("betaal_weekly_answered", { actorUserId: userId, week: current, correct, coinsAwarded }, true);
  return { ...(await getWeek(userId, nowMs)), coinsAwarded, limitReached, balance: balance.balance };
}
