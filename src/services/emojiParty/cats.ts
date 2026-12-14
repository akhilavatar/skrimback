// COPY of the phone app's src/lib/emoji/cats.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Emoji Guess rooms.
/** Emoji Guess categories (names and icons). Kept apart from the puzzle bank so screens can use them without downloading it. */
export const CATS = {
  tollywood: { name: 'Tollywood', icon: '🎬' }, bollywood: { name: 'Bollywood', icon: '🎥' }, south: { name: 'South Cinema', icon: '🌴' },
  hollywood: { name: 'Hollywood', icon: '🍿' }, songs: { name: 'Songs', icon: '🎵' }, food: { name: 'Food', icon: '🍛' },
  places: { name: 'Places', icon: '🗺️' }, india: { name: 'India', icon: '🪔' }, phrases: { name: 'Phrases', icon: '💬' },
  people: { name: 'People', icon: '🧑' }, culture: { name: 'Culture', icon: '🎎' }, kids: { name: 'Picture Words', icon: '🧸' },
  words: { name: 'Word Play', icon: '🔤' }, brands: { name: 'Brands & Apps', icon: '🛍️' }, nature: { name: 'Nature', icon: '🌿' },
  sports: { name: 'Sports', icon: '🏏' }, jobs: { name: 'Jobs & Things', icon: '🧰' }, count: { name: 'Count It', icon: '🔢' },
  colours: { name: 'Colours', icon: '🎨' }, groups: { name: 'Odd Groups', icon: '🧩' }, maths: { name: 'Emoji Maths', icon: '➗' },
} as const;
export type Cat = keyof typeof CATS;
export const CAT_IDS = Object.keys(CATS) as Cat[];
