// COPY of the phone app's src/lib/truthdare/modes.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Truth or Dare rooms.
/** Truth or Dare modes (names, icons, who they're for). Kept apart from the prompt bank so screens can use them without downloading it. */
export const MODES = {
  fun: { name: 'Fun', icon: '🎉', blurb: 'Silly and light — for any group', adult: false, hue: 300 },
  friends: { name: 'Friends', icon: '🤜🤛', blurb: 'Bolder, more personal — for close friends', adult: false, hue: 200 },
  family: { name: 'Family', icon: '👨‍👩‍👧', blurb: 'Gentle and wholesome — kids to grandparents', adult: false, hue: 120 },
  couples: { name: 'Couples', icon: '💞', blurb: 'Sweet and romantic, never explicit — 18+ only', adult: true, hue: 345 },
} as const;
export type Mode = keyof typeof MODES;
export const MODE_IDS = Object.keys(MODES) as Mode[];
