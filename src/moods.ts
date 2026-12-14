/**
 * One mood set for the whole app (Pulse posts, Sparks, Vibes):
 *   funny 😂 · chill 😌 · inspire 🚀 · deep 💭 · hype 🔥 · wild 🌀
 * Choosing a mood is optional (null = no mood; such content still shows
 * under "All"). Older values from previous versions are translated here so
 * every client and every stored row speaks the same language.
 */
export const MOODS = ["funny", "chill", "inspire", "deep", "hype", "wild"] as const;
export type Mood = (typeof MOODS)[number];

const ALIASES: Record<string, Mood | null> = {
  // previous Pulse moods
  unhinged: "wild",
  trending: null, // Trending is now a feed sort, not something you tag a post with
  // previous Spark moods (they were saved as an emoji, sometimes with a word)
  "😂": "funny", "💀": "funny", lol: "funny", dead: "funny",
  "😊": "chill", "🌊": "chill", "✨": "chill", "🥺": "chill", "💫": "chill", "💜": "chill",
  happy: "chill", vibes: "chill", aesthetic: "chill", soft: "chill",
  "😤": "inspire", "💪": "inspire", "🚀": "inspire", motivated: "inspire", grind: "inspire",
  "🔥": "hype", "🤩": "hype", "😍": "hype", fire: "hype", hyped: "hype", obsessed: "hype",
  "🌀": "wild", "💭": "deep", "😌": "chill",
};

/** Turns any incoming/stored mood value into the current set, or null. */
export function normalizeMood(value: string | null | undefined): Mood | null {
  if (value == null) return null;
  const v = String(value).trim().toLowerCase();
  if (!v) return null;
  if ((MOODS as readonly string[]).includes(v)) return v as Mood;
  if (v in ALIASES) return ALIASES[v];
  // The old default label "🔥 Trending" meant "no mood", not Hype.
  if (/\btrending\b/.test(v)) return null;
  // "🔥 Trending", "😊 Happy" … → try the emoji, then the word
  const [first, ...rest] = v.split(/\s+/);
  if (first in ALIASES) return ALIASES[first];
  const word = rest.join(" ");
  if (word in ALIASES) return ALIASES[word];
  if ((MOODS as readonly string[]).includes(word)) return word as Mood;
  return null;
}
