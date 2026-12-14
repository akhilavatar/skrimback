// COPY of the phone app's src/lib/emoji/text.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Emoji Guess rooms.
/** Tiny answer helpers, kept apart from the puzzle bank so screens can use them without downloading it. */
export const MAX_ANSWER = 24;
/** Letters only, no spaces — how answers are compared. */
export const squash = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
