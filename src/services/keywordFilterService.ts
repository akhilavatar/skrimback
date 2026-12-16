// -----------------------------------------------------------------------------
// src/services/keywordFilterService.ts
//
// Real data logic behind src/privacySettingsRegistry.ts's Keyword Filters /
// Hidden Words REST routes (migration 1735100000000_keyword-filters-hidden-
// words.cjs: keyword_filters, hidden_words). See that migration's doc
// comment for the confirmed, real distinction between the two — Keyword
// Filters hide COMMENTS containing the word (enforced in
// commentsService.ts's listComments), Hidden Words hide the caller's own
// FEED content containing the word (enforced in pulsePostsService.ts/
// sparksService.ts/vibesService.ts's list functions). This module owns the
// CRUD for both plus the one shared substring-match primitive both
// enforcement sites use.
//
// Matching is a straightforward, case-insensitive SUBSTRING check
// (`text.toLowerCase().includes(word)`) — appropriate for this app's scope
// as a lightweight, user-configurable content filter, NOT a full NLP/
// profanity-detection engine. Known, deliberate limitation, not silently
// shipped: this is not word-boundary-aware, so filtering "ass" would also
// hide content containing "class"/"assist"/etc. Word-boundary-aware
// matching (e.g. a regex with `\b` anchors, or per-locale tokenization)
// would be a reasonable future improvement but is not required for this
// pass — flagging it here rather than pretending the naive match is more
// precise than it is.
//
// DM filtering: main-app's own `mockSocialGraph.ts` groups Keyword Filters
// under "comments & DMs", but this server has no way to enforce a keyword
// filter over DM content — 1:1 chat messages are E2EE opaque envelopes
// this server never decrypts (see server.ts's handleLiveChatMessage doc
// comments). Keyword Filters here are therefore enforced on COMMENTS only,
// the one surface this server can actually see plaintext for (group chat
// text is also plaintext today, per liveChatMessageSchema's own doc
// comment, but chat messages themselves are a live WS relay, not a listed/
// paginated resource the way comments are — filtering a real-time relay
// post-fetch the way this task asks for list routes to do isn't a natural
// fit for that transport, and was not requested here).
// -----------------------------------------------------------------------------

import { pool } from "../db/pool.js";

function normalizeWord(raw: string): string {
  return raw.trim().toLowerCase();
}

// -----------------------------------------------------------------------------
// Keyword Filters — POST/DELETE/GET /keyword-filters
// -----------------------------------------------------------------------------

/** Idempotent (ON CONFLICT DO NOTHING), same convention as blockUser/muteUser/restrictUser. Lowercased before insert so matching is a plain case-insensitive substring check with no per-comparison folding needed. */
export async function addKeywordFilter(userId: string, keyword: string): Promise<{ isNew: boolean }> {
  const normalized = normalizeWord(keyword);
  const result = await pool.query(
    `INSERT INTO keyword_filters (user_id, keyword) VALUES ($1, $2) ON CONFLICT (user_id, keyword) DO NOTHING RETURNING user_id`,
    [userId, normalized],
  );
  return { isNew: (result.rowCount ?? 0) > 0 };
}

/** Idempotent — removing a keyword that isn't filtered is a safe no-op, same convention as unblockUser/unmuteUser. */
export async function removeKeywordFilter(userId: string, keyword: string): Promise<void> {
  await pool.query(`DELETE FROM keyword_filters WHERE user_id = $1 AND keyword = $2`, [userId, normalizeWord(keyword)]);
}

export async function listKeywordFilters(userId: string): Promise<string[]> {
  const result = await pool.query<{ keyword: string }>(`SELECT keyword FROM keyword_filters WHERE user_id = $1 ORDER BY created_at DESC`, [userId]);
  return result.rows.map((row) => row.keyword);
}

// -----------------------------------------------------------------------------
// Hidden Words — POST/DELETE/GET /hidden-words
// -----------------------------------------------------------------------------

export async function addHiddenWord(userId: string, word: string): Promise<{ isNew: boolean }> {
  const normalized = normalizeWord(word);
  const result = await pool.query(
    `INSERT INTO hidden_words (user_id, word) VALUES ($1, $2) ON CONFLICT (user_id, word) DO NOTHING RETURNING user_id`,
    [userId, normalized],
  );
  return { isNew: (result.rowCount ?? 0) > 0 };
}

export async function removeHiddenWord(userId: string, word: string): Promise<void> {
  await pool.query(`DELETE FROM hidden_words WHERE user_id = $1 AND word = $2`, [userId, normalizeWord(word)]);
}

export async function listHiddenWords(userId: string): Promise<string[]> {
  const result = await pool.query<{ word: string }>(`SELECT word FROM hidden_words WHERE user_id = $1 ORDER BY created_at DESC`, [userId]);
  return result.rows.map((row) => row.word);
}

// -----------------------------------------------------------------------------
// Shared enforcement primitive
// -----------------------------------------------------------------------------

/**
 * True if `text` contains ANY of `words` as a case-insensitive substring.
 * `words` is expected to already be lowercased (both listKeywordFilters/
 * listHiddenWords return lowercased values, since they're stored
 * lowercased). Empty `words` short-circuits to false without touching
 * `text` at all — the common case (most users have no filters configured).
 */
export function containsAnyFilteredWord(text: string, words: string[]): boolean {
  if (words.length === 0) return false;
  const lower = text.toLowerCase();
  return words.some((word) => lower.includes(word));
}

/**
 * Medium round 11 (SET-B21): the same Hidden Words rule as a SQL condition,
 * so a feed page is filled with items the viewer can see instead of coming
 * back short (or empty) after the fact. Words are stored lowercased; a
 * plain substring match, like containsAnyFilteredWord.
 */
export function appendHiddenWordsCondition(params: unknown[], viewerUserId: string, textColumn: string): string {
  params.push(viewerUserId);
  const p = `$${params.length}`;
  // Medium round 12 (JRN-B51): people expect either list to hide a word
  // everywhere they read, so feed items are checked against both lists.
  return `NOT EXISTS (SELECT 1 FROM (SELECT word FROM hidden_words WHERE user_id = ${p} UNION ALL SELECT keyword FROM keyword_filters WHERE user_id = ${p}) hw WHERE position(hw.word IN lower(coalesce(${textColumn}, ''))) > 0)`;
}

/**
 * Medium round 12 (JRN-B51): every word the viewer asked not to see, from
 * both Hidden Words and Keyword Filters. Both settings now apply to both
 * comments and feed items, since testers set one and expected it to work on
 * the other surface too.
 */
export async function listAllFilteredWords(userId: string): Promise<string[]> {
  const result = await pool.query<{ word: string }>(
    `SELECT word FROM hidden_words WHERE user_id = $1 UNION SELECT keyword FROM keyword_filters WHERE user_id = $1`,
    [userId],
  );
  return result.rows.map((row) => row.word);
}

/**
 * Hidden Words enforcement helper for pulsePostsService.ts/sparksService.ts/
 * vibesService.ts's list functions — filters `items` (already-mapped feed
 * rows) down to those NOT containing any of `viewerUserId`'s own hidden
 * words, using `getText` to extract the relevant free-text field per
 * content type (caption/textContent). Post-fetch filtering, same trade-off
 * this repo already accepts for Restrict (commentsService.ts's
 * listComments): a page can return fewer than `limit` visible items with
 * no signal that more exist — acceptable at this repo's typical feed-page
 * sizes. Short-circuits to `items` unchanged (no query) when the viewer
 * has no hidden words configured — the common case.
 */
export async function filterOutHiddenWordItems<T>(items: T[], viewerUserId: string, getText: (item: T) => string): Promise<T[]> {
  const words = await listAllFilteredWords(viewerUserId);
  if (words.length === 0) return items;
  return items.filter((item) => !containsAnyFilteredWord(getText(item), words));
}
