// -----------------------------------------------------------------------------
// Input validation for the creator-ratings REST routes
// (src/creatorRatingsRegistry.ts). Same conventions as src/validators/
// userProfileSchemas.ts / groupChatSchemas.ts: plain zod object schemas,
// `safeParse`, regex-constrained ids.
// -----------------------------------------------------------------------------

import { z } from "zod";

const USER_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

export const ratingUserIdParamSchema = z.object({
  userId: z.string().regex(USER_ID_RE, "userId contains invalid characters or is too long"),
});

/** 1-5 stars, matching creator_ratings' real rating CHECK constraint (migration 1734800000000). */
export const submitRatingSchema = z.object({
  rating: z.number().int().min(1, "rating must be between 1 and 5").max(5, "rating must be between 1 and 5"),
});

export type RatingUserIdParam = z.infer<typeof ratingUserIdParamSchema>;
export type SubmitRatingInput = z.infer<typeof submitRatingSchema>;
