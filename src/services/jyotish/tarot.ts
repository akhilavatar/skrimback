// -----------------------------------------------------------------------------
// Jyotish Mitra round 14 — Tarot, for reflection.
//
// 78 cards (22 Major Arcana, 56 Minor in four suits). A draw is shuffled on
// the server with a cryptographic random source; each card can come upright
// or reversed. Meanings are the astrologer's texts (tarot.<card>.upright /
// .reversed). Shown as a reflection aid, not a prediction.
// -----------------------------------------------------------------------------
import { randomInt } from "node:crypto";
import { registerCatalogEntries } from "./textCatalog.js";

const MAJOR = [
  "The Fool", "The Magician", "The High Priestess", "The Empress", "The Emperor", "The Hierophant", "The Lovers", "The Chariot",
  "Strength", "The Hermit", "Wheel of Fortune", "Justice", "The Hanged Man", "Death", "Temperance", "The Devil", "The Tower",
  "The Star", "The Moon", "The Sun", "Judgement", "The World",
];
const RANKS = ["Ace", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Page", "Knight", "Queen", "King"];
const SUITS = ["Wands", "Cups", "Swords", "Pentacles"];

export const TAROT_CARDS: Array<{ id: string; name: string }> = [
  ...MAJOR.map((name, i) => ({ id: `major_${i}`, name })),
  ...SUITS.flatMap((s) => RANKS.map((r, i) => ({ id: `${s.toLowerCase()}_${i + 1}`, name: `${r} of ${s}` }))),
];

export const SPREADS: Record<string, string[]> = {
  one: ["Your card"],
  three: ["Past", "Present", "Future"],
  choice: ["Option one", "Option two", "Advice"],
  five: ["Now", "Challenge", "Root", "Advice", "Likely outcome"],
};

registerCatalogEntries({ id: "tarot", label: "Tarot" }, [
  { key: "tarot.intro", label: "How to use Tarot here", hasTone: false },
  ...TAROT_CARDS.flatMap((c) => [
    { key: `tarot.${c.id}.upright`, label: `${c.name} (upright)`, hasTone: false },
    { key: `tarot.${c.id}.reversed`, label: `${c.name} (reversed)`, hasTone: false },
  ]),
]);

export interface TarotDraw {
  spread: string;
  cards: Array<{ position: string; id: string; name: string; reversed: boolean; key: string }>;
}

export function drawTarot(spread: string, rand: (max: number) => number = randomInt): TarotDraw | null {
  const positions = SPREADS[spread];
  if (!positions) return null;
  const deck = TAROT_CARDS.map((c) => c);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return {
    spread,
    cards: positions.map((position, i) => {
      const reversed = rand(2) === 1;
      const c = deck[i];
      return { position, id: c.id, name: c.name, reversed, key: `tarot.${c.id}.${reversed ? "reversed" : "upright"}` };
    }),
  };
}
