// -----------------------------------------------------------------------------
// Input validation for the saved items (bookmarks) REST routes
// (src/savedItemsRegistry.ts). Same conventions as
// src/validators/contentSchemas.ts/repostSchemas.ts: plain zod object
// schemas, safeParse, uuid-regex content ids.
// -----------------------------------------------------------------------------

import { z } from "zod";
import { RESHARE_CONTENT_TYPES } from "../types/repost.types.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `contentType` is OPTIONAL — main-app's real `savedStore.ts`
 * (`savePost(postId, postObj?)`) never actually sends one on the wire
 * (confirmed by reading that file before writing this schema, not
 * assumed); only `postId` and an untrusted, unvalidated `postObj` are
 * sent. When absent, src/savedItemsRegistry.ts resolves the real content
 * type itself by probing pulse_posts/sparks/vibes (same
 * resolveContentAuthor-style polymorphic lookup contentRegistry.ts/
 * repostsRegistry.ts already use elsewhere in this repo) — accepted here
 * as an optional field purely for forward compatibility, in case a future
 * client build starts sending it.
 *
 * `postObj` is accepted but deliberately untyped/unused — the real
 * content already lives in pulse_posts/sparks/vibes (Phase 0b), so this
 * server hydrates from there on read instead of trusting a client-
 * supplied blob (see savedItemsService.ts's module doc comment).
 */
export const saveItemSchema = z.object({
  postId: z.string().regex(UUID_RE, "postId must be a valid uuid"),
  contentType: z.enum(RESHARE_CONTENT_TYPES).optional(),
  postObj: z.unknown().optional(),
  /** Improvements round 6 (PUL-P-I08): the save folder; "" = no folder. Saving again moves it. */
  collection: z.string().trim().max(40).optional(),
});

/** PUL-P-I08: move an already-saved item into another folder ("" = none). */
export const moveSavedItemSchema = z.object({
  postId: z.string().regex(UUID_RE, "postId must be a valid uuid"),
  collection: z.string().trim().max(40),
});

/** Matches savedStore.ts's real `unsavePost(postId)` call shape exactly — {postId} only, no contentType. */
export const unsaveItemSchema = z.object({
  postId: z.string().regex(UUID_RE, "postId must be a valid uuid"),
});

export type SaveItemBody = z.infer<typeof saveItemSchema>;
export type UnsaveItemBody = z.infer<typeof unsaveItemSchema>;
