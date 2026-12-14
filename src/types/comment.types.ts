// -----------------------------------------------------------------------------
// Comment-related constants, centralized so nothing has to hardcode these as
// magic literals — same pattern as src/types/reaction.types.ts. Kept as its
// own independent constant (not a re-export of ReactionContentType) even
// though the three literal values are identical, matching this repo's own
// established convention of each phase defining its own content-type
// constant rather than sharing one across unrelated modules (see
// src/contentRegistry.ts's own inline literal union, reactionsService.ts's
// separately-named REACTION_CONTENT_TYPES) — keeps this module decoupled
// from reactionsService.ts, same as commentsService.ts's own doc comment
// explains for its no-FK/content-agnostic design.
// -----------------------------------------------------------------------------

export const COMMENT_CONTENT_TYPES = ["pulse_post", "spark", "vibe"] as const;
export type CommentContentType = (typeof COMMENT_CONTENT_TYPES)[number];
