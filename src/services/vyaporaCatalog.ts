// -----------------------------------------------------------------------------
// src/services/vyaporaCatalog.ts — fixed lists for Orbit → Vyapora.
// Served to the app by GET /vyapora/catalog so screens and server always agree.
// -----------------------------------------------------------------------------

// Categories moved to the database (shared catalogue in 13 languages):
// see vyaporaTaxonomy.ts and migration 1739300000000_vyapora-categories.

export const VYAPORA_UNITS: { id: string; label: string }[] = [
  { id: "kg", label: "kg" },
  { id: "quintal", label: "quintal" },
  { id: "tonne", label: "tonne" },
  { id: "litre", label: "litre" },
  { id: "piece", label: "piece" },
  { id: "dozen", label: "dozen" },
  { id: "bag", label: "bag" },
  { id: "box", label: "box" },
  { id: "metre", label: "metre" },
  { id: "animal", label: "animal" },
  { id: "hour", label: "hour" },
  { id: "day", label: "day" },
  { id: "acre", label: "acre" },
  { id: "job", label: "job" },
];

export const SELLER_TYPES: { id: string; label: string }[] = [
  { id: "farmer", label: "Farmer" },
  { id: "artisan", label: "Artisan / maker" },
  { id: "shop", label: "Shop / retailer" },
  { id: "wholesaler", label: "Wholesaler / distributor" },
  { id: "manufacturer", label: "Manufacturer" },
  { id: "service", label: "Service provider" },
];

export const REPORT_REASONS = ["fake_listing", "wrong_price", "banned_item", "scam", "rude", "other"] as const;

/**
 * Items that may not be sold on Vyapora. Matched as whole words in the title,
 * description and requirement text. Kept short and clear; the team can add more.
 */
export const BANNED_WORDS = [
  "ganja", "marijuana", "cannabis", "charas", "afeem", "opium", "heroin", "cocaine", "smack", "mdma",
  "gun", "pistol", "revolver", "ammunition", "explosive", "dynamite", "bomb",
  "ivory", "tiger skin", "leopard skin", "deer skin", "rhino horn", "tortoise", "turtle", "pangolin", "parrot", "peacock", "elephant tusk", "snake skin",
  "liquor", "arrack", "sarai", "hooch", "country liquor",
  "fake currency", "fake notes", "kidney for sale", "human organ",
];

/** Returns the first banned word found, or null. */
export function findBannedWord(...texts: string[]): string | null {
  const hay = texts.join(" ").toLowerCase();
  for (const w of BANNED_WORDS) {
    const re = new RegExp(`(^|[^a-z])${w.replace(/\s+/g, "\\s+")}s?([^a-z]|$)`, "i");
    if (re.test(hay)) return w;
  }
  return null;
}

export const UNIT_IDS = new Set(VYAPORA_UNITS.map((u) => u.id));
export const SELLER_TYPE_IDS = new Set(SELLER_TYPES.map((s) => s.id));

/** Shown on every enquiry / quote screen — Vyapora never holds money. */
export const SAFETY_TIPS = [
  "Vyapora doesn't handle payments. Pay the seller directly — UPI or cash.",
  "Don't pay a big advance to someone you haven't met or checked.",
  "See the goods (or a video call) before paying for large orders.",
  "Agree on quantity, quality, price and delivery in the chat first.",
  "Report anyone who asks for OTPs, bank PINs or seems fake.",
];

/** A listing is hidden for review once this many different people report it. */
export const AUTO_HIDE_REPORTS = 3;
