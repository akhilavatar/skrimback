// -----------------------------------------------------------------------------
// Repost/reshare-related constants, centralized so nothing has to hardcode
// these as magic literals — same pattern as src/types/comment.types.ts.
// Kept as its own independent constant (not a re-export of
// CommentContentType/ReactionContentType) even though the three literal
// values are identical, matching this repo's own established convention
// of each phase defining its own content-type constant rather than
// sharing one across unrelated modules.
// -----------------------------------------------------------------------------

export const RESHARE_CONTENT_TYPES = ["pulse_post", "spark", "vibe"] as const;
export type ReshareContentType = (typeof RESHARE_CONTENT_TYPES)[number];
