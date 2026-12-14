// COPY of the phone app's src/lib/emoji/bank/index.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Emoji Guess rooms.
/** Every hand-written puzzle file, with its category (file name without the number). Rebuilt by a script — add new files here. */
import bollywood1 from './bollywood1.js';
import bollywood2 from './bollywood2.js';
import brands1 from './brands1.js';
import culture1 from './culture1.js';
import food1 from './food1.js';
import food2 from './food2.js';
import hollywood1 from './hollywood1.js';
import hollywood2 from './hollywood2.js';
import india1 from './india1.js';
import jobs1 from './jobs1.js';
import kids1 from './kids1.js';
import nature1 from './nature1.js';
import people1 from './people1.js';
import phrases1 from './phrases1.js';
import phrases2 from './phrases2.js';
import places1 from './places1.js';
import places2 from './places2.js';
import songs1 from './songs1.js';
import south1 from './south1.js';
import sports1 from './sports1.js';
import tollywood1 from './tollywood1.js';
import tollywood2 from './tollywood2.js';
import words1 from './words1.js';
export const HAND_FILES: [string, string][] = [
  ['bollywood', bollywood1],
  ['bollywood', bollywood2],
  ['brands', brands1],
  ['culture', culture1],
  ['food', food1],
  ['food', food2],
  ['hollywood', hollywood1],
  ['hollywood', hollywood2],
  ['india', india1],
  ['jobs', jobs1],
  ['kids', kids1],
  ['nature', nature1],
  ['people', people1],
  ['phrases', phrases1],
  ['phrases', phrases2],
  ['places', places1],
  ['places', places2],
  ['songs', songs1],
  ['south', south1],
  ['sports', sports1],
  ['tollywood', tollywood1],
  ['tollywood', tollywood2],
  ['words', words1],
];
