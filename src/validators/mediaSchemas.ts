// -----------------------------------------------------------------------------
// Input validation for POST /media/presigned-url (src/mediaRegistry.ts).
// Same conventions as every other validator in this repo: a plain zod
// object schema, safeParse'd at the registry layer.
//
// Only surface-shape validation lives here (non-empty strings, bounded
// length) — the deeper business rule (does `path`'s category/userId
// segments actually belong to THIS caller) needs the authenticated
// requester's own userId, which a pure zod schema doesn't have access to;
// that check lives in src/services/s3PresignedUrlService.ts's
// `validateAndAuthorizePath`, same "zod validates shape, the service
// validates the rule that needs request context" split already used
// elsewhere in this repo (e.g. commentsService.ts's reply-threading check).
// -----------------------------------------------------------------------------

import { z } from "zod";

export const presignedUrlRequestSchema = z.object({
  path: z.string().min(1).max(512),
  contentType: z.string().min(1).max(255),
  /** File size in bytes. Needed for book PDFs (BOK-B02) and signed into the upload link. */
  contentLength: z.number().int().positive().max(1024 * 1024 * 1024).optional(),
});

/**
 * Connect real-features pass — GET /media/gif-search. `q` is the search
 * term; `limit` mirrors Giphy's own API param name and is clamped (not
 * strictly rejected) by giphyClient.ts, same "lenient clamp" convention as
 * this repo's other list query schemas.
 */
export const gifSearchQuerySchema = z.object({
  q: z.string().min(1).max(100),
  limit: z.coerce.number().int().positive().optional(),
});

export type PresignedUrlRequestBody = z.infer<typeof presignedUrlRequestSchema>;
export type GifSearchQuery = z.infer<typeof gifSearchQuerySchema>;
