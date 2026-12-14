// -----------------------------------------------------------------------------
// Reaction-related constants, centralized so nothing has to hardcode these
// as magic literals — see src/services/reactionsService.ts (the reaction
// data layer), src/validators/reactionSchemas.ts (the zod enums), and
// src/contentRegistry.ts's own `contentType` literal-union convention
// (pulse_post/spark/vibe), matched here rather than reinvented.
//
// REACTION_TYPES is confirmed against main-app's `SKRIM_REACTIONS`
// constant (`mockData.ts`) — a fixed, closed list of 8 named reaction
// types, not free-form.
// -----------------------------------------------------------------------------

// Reaction set v3 (Nov 2026): Pulse ⚡, Blaze 🔥, Lovii 💗, Giggles 😂,
// OMG 🤯, Feels 😢, Mad 😤, Clap 👏, Nope 🙅 — one emoji each.
export const REACTION_TYPES = ["pulse", "blaze", "lovii", "giggles", "omg", "feels", "mad", "clap", "nope"] as const;
export type ReactionType = (typeof REACTION_TYPES)[number];

/** Matches src/contentRegistry.ts's own `contentType` literal union — the three Phase 0b content tables a reaction can target. */
export const REACTION_CONTENT_TYPES = ["pulse_post", "spark", "vibe"] as const;
export type ReactionContentType = (typeof REACTION_CONTENT_TYPES)[number];
