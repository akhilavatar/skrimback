// COPY of the phone app's src/lib/bluff/bank/index.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM, quiz bank → ../quizParty). The server runs it for online Bluff Quiz rooms.
/** Every hand-written strange-but-true file, with its category (file name without the number). Rebuilt by a script — add new files here. */
import animals1 from './animals1.js';
import body1 from './body1.js';
import brands1 from './brands1.js';
import cinema1 from './cinema1.js';
import food1 from './food1.js';
import history1 from './history1.js';
import india1 from './india1.js';
import life1 from './life1.js';
import life2 from './life2.js';
import science1 from './science1.js';
import sports1 from './sports1.js';
import words1 from './words1.js';
import world1 from './world1.js';
export const HAND_FILES: [string, string][] = [
  ['animals', animals1],
  ['body', body1],
  ['brands', brands1],
  ['cinema', cinema1],
  ['food', food1],
  ['history', history1],
  ['india', india1],
  ['life', life1],
  ['life', life2],
  ['science', science1],
  ['sports', sports1],
  ['words', words1],
  ['world', world1],
];
