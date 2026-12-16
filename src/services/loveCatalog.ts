// -----------------------------------------------------------------------------
// src/services/loveCatalog.ts — the fixed question sets for Orbit → Love mode.
// Served to the app by GET /love/catalog so the screens and the scoring always
// use the same list. Wording avoids sensitive inferences: faith and money are
// optional, and there is deliberately NO caste question (and none may be added).
// -----------------------------------------------------------------------------

export type CompatDimension = "values" | "goals" | "personality" | "lifestyle" | "communication";

export interface CompatQuestion {
  id: string;
  dimension: CompatDimension;
  text: string;
  /** Options in order. For `ordinal` questions, neighbouring options count as "close". */
  options: { id: string; label: string; reason?: string }[];
  ordinal: boolean;
  /** Optional + private (shown with a "skip" hint). */
  sensitive?: boolean;
  /** Short topic name used in "Different views on: …". */
  topic: string;
}

/** Starting weights from the concept doc (a design guess, not science — shown as such). Interests are scored from shared interests. */
export const COMPAT_WEIGHTS: Record<CompatDimension | "interests", number> = {
  values: 25,
  goals: 20,
  personality: 20,
  lifestyle: 15,
  communication: 10,
  interests: 10,
};

export const COMPAT_QUESTIONS: CompatQuestion[] = [
  { id: "v_faith", dimension: "values", topic: "faith", sensitive: true, ordinal: true, text: "How important is faith or spirituality in your life?", options: [
    { id: "very", label: "Very important", reason: "Faith matters a lot to you both" },
    { id: "somewhat", label: "Somewhat", reason: "You both keep some faith in your life" },
    { id: "little", label: "Not much" },
    { id: "none", label: "Not at all", reason: "Faith isn't central for either of you" },
  ] },
  { id: "v_priority", dimension: "values", topic: "life priorities", ordinal: false, text: "What matters most to you right now?", options: [
    { id: "family", label: "Family", reason: "You both put family first" },
    { id: "career", label: "Career", reason: "You're both focused on your careers" },
    { id: "adventure", label: "Adventure & experiences", reason: "You both want adventure" },
    { id: "community", label: "Giving back", reason: "You both care about giving back" },
  ] },
  { id: "v_tradition", dimension: "values", topic: "traditions", ordinal: true, text: "How do you feel about traditions?", options: [
    { id: "keep_most", label: "I keep most of them", reason: "You both value traditions" },
    { id: "keep_some", label: "I keep some", reason: "You both keep some traditions" },
    { id: "own_way", label: "I make my own", reason: "You both like doing things your own way" },
  ] },
  { id: "g_looking", dimension: "goals", topic: "what you're looking for", ordinal: true, text: "A year from now, where would you like this to be?", options: [
    // Low round 7 (ORB-B27): worded apart from the profile's "Looking for" chips.
    { id: "marriage", label: "Married or about to be", reason: "You're both looking for marriage" },
    { id: "long_term", label: "In a steady relationship", reason: "You both want something long-term" },
    { id: "see", label: "Still getting to know each other", reason: "You're both open to seeing where it goes" },
    { id: "friends", label: "Good friends, the rest can wait", reason: "You both want to start as friends" },
  ] },
  { id: "g_kids", dimension: "goals", topic: "children", ordinal: false, text: "Do you want children someday?", options: [
    { id: "yes", label: "Yes", reason: "You both want children" },
    { id: "maybe", label: "Maybe", reason: "You're both open about children" },
    { id: "no", label: "No", reason: "Neither of you wants children" },
    { id: "have_more", label: "I have kids and want more", reason: "You both have kids and want more" },
    { id: "have_done", label: "I have kids, no more", reason: "You both have kids and are done" },
  ] },
  { id: "g_where", dimension: "goals", topic: "where to live", ordinal: false, text: "Where do you see yourself in 5 years?", options: [
    { id: "same_city", label: "In my city", reason: "You both want to stay in your city" },
    { id: "other_city", label: "Another city in India", reason: "You're both open to moving within India" },
    { id: "abroad", label: "Abroad", reason: "You both see yourselves abroad" },
    { id: "open", label: "Open to anything", reason: "You're both flexible about where to live" },
  ] },
  { id: "p_social", dimension: "personality", topic: "social energy", ordinal: true, text: "You'd describe yourself as…", options: [
    { id: "outgoing", label: "Very outgoing", reason: "You're both outgoing" },
    { id: "both", label: "A bit of both", reason: "You're both a mix of social and quiet" },
    { id: "quiet", label: "Quiet", reason: "You both like quiet" },
  ] },
  { id: "p_weekend", dimension: "personality", topic: "weekends", ordinal: false, text: "Your ideal weekend?", options: [
    { id: "party", label: "A big night out", reason: "You both love a big night out" },
    { id: "small_group", label: "A few close friends", reason: "You both prefer small groups" },
    { id: "home", label: "Quiet at home", reason: "You both enjoy quiet weekends at home" },
    { id: "outdoors", label: "Outdoors", reason: "You both love the outdoors" },
  ] },
  { id: "p_plans", dimension: "personality", topic: "plans changing", ordinal: true, text: "When plans change last minute, you…", options: [
    { id: "flow", label: "Go with the flow", reason: "You're both easy-going about plans" },
    { id: "adjust", label: "Adjust after a moment" },
    { id: "stick", label: "Prefer to stick to the plan", reason: "You both like a plan" },
  ] },
  { id: "l_food", dimension: "lifestyle", topic: "food", ordinal: false, text: "What do you eat?", options: [
    { id: "veg", label: "Vegetarian", reason: "You're both vegetarian" },
    { id: "egg", label: "Eggetarian", reason: "You're both eggetarian" },
    { id: "nonveg", label: "Non-vegetarian", reason: "You both eat non-veg" },
    { id: "vegan", label: "Vegan", reason: "You're both vegan" },
  ] },
  { id: "l_drink", dimension: "lifestyle", topic: "drinking", ordinal: true, text: "Do you drink?", options: [
    { id: "never", label: "Never", reason: "Neither of you drinks" },
    { id: "social", label: "Socially", reason: "You both drink socially" },
    { id: "regular", label: "Regularly" },
  ] },
  { id: "l_smoke", dimension: "lifestyle", topic: "smoking", ordinal: true, text: "Do you smoke?", options: [
    { id: "never", label: "Never", reason: "Neither of you smokes" },
    { id: "sometimes", label: "Sometimes" },
    { id: "regular", label: "Regularly" },
  ] },
  { id: "l_clock", dimension: "lifestyle", topic: "daily rhythm", ordinal: true, text: "Early bird or night owl?", options: [
    { id: "early", label: "Early bird", reason: "You're both early birds" },
    { id: "between", label: "Somewhere in between" },
    { id: "night", label: "Night owl", reason: "You're both night owls" },
  ] },
  { id: "l_money", dimension: "lifestyle", topic: "money", sensitive: true, ordinal: true, text: "With money, you are…", options: [
    { id: "saver", label: "A saver", reason: "You're both savers" },
    { id: "balanced", label: "Balanced", reason: "You both keep money balanced" },
    { id: "spender", label: "A spender" },
  ] },
  { id: "c_texting", dimension: "communication", topic: "texting", ordinal: true, text: "How much do you like to text?", options: [
    { id: "all_day", label: "All day", reason: "You both love texting all day" },
    { id: "few", label: "A few times a day", reason: "You both text a few times a day" },
    { id: "once", label: "Once a day" },
    { id: "rarely", label: "Rarely — I'd rather call or meet", reason: "You both prefer calls or meeting" },
  ] },
  { id: "c_conflict", dimension: "communication", topic: "disagreements", ordinal: false, text: "After a disagreement, you prefer to…", options: [
    { id: "talk_now", label: "Talk it out right away", reason: "You both talk things out right away" },
    { id: "cool_down", label: "Take time, then talk", reason: "You both like time to cool down first" },
    { id: "let_go", label: "Let it go", reason: "You both like to let things go" },
  ] },
];

/** Vibe Check: quick "this or that" picks — fun, not a test. */
export const VIBE_PICKS: { id: string; a: string; b: string }[] = [
  { id: "chai_coffee", a: "Chai ☕", b: "Coffee" },
  { id: "mount_beach", a: "Mountains 🏔️", b: "Beach 🏖️" },
  { id: "biryani_pizza", a: "Biryani", b: "Pizza 🍕" },
  { id: "text_call", a: "Text", b: "Call" },
  { id: "movie_out", a: "Movie night in", b: "Night out" },
  { id: "dogs_cats", a: "Dogs 🐶", b: "Cats 🐱" },
  { id: "plan_wing", a: "Plan every trip", b: "Wing it" },
  { id: "sunrise_sunset", a: "Sunrise", b: "Sunset 🌅" },
  { id: "bolly_holly", a: "Bollywood", b: "Hollywood" },
  { id: "walk_drive", a: "Morning walks", b: "Late-night drives" },
  { id: "books_shows", a: "Books 📚", b: "Shows 📺" },
  { id: "sweet_spicy", a: "Sweet", b: "Spicy 🌶️" },
];

export const LOVE_PROMPTS: { id: string; text: string }[] = [
  { id: "perfect_sunday", text: "A perfect Sunday for me is…" },
  { id: "weirdly_good", text: "I'm weirdly good at…" },
  { id: "win_me_over", text: "The way to win me over is…" },
  { id: "green_flags", text: "Green flags I look for…" },
  { id: "simple_pleasures", text: "My simple pleasures…" },
  { id: "get_along", text: "We'll get along if…" },
  { id: "two_truths", text: "Two truths and a lie…" },
  { id: "travel_story", text: "My best travel story…" },
  { id: "comfort_food", text: "My comfort food is…" },
  { id: "first_date", text: "My idea of a great first date…" },
  { id: "currently", text: "These days I'm into…" },
  { id: "dealbreaker", text: "A small dealbreaker for me…" },
];

export const INTENTS: { id: string; label: string }[] = [
  { id: "marriage", label: "Marriage" },
  { id: "long_term", label: "Long-term relationship" },
  { id: "see", label: "Seeing where it goes" },
  { id: "friends", label: "New friends first" },
];

/** The Experiment. */
export const EXPERIMENT_MIND: CompatQuestion[] = [
  { id: "x_partner", dimension: "values", topic: "partner", ordinal: false, text: "In a partner, what matters more?", options: [
    { id: "kind", label: "Kindness" }, { id: "ambition", label: "Ambition" }, { id: "humour", label: "Humour" }, { id: "loyal", label: "Loyalty" },
  ] },
  { id: "x_love", dimension: "values", topic: "love", ordinal: false, text: "Love is mostly…", options: [
    { id: "choice", label: "A choice you make every day" }, { id: "feeling", label: "A feeling you can't control" }, { id: "both", label: "A bit of both" },
  ] },
  { id: "x_home", dimension: "goals", topic: "home", ordinal: false, text: "Home is…", options: [
    { id: "people", label: "The people" }, { id: "place", label: "A place" }, { id: "anywhere", label: "Anywhere with good vibes" },
  ] },
];

export const EXPERIMENT_SPARK: { id: string; text: string }[] = [
  { id: "s_date", text: "Describe your dream first date in five words." },
  { id: "s_song", text: "A song that matches your mood today?" },
  { id: "s_smile", text: "Something that made you smile this week?" },
];

/** Connection game: pick yours, then guess theirs. */
export const EXPERIMENT_GAME = VIBE_PICKS.slice(0, 5);

export const COMPAT_QUESTION_BY_ID = new Map(COMPAT_QUESTIONS.map((q) => [q.id, q]));
export const VIBE_PICK_IDS = new Set(VIBE_PICKS.map((p) => p.id));
export const PROMPT_BY_ID = new Map(LOVE_PROMPTS.map((p) => [p.id, p]));
export const INTENT_IDS = new Set(INTENTS.map((i) => i.id));
