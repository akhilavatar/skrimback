// COPY of the phone app's src/lib/truthdare/challenges.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Truth or Dare rooms.
/** Data for the solo dare challenges (words to unscramble, emoji groups for odd-one-out and memory, look-alike pairs for spot). */
export const WORDS = `APPLE MANGO TIGER CHAIR PIZZA LEMON TRAIN CLOUD RIVER SMILE BREAD PLANT MOUSE HOUSE TOWEL
CANDLE BUTTER PEPPER GARDEN ORANGE PENCIL ROCKET SUMMER WINTER TICKET JACKET MONKEY RABBIT PILLOW BOTTLE
DOCTOR FLOWER CAMERA WINDOW BRIDGE FOREST ISLAND PLANET CRICKET MONSOON HOLIDAY PICTURE KITCHEN RAINBOW
BALLOON CHICKEN PUMPKIN BICYCLE TEACHER LIBRARY DIAMOND BLANKET MORNING VILLAGE BIRYANI SAMOSA CHUTNEY
TEMPLE MARKET POCKET SCHOOL COFFEE SPOON HONEY TRUCK PIANO GUITAR DRAGON PIRATE CASTLE MIRROR JUNGLE
LADDER CARPET BASKET HAMMER RIBBON MAGNET PEACOCK ELEPHANT UMBRELLA DINOSAUR SANDWICH NOTEBOOK FESTIVAL
MOUNTAIN PAINTING BIRTHDAY FOOTBALL SUNSHINE STARFISH TOOTHBRUSH WATERMELON BUTTERFLY CHOCOLATE`.split(/\s+/).filter(Boolean);

/** Emoji groups: odd-one-out takes 3 from one group and 1 from another. */
export const GROUPS: string[][] = [
  ['🍎', '🍌', '🍇', '🍓', '🍍', '🥭', '🍉', '🍒'],
  ['🐶', '🐱', '🐭', '🐰', '🦊', '🐻', '🐼', '🐯'],
  ['🚗', '🚕', '🚌', '🚑', '🚒', '🚜', '🛺', '🚲'],
  ['⚽', '🏀', '🏈', '⚾', '🎾', '🏐', '🏏', '🏓'],
  ['🌹', '🌻', '🌷', '🌸', '🌺', '🌼', '💐', '🪷'],
  ['🎸', '🎹', '🎺', '🎻', '🥁', '🎷', '🪕', '🎤'],
  ['☀️', '🌙', '⭐', '☁️', '🌈', '⚡', '❄️', '🌧️'],
  ['🍕', '🍔', '🍟', '🌭', '🥪', '🌮', '🍜', '🍛'],
  ['👕', '👖', '🧣', '🧤', '🧥', '🧦', '👗', '🥻'],
  ['✏️', '📏', '✂️', '📎', '📌', '🖍️', '📐', '📚'],
];
/** All emojis used by memory challenges. */
export const MEMORY_EMOJIS = GROUPS.flat();

/**
 * Look-alike emoji pairs for Spot the odd one: harder grids fill with one and
 * hide the other. Plain single-codepoint emojis only, so each cell is one glyph.
 */
export const SPOT_PAIRS: [string, string][] = [
  ['😀', '😃'], ['😆', '😄'], ['🙂', '🙃'], ['😺', '😸'], ['🐶', '🐺'], ['🐱', '🐯'],
  ['🐭', '🐹'], ['🐮', '🐷'], ['🍏', '🍐'], ['🍎', '🍅'], ['🔵', '🟣'], ['🟠', '🟡'],
  ['💙', '💜'], ['🌲', '🌳'], ['🚗', '🚙'], ['🕐', '🕑'], ['🌑', '🌚'], ['🐢', '🐊'],
];
