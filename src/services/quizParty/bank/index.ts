// COPY of the phone app's src/lib/quiz/bank/index.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Quiz Battle rooms.
/** Every hand-written question file (one string per file; the category is the file name without its number). */
import cinema1 from './cinema1.js';
import cinema2 from './cinema2.js';
import cinema3 from './cinema3.js';
import cinema4 from './cinema4.js';
import culture1 from './culture1.js';
import culture2 from './culture2.js';
import english1 from './english1.js';
import food1 from './food1.js';
import food2 from './food2.js';
import geography1 from './geography1.js';
import geography2 from './geography2.js';
import gk1 from './gk1.js';
import gk2 from './gk2.js';
import gk3 from './gk3.js';
import history1 from './history1.js';
import history2 from './history2.js';
import history3 from './history3.js';
import india1 from './india1.js';
import legacy from './legacy.js';
import music1 from './music1.js';
import music2 from './music2.js';
import myth1 from './myth1.js';
import nature1 from './nature1.js';
import science1 from './science1.js';
import science2 from './science2.js';
import science3 from './science3.js';
import sports1 from './sports1.js';
import sports2 from './sports2.js';
import sports3 from './sports3.js';
import tech1 from './tech1.js';
import tech2 from './tech2.js';
import world1 from './world1.js';
import world2 from './world2.js';

export const HAND_FILES: [string, string][] = [
  ['cinema', cinema1],
  ['cinema', cinema2],
  ['cinema', cinema3],
  ['cinema', cinema4],
  ['culture', culture1],
  ['culture', culture2],
  ['english', english1],
  ['food', food1],
  ['food', food2],
  ['geography', geography1],
  ['geography', geography2],
  ['gk', gk1],
  ['gk', gk2],
  ['gk', gk3],
  ['history', history1],
  ['history', history2],
  ['history', history3],
  ['india', india1],
  ['gk', legacy],
  ['music', music1],
  ['music', music2],
  ['myth', myth1],
  ['nature', nature1],
  ['science', science1],
  ['science', science2],
  ['science', science3],
  ['sports', sports1],
  ['sports', sports2],
  ['sports', sports3],
  ['tech', tech1],
  ['tech', tech2],
  ['world', world1],
  ['world', world2],
];
