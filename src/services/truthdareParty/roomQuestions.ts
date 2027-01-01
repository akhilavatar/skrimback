// -----------------------------------------------------------------------------
// Truth or Dare rooms: questions the players write themselves (Jan 2027).
//
// Each player in a room can add up to ROOM_Q_PER_PLAYER truths and dares
// (ROOM_Q_PER_ROOM in all). They're checked when added: 8 to 140 characters,
// no links, and none of the clearly adult words the creator games check
// blocks. Other players only see one when the bottle deals it. Anyone in the
// room can report one: it and the rest of that player's questions in the
// room are removed. They're deleted when the room closes (everyone left) or
// a day after they were written.
// -----------------------------------------------------------------------------
import type { PoolClient } from "pg";
import { pool } from "../../db/pool.js";
import { findAdultWord } from "../creatorGames/gameCheck.js";
import type { Kind, Mode, P } from "./bank.js";

export const ROOM_Q_MIN = 8;
export const ROOM_Q_MAX = 140;
export const ROOM_Q_PER_PLAYER = 10;
export const ROOM_Q_PER_ROOM = 60;
export const ROOM_Q_KEEP_HOURS = 24;
/** Written questions get prompt ids from here up, so they never clash with the bank's (32-bit) ids. */
export const CUSTOM_ID_BASE = 10_000_000_000;

const LINK_RE = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|in|net|org|io|app|me|co)\b)/i;

export type QuestionCheck = { ok: true; text: string } | { ok: false; reason: string };

export function checkRoomQuestion(raw: unknown): QuestionCheck {
  const text = String(raw ?? "").replace(/[\u0000-\u001f<>`|]/g, " ").replace(/\s+/g, " ").trim();
  if (text.length < ROOM_Q_MIN) return { ok: false, reason: "Write a little more." };
  if (text.length > ROOM_Q_MAX) return { ok: false, reason: `Keep it under ${ROOM_Q_MAX} characters.` };
  if (LINK_RE.test(text)) return { ok: false, reason: "Links aren't allowed in questions." };
  if (findAdultWord(text)) return { ok: false, reason: "Keep it fun and not explicit. That word isn't allowed." };
  return { ok: true, text };
}

export interface RoomQuestion { id: number; kind: Kind; text: string }
type Q = { question_id: number; author_user_id: string; kind: Kind; text: string };

type Db = Pick<PoolClient, "query">;

/** Your own questions in the room, and how many the room has in all (others stay a surprise). */
export async function listRoomQuestions(db: Db, roomId: string, userId: string): Promise<{ mine: RoomQuestion[]; total: number }> {
  const r = await db.query<Q>(`SELECT question_id, author_user_id, kind, text FROM truthdare_party_questions WHERE room_id = $1 ORDER BY question_id`, [roomId]);
  return {
    mine: r.rows.filter((q) => q.author_user_id === userId).map((q) => ({ id: q.question_id, kind: q.kind, text: q.text })),
    total: r.rows.length,
  };
}

export async function addRoomQuestion(db: Db, roomId: string, userId: string, kind: Kind, raw: unknown): Promise<QuestionCheck> {
  const c = checkRoomQuestion(raw);
  if (!c.ok) return c;
  const counts = await db.query<{ mine: string; total: string; same: string }>(
    `SELECT count(*) FILTER (WHERE author_user_id = $2) AS mine, count(*) AS total,
            count(*) FILTER (WHERE lower(text) = lower($3)) AS same
       FROM truthdare_party_questions WHERE room_id = $1`,
    [roomId, userId, c.text],
  );
  const row = counts.rows[0];
  if (Number(row?.same ?? 0) > 0) return { ok: false, reason: "That question is already in this room." };
  if (Number(row?.mine ?? 0) >= ROOM_Q_PER_PLAYER) return { ok: false, reason: `You can add up to ${ROOM_Q_PER_PLAYER} questions in a room.` };
  if (Number(row?.total ?? 0) >= ROOM_Q_PER_ROOM) return { ok: false, reason: "This room has all the questions it can take." };
  await db.query(`INSERT INTO truthdare_party_questions (room_id, author_user_id, kind, text) VALUES ($1, $2, $3, $4)`, [roomId, userId, kind, c.text]);
  return c;
}

export async function removeRoomQuestion(db: Db, roomId: string, userId: string, questionId: number): Promise<boolean> {
  const r = await db.query(`DELETE FROM truthdare_party_questions WHERE room_id = $1 AND question_id = $2 AND author_user_id = $3`, [roomId, questionId, userId]);
  return (r.rowCount ?? 0) > 0;
}

/**
 * A report on a written question: it and the rest of its writer's questions
 * in this room are removed. Returns the writer (for the audit log), or null
 * if the prompt isn't a written question of this room.
 */
export async function reportRoomQuestion(db: Db, roomId: string, promptId: number): Promise<string | null> {
  if (promptId < CUSTOM_ID_BASE) return null;
  const qid = promptId - CUSTOM_ID_BASE;
  const r = await db.query<{ author_user_id: string }>(`SELECT author_user_id FROM truthdare_party_questions WHERE room_id = $1 AND question_id = $2`, [roomId, qid]);
  const author = r.rows[0]?.author_user_id;
  if (!author) return null;
  await db.query(`DELETE FROM truthdare_party_questions WHERE room_id = $1 AND author_user_id = $2`, [roomId, author]);
  return author;
}

/** The room's written questions of one kind that haven't come up yet, as bank prompts of the room's pack. */
export async function unusedRoomPrompts(db: Db, roomId: string, kind: Kind, mode: Mode, used: number[]): Promise<P[]> {
  const r = await db.query<Q>(`SELECT question_id, author_user_id, kind, text FROM truthdare_party_questions WHERE room_id = $1 AND kind = $2`, [roomId, kind]);
  const seen = new Set(used);
  return r.rows
    .map((q) => ({ id: CUSTOM_ID_BASE + q.question_id, mode, kind: q.kind, spice: 1 as const, text: q.text }))
    .filter((p) => !seen.has(p.id));
}

export async function deleteRoomQuestions(db: Db, roomId: string): Promise<void> {
  await db.query(`DELETE FROM truthdare_party_questions WHERE room_id = $1`, [roomId]);
}

/** Questions older than ROOM_Q_KEEP_HOURS go, whatever their room is doing. */
export async function deleteOldRoomQuestions(db: Db = pool): Promise<void> {
  await db.query(`DELETE FROM truthdare_party_questions WHERE created_at < now() - make_interval(hours => $1)`, [ROOM_Q_KEEP_HOURS]);
}
