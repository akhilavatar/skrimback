// COPY of the phone app's src/lib/truthdare/bank/index.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Truth or Dare rooms.
/** Every hand-written prompt file, with its mode (file name without the number). Rebuilt by a script — add new files here. */
import couples1 from './couples1.js';
import family1 from './family1.js';
import friends1 from './friends1.js';
import fun1 from './fun1.js';
export const HAND_FILES: [string, string][] = [
  ['couples', couples1],
  ['family', family1],
  ['friends', friends1],
  ['fun', fun1],
];
