// COPY of the phone app's src/lib/quiz/cats.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Quiz Battle rooms.
/** Quiz categories (names and icons). Kept apart from the question bank so screens can use them without downloading it. */
export type Cat = 'cinema' | 'music' | 'sports' | 'geography' | 'history' | 'science' | 'gk' | 'culture' | 'nature' | 'food'
  | 'tech' | 'world' | 'myth' | 'english' | 'india' | 'maths' | 'words';
export const CATS: Record<Cat, { name: string; icon: string }> = {
  cinema: { name: 'Cinema', icon: '🎬' }, music: { name: 'Music', icon: '🎵' }, sports: { name: 'Sports', icon: '🏏' },
  geography: { name: 'Geography', icon: '🌍' }, history: { name: 'History', icon: '📜' }, science: { name: 'Science', icon: '🔬' },
  gk: { name: 'General Knowledge', icon: '🧠' }, culture: { name: 'Culture', icon: '🪔' }, nature: { name: 'Nature', icon: '🐯' },
  food: { name: 'Food', icon: '🍛' }, tech: { name: 'Tech', icon: '💻' }, world: { name: 'World', icon: '🌐' },
  myth: { name: 'Epics & Legends', icon: '📿' }, english: { name: 'English', icon: '📝' }, india: { name: 'India', icon: '🏛️' },
  maths: { name: 'Maths', icon: '➗' }, words: { name: 'Word Play', icon: '🔤' },
};
export const CAT_IDS = Object.keys(CATS) as Cat[];
