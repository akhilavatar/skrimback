// COPY of the phone app's src/lib/bluff/cats.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM, quiz bank → ../quizParty). The server runs it for online Bluff Quiz rooms.
/** Bluff Quiz categories (names and icons). Kept apart from the question bank so screens can use them without downloading it. */
export const CATS = {
  animals: { name: 'Animal World', icon: '🦒' }, body: { name: 'Human Body', icon: '🫀' }, science: { name: 'Science', icon: '🔬' },
  history: { name: 'History', icon: '🏺' }, india: { name: 'Incredible India', icon: '🪔' }, world: { name: 'World', icon: '🌍' },
  food: { name: 'Food', icon: '🍛' }, words: { name: 'Words', icon: '🔤' }, brands: { name: 'Brands & Inventions', icon: '💡' },
  cinema: { name: 'Cinema', icon: '🎬' }, sports: { name: 'Sports', icon: '🏏' }, life: { name: 'Everyday Oddities', icon: '🎲' },
  music: { name: 'Music', icon: '🎵' }, gk: { name: 'General Knowledge', icon: '🧠' }, culture: { name: 'Culture', icon: '🎎' },
  myth: { name: 'Mythology', icon: '🔱' }, maths: { name: 'Numbers', icon: '🔢' },
} as const;
export type Cat = keyof typeof CATS;
export const CAT_IDS = Object.keys(CATS) as Cat[];
/** Quiz Battle categories → Bluff Quiz categories (for the reused short-answer questions). */
export const FROM_QUIZ: Record<string, Cat> = {
  cinema: 'cinema', music: 'music', sports: 'sports', geography: 'world', history: 'history', science: 'science', gk: 'gk',
  culture: 'culture', english: 'words', food: 'food', india: 'india', myth: 'myth', nature: 'animals', tech: 'brands', world: 'world', maths: 'maths',
};
