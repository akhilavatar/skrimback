// -----------------------------------------------------------------------------
// Input validation for Phase 0b Part 1's content-persistence REST routes
// (src/contentRegistry.ts: pulse posts, sparks, vibes). Same conventions
// as src/validators/worldPostsSchemas.ts/notificationSchemas.ts: plain zod
// object schemas, safeParse, bounded string lengths, lenient limit/offset.
// -----------------------------------------------------------------------------

import { z } from "zod";
import { RESHARE_CONTENT_TYPES } from "../types/repost.types.js";
import { REACTION_CONTENT_TYPES } from "../types/reaction.types.js";
import { normalizeMood } from "../moods.js";
import { config } from "../config.js";
import { extractS3KeyFromUrl } from "../services/s3Client.js";

/** Low round 6 (VIB-B12): a Vibe's media must be an https link to our own uploads (when uploads are set up). */
const vibeMediaLink = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^https:\/\//i, "Media must be an https link.")
  .refine((u) => !config.s3 || extractS3KeyFromUrl(u) !== null, "Upload the file from the app.");

/** A mood on new content: translated to the current set; unknown → no mood. */
const moodInputSchema = z
  .string()
  .max(64)
  .optional()
  .transform((v) => normalizeMood(v) ?? undefined);

/** A mood filter: old names still work ("unhinged" → wild); "trending" means no mood filter. */
const moodFilterSchema = z
  .string()
  .trim()
  .max(64)
  .optional()
  .transform((v) => {
    if (!v) return undefined;
    const m = normalizeMood(v);
    if (m) return m;
    return v.toLowerCase() === "trending" ? undefined : v.toLowerCase();
  });

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Creator Dashboard, Part 1 — POST /content/:contentType/:contentId/view.
 * `contentType` validated against the 3 known literal values, same as
 * reactionSchemas.ts's reactionParamsSchema (REACTION_CONTENT_TYPES is the
 * canonical set matching src/contentRegistry.ts's own contentType literal
 * union).
 */
export const contentViewParamsSchema = z.object({
  contentType: z.enum(REACTION_CONTENT_TYPES),
  contentId: z.string().regex(UUID_RE, "contentId must be a valid uuid"),
});

/**
 * Phase 3 (Reshare), mechanism #2 — resharing a Pulse post/Spark/Vibe AS a
 * new Spark or Vibe. Spread into createSparkSchema/createVibeSchema below,
 * NOT createPulsePostSchema — a Pulse post is never a reshare target for
 * this mechanism (see migration 1733900000000_reshare-from-columns.cjs's
 * doc comment). Both fields, if present, must be present together — a
 * lone `resharedFromContentId` with no type (or vice versa) is meaningless
 * and rejected rather than silently accepted as a partial reshare.
 */
const reshareFromFieldsSchema = z.object({
  resharedFromContentType: z.enum(RESHARE_CONTENT_TYPES).optional(),
  resharedFromContentId: z.string().regex(UUID_RE, "resharedFromContentId must be a valid uuid").optional(),
});

function reshareFromFieldsAreConsistent(v: { resharedFromContentType?: unknown; resharedFromContentId?: unknown }): boolean {
  return Boolean(v.resharedFromContentType) === Boolean(v.resharedFromContentId);
}

const RESHARE_FROM_CONSISTENCY_ISSUE = {
  message: "resharedFromContentType and resharedFromContentId must both be present, or both absent.",
  path: ["resharedFromContentId"],
};

export const contentIdParamSchema = z.object({
  id: z.string().regex(UUID_RE, "id must be a valid uuid"),
});

const MAX_AUTHOR_IDS = 200;

/**
 * Real "Following" tab filtering (GET /posts, /sparks, /vibes) — the
 * client fetches the caller's following list via Phase 1's
 * GET /users/:userId/following, then passes those userIds here so the
 * feed only returns posts/sparks/vibes authored by someone the caller
 * follows. Comma-separated on the wire (a plain query-string list, not a
 * repeated `?authorIds=a&authorIds=b` param — simpler for a client to
 * build from a plain string array via `.join(",")`), parsed here into a
 * real array. Same "clamp, don't strictly reject" lenient posture this
 * file's own `limit`/`offset` fields already use for abuse prevention —
 * an oversized list is silently truncated to the cap rather than
 * rejected outright, since a client sending too many ids is far more
 * likely to be an honest bug (e.g. an unbounded following list) than an
 * attack, and a truncated-but-working feed is more useful than a hard
 * 400.
 */
const authorIdsQuerySchema = z
  .string()
  .max(8000)
  .optional()
  .transform((raw) => {
    if (!raw) return undefined;
    const ids = raw
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    return ids.length > 0 ? ids.slice(0, MAX_AUTHOR_IDS) : undefined;
  });

/**
 * `limit`/`offset` are lenient-clamped by each service's own list
 * function, not strictly rejected here — same posture as
 * notificationSchemas.ts's listNotificationsQuerySchema. `authorIds` — see
 * authorIdsQuerySchema's own doc comment above.
 */
export const listContentQuerySchema = z.object({
  limit: z.coerce.number().int().nonnegative().optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
  authorIds: authorIdsQuerySchema,
  /** Pulse feed mood tab (e.g. "funny"); exact match on the post's mood. Ignored by lists without moods. */
  mood: moodFilterSchema,
  /** "trending" = ranked by recent reactions and comments (newest first otherwise). */
  sort: z.enum(["latest", "trending"]).optional(),
  /** Vibes "Orbit": only creators whose profile city matches yours. */
  near: z.enum(["city"]).optional(),
  /** Hashtag page: posts containing this #tag (letters, digits, underscore). */
  // Medium round 4 (PUL-B40): \p{M} keeps vowel signs (Hindi, Telugu, ...).
  hashtag: z.string().trim().regex(/^#?[\p{L}\p{M}\p{N}_]{1,64}$/u, "That isn't a valid hashtag.").optional(),
  /** Profile "Tagged" tab: posts this person was tagged in. Pulse posts only. */
  taggedUserId: z.string().trim().regex(/^[A-Za-z0-9_.:@-]{1,128}$/).optional(),
  /** Feed Preferences → Regional Content Boost ("1" = recent posts from your city first). Pulse posts only. */
  regionalBoost: z.enum(["0", "1"]).transform((v) => v === "1").optional(),
  /** Improvements round 8 (SET-I18): For You with only people you follow (and you). Pulse posts only. */
  followingOnly: z.enum(["0", "1"]).transform((v) => v === "1").optional(),
  /** Improvements round 8 (SET-I18): moods to see less of, comma-separated ("funny,deep"). Ignored when a mood tab is chosen. */
  lessMoods: z
    .string()
    .trim()
    .max(200)
    .regex(/^[a-z_,-]*$/i, "That isn't a valid mood list.")
    .transform((v) => Array.from(new Set(v.split(",").map((m) => m.trim().toLowerCase()).filter(Boolean))).slice(0, 10))
    .optional(),
});

// -----------------------------------------------------------------------------
// Pulse posts — POST /posts
// -----------------------------------------------------------------------------

/** A Pulse's music: an https song link plus the part of it to play. */
export const pulseMusicSchema = z.object({
  url: z.string().url().max(2048).refine((u) => u.startsWith("https://"), "music.url must be an https link"),
  title: z.string().trim().min(1).max(200),
  startMs: z.number().int().min(0).max(24 * 60 * 60 * 1000).optional(),
  durationS: z.number().int().min(1).max(600).optional(),
});

/** Article covers: one of the SkrimChat colour themes, or a photo. */
export const ARTICLE_COVER_THEMES = ["sunset", "ocean", "neon", "forest", "dawn", "midnight"] as const;
export const articleCoverSchema = z
  .object({
    theme: z.enum(ARTICLE_COVER_THEMES).optional(),
    imageUrl: z.string().url().max(2048).refine((u) => u.startsWith("https://"), "cover.imageUrl must be an https link").optional(),
  })
  .refine((c) => !!c.theme || !!c.imageUrl, "A cover needs a theme or an imageUrl");

const httpsUrl = (max: number) =>
  z.string().url().max(max).refine((u) => u.startsWith("https://"), "Links must start with https://");

/** Improvements round 6 (PUL-P-I05): the link card shown under a post. */
export const pulseLinkPreviewSchema = z
  .object({
    url: httpsUrl(2048),
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(400).optional(),
    siteName: z.string().trim().max(100).optional(),
    imageUrl: httpsUrl(2048).optional(),
  })
  .strict();

/** Max length of an article's body (normal posts stay at 4000). */
export const ARTICLE_MAX_CHARS = 20000;

/** 3D round S1: ids of the built-in 3D stickers (the app draws them; keep in step with skrimfront lib/three/stickerList.ts). */
export const SPARK_3D_STICKERS = [
  "diya", "kite", "chai", "marigold", "rangoli", "cricket", "auto", "firework", "heart", "crown", "coin", "popper",
] as const;
/** 3D round S1/S2/S3: frame styles (Sparks and Pulse posts share the list). */
export const SPARK_3D_FRAMES = ["neon", "gold", "festival", "polaroid"] as const;

export const createPulsePostSchema = z
  .object({
    caption: z.string().max(ARTICLE_MAX_CHARS).optional(),
    /** "article" = a Write Article post (needs a title); default "post". */
    kind: z.enum(["post", "article"]).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    cover: articleCoverSchema.optional(),
    /** Articles: add as the next chapter of one of your books. */
    bookId: z.string().uuid().optional(),
    mediaUrl: z.string().max(4096).optional(),
    mediaKind: z.enum(["image", "video"]).optional(),
    audioContext: z.string().max(200).optional(),
    mood: moodInputSchema,
    /** Background colour of a coloured text post, e.g. "#3B82F6". */
    bgColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/, "bgColor must be a hex colour like #3B82F6").optional(),
    /** Song played with the post (text, image or video). */
    music: pulseMusicSchema.optional(),
    /** Video posts: silence the video's own sound (usually because `music` replaces it). */
    muteOriginal: z.boolean().optional(),
    /** Schedule: the post goes live at this time (up to a year ahead). */
    scheduledFor: z.string().datetime({ offset: true }).optional(),
    /** Time Capsule: everyone else sees it sealed until this time (up to 5 years ahead). */
    unlockAt: z.string().datetime({ offset: true }).optional(),
    /** Poll options, 2–6 (the caption is the question). */
    pollOptions: z.array(z.string().trim().min(1).max(100)).min(2).max(6).optional(),
    /** People tagged "with" in the post. */
    taggedUserIds: z.array(z.string().min(1).max(128)).max(20).optional(),
    /** Improvements round 6 (PUL-P-I06): a short description of the photo for screen readers. */
    mediaAlt: z.string().max(500).optional(),
    /** PUL-P-I05: the link card the author kept (they can remove it before posting). */
    linkPreview: pulseLinkPreviewSchema.optional(),
    /** 3D round S3: a frame with depth around a photo post (ignored for other posts). */
    frame3d: z.enum(SPARK_3D_FRAMES).optional(),
  })
  .refine((v) => !v.scheduledFor || (Date.parse(v.scheduledFor) > Date.now() + 30_000 && Date.parse(v.scheduledFor) < Date.now() + 366 * 86_400_000), {
    message: "scheduledFor must be in the future (at most a year ahead).",
  })
  .refine((v) => !v.unlockAt || (Date.parse(v.unlockAt) > Math.max(Date.now(), v.scheduledFor ? Date.parse(v.scheduledFor) : 0) && Date.parse(v.unlockAt) < Date.now() + 5 * 366 * 86_400_000), {
    message: "unlockAt must be in the future, after the post goes live (at most 5 years ahead).",
  })
  .refine((v) => v.kind !== "article" || (!v.scheduledFor && !v.unlockAt && !v.pollOptions), {
    message: "Articles can't be scheduled, sealed or polls.",
  })
  .refine((v) => !v.pollOptions || (v.caption && v.caption.trim().length > 0), { message: "A poll needs a question." })
  .refine((v) => (v.caption && v.caption.trim().length > 0) || (v.mediaUrl && v.mediaUrl.trim().length > 0), {
    message: "A post needs at least a caption or a mediaUrl.",
  })
  .refine((v) => v.kind === "article" || (v.caption ?? "").length <= 4000, {
    message: "A post's text can be at most 4000 characters (articles can be longer).",
  })
  .refine((v) => v.kind !== "article" || !!v.title, { message: "An article needs a title." });

/** PATCH /posts/:id — the author edits their own post's text (and, for articles, title/cover). */
export const updatePulsePostSchema = z.object({
  caption: z.string().max(ARTICLE_MAX_CHARS),
  title: z.string().trim().min(1).max(200).optional(),
  cover: articleCoverSchema.nullable().optional(),
  /** 3D round S3: change or remove (null) a photo post's frame. Left out = unchanged. */
  frame3d: z.enum(SPARK_3D_FRAMES).nullable().optional(),
});

// -----------------------------------------------------------------------------
// Sparks — POST /sparks, POST /sparks/:id/collab-respond
// -----------------------------------------------------------------------------

/**
 * Feature: real Spark "Who can see". Matches sparks.visibility's CHECK
 * constraint (migration 1735600000000_spark-visibility-close-friends.cjs)
 * exactly. Optional on create — omitted defaults to 'everyone' at the DB
 * layer (sparksService.ts's createSpark), so an older client that never
 * sends this field keeps today's fully-open behavior unchanged.
 */
export const sparkVisibilitySchema = z.enum(["everyone", "followers", "close_friends"]);

/**
 * SPK-B01: what's drawn on top of a Spark. Everything is optional, every
 * string is capped, and the whole thing is capped at 8 KB.
 */
const percent = z.number().min(0).max(100);

export const sparkDecorationsSchema = z
  .object({
    textOverlay: z.object({ text: z.string().trim().min(1).max(200), x: percent, y: percent, color: z.enum(["white", "black", "purple"]) }).strict().optional(),
    filter: z
      .object({
        preset: z.enum(["none", "vivid", "fade", "noir", "warm", "cool", "glow"]),
        brightness: z.number().min(50).max(150),
        contrast: z.number().min(50).max(150),
        saturation: z.number().min(0).max(200),
      })
      .strict()
      .optional(),
    trim: z.object({ startS: z.number().min(0).max(600), endS: z.number().min(0).max(600) }).strict().refine((t) => t.endS > t.startS, "trim end must be after its start").optional(),
    tags: z.array(z.object({ username: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9_.]+$/), x: percent, y: percent }).strict()).max(20).optional(),
    isChallenge: z.boolean().optional(),
    addYoursPrompt: z.string().trim().min(1).max(150).optional(),
    addYoursChainId: z.string().trim().min(1).max(200).optional(),
    link: z.object({ url: z.string().trim().max(2048).url().refine((u) => /^https:\/\//i.test(u), "link must start with https://"), label: z.string().trim().max(60) }).strict().optional(),
    countdown: z.object({ label: z.string().trim().max(60), targetMs: z.number().int().positive() }).strict().optional(),
    /** Improvements round 6 (SPK-I03): a Question sticker viewers answer. */
    question: z.object({ prompt: z.string().trim().min(1).max(120), x: percent.optional(), y: percent.optional() }).strict().optional(),
    /** SPK-I03: a Poll sticker with 2–4 choices. */
    poll: z
      .object({
        question: z.string().trim().min(1).max(120),
        options: z.array(z.string().trim().min(1).max(40)).min(2).max(4),
        x: percent.optional(),
        y: percent.optional(),
      })
      .strict()
      .optional(),
    /** 3D round S1: up to 3 of SkrimChat's own 3D stickers (drawn in code on the phone, nothing uploaded). */
    sticker3d: z
      .array(
        z
          .object({
            id: z.enum(SPARK_3D_STICKERS),
            x: percent,
            y: percent,
            size: z.number().min(0.5).max(2),
            spin: z.boolean().optional(),
          })
          .strict(),
      )
      .max(3)
      .optional(),
    /** 3D round S1/S2: a frame with depth around the Spark. */
    frame3d: z.enum(SPARK_3D_FRAMES).optional(),
  })
  .strict()
  .refine((d) => JSON.stringify(d).length <= 8000, "decorations are too large");
export type SparkDecorations = z.infer<typeof sparkDecorationsSchema>;

export const createSparkSchema = z
  .object({
    type: z.enum(["text", "image", "video"]),
    textContent: z.string().max(2000).optional(),
    mediaUrl: z.string().max(4096).optional(),
    backgroundTheme: z.string().max(200).optional(),
    mood: moodInputSchema,
    visibility: sparkVisibilitySchema.optional(),
    collabPartnerUserId: z.string().min(1).max(200).optional(),
    /** The real music track (same shape as a Pulse post's / Vibe's music). */
    music: pulseMusicSchema.optional(),
    /** A video Spark's real length in seconds. */
    mediaDurationS: z.number().positive().max(600).optional(),
    decorations: sparkDecorationsSchema.optional(),
    ...reshareFromFieldsSchema.shape,
  })
  .refine((v) => v.type !== "text" || (v.textContent && v.textContent.trim().length > 0), {
    message: "A text spark needs textContent.",
    path: ["textContent"],
  })
  .refine((v) => v.type === "text" || (v.mediaUrl && v.mediaUrl.trim().length > 0), {
    message: "An image/video spark needs a mediaUrl.",
    path: ["mediaUrl"],
  })
  .refine(reshareFromFieldsAreConsistent, RESHARE_FROM_CONSISTENCY_ISSUE);

export const respondToCollabSchema = z.object({
  accept: z.boolean(),
});

/**
 * Feature: real mood filtering (GET /sparks). A separate query schema from
 * the shared listContentQuerySchema (used by GET /posts, /sparks, /vibes)
 * rather than adding `mood` to that shared schema — mood filtering is a
 * Sparks-only concern (the task's own scope), and pulse posts/vibes have
 * no `mood` filter to accept.
 */
export const listSparksQuerySchema = listContentQuerySchema.extend({
  mood: moodFilterSchema,
});

/**
 * Feature: real views + seen-by (GET /sparks/:id/viewers). Reuses
 * listContentQuerySchema's limit/offset shape (authorIds is simply unused
 * by this route, not an error to include it).
 */
export const listViewersQuerySchema = listContentQuerySchema;

// -----------------------------------------------------------------------------
// Vibes — POST /vibes
// -----------------------------------------------------------------------------

export const createVibeSchema = z
  .object({
    // 'video' (default, legacy clients), 'image' or 'text'.
    vibeType: z.enum(["video", "image", "text"]).optional(),
    videoUrl: vibeMediaLink.optional(),
    imageUrl: vibeMediaLink.optional(),
    bgColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/, "bgColor must be a hex colour like #3B82F6").optional(),
    thumbnailUrl: vibeMediaLink.optional(),
    caption: z.string().max(4000).optional(),
    audioContext: z.string().max(200).optional(),
    mood: moodInputSchema,
    creatorCountry: z.string().max(100).optional(),
    creatorState: z.string().max(100).optional(),
    creatorCity: z.string().max(100).optional(),
    creatorLanguage: z.string().max(100).optional(),
    /** The real music track (same shape as a Pulse post's music). */
    music: pulseMusicSchema.optional(),
    ...reshareFromFieldsSchema.shape,
  })
  .refine(reshareFromFieldsAreConsistent, RESHARE_FROM_CONSISTENCY_ISSUE)
  .refine(
    (v) => {
      const type = v.vibeType ?? "video";
      if (type === "video") return !!v.videoUrl;
      if (type === "image") return !!v.imageUrl;
      return !!v.caption && v.caption.trim().length > 0;
    },
    { message: "A video Vibe needs videoUrl, an image Vibe needs imageUrl, and a text Vibe needs a caption" },
  );

export type ContentIdParam = z.infer<typeof contentIdParamSchema>;
export type ContentViewParams = z.infer<typeof contentViewParamsSchema>;
export type ListContentQuery = z.infer<typeof listContentQuerySchema>;
export type CreatePulsePostBody = z.infer<typeof createPulsePostSchema>;
export type SparkVisibility = z.infer<typeof sparkVisibilitySchema>;
export type CreateSparkBody = z.infer<typeof createSparkSchema>;
export type RespondToCollabBody = z.infer<typeof respondToCollabSchema>;
export type ListSparksQuery = z.infer<typeof listSparksQuerySchema>;
export type CreateVibeBody = z.infer<typeof createVibeSchema>;


// -----------------------------------------------------------------------------
// Books — a titled collection of article chapters
// -----------------------------------------------------------------------------

export const createBookSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(1000).optional(),
  cover: articleCoverSchema.optional(),
});

export const updateBookSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    cover: articleCoverSchema.nullable().optional(),
    status: z.enum(["ongoing", "completed"]).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const bookIdParamSchema = z.object({ id: z.string().uuid() });
export const bookChapterParamSchema = z.object({ id: z.string().uuid(), postId: z.string().uuid() });
export const addChapterSchema = z.object({ postId: z.string().uuid() });

/** Highlights are named collections (title + emoji + cover). */
const highlightCollectionIdSchema = z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/, "Invalid collection id");
// Low round 6 (SPK-B25): an https photo link, a hex colour, a theme name or a CSS gradient — nothing else.
const highlightCoverSchema = z
  .string()
  .max(2048)
  .refine(
    (c) => /^https:\/\/[^\s"'<>]+$/i.test(c) || /^#[0-9A-Fa-f]{3,8}$/.test(c) || /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(c) || (/^(linear|radial)-gradient\([^;{}<>"']*\)$/i.test(c) && !/url\(/i.test(c)),
    "cover must be an https photo link or a colour",
  );
export const addHighlightBodySchema = z
  .object({
    collectionId: highlightCollectionIdSchema.optional(),
    title: z.string().trim().min(1).max(40).optional(),
    emoji: z.string().trim().min(1).max(16).optional(),
    cover: highlightCoverSchema.optional(),
  })
  .default({});
export const highlightCollectionParamSchema = z.object({ collectionId: highlightCollectionIdSchema });
export const updateHighlightCollectionSchema = z
  .object({
    title: z.string().trim().min(1).max(40).optional(),
    emoji: z.string().trim().min(1).max(16).optional(),
    cover: highlightCoverSchema.optional(),
  })
  .refine((v) => v.title || v.emoji || v.cover, { message: "Nothing to update." });


// -----------------------------------------------------------------------------
// Improvements round 6 — Pulse + Spark extras (src/pulseExtrasRegistry.ts)
// -----------------------------------------------------------------------------

/** PUL-I03: a composer draft kept on the server so it shows on every device. */
export const pulseDraftSchema = z
  .object({
    text: z.string().max(ARTICLE_MAX_CHARS),
    /** Anything else the composer wants back (mood, colour, poll, tags). Kept small. */
    extras: z.record(z.unknown()).optional(),
  })
  .refine((d) => d.text.trim().length > 0 || (d.extras && Object.keys(d.extras).length > 0), "A draft needs some text.")
  .refine((d) => JSON.stringify(d.extras ?? {}).length <= 4000, "Draft extras are too large.");

/** SPK-I03: one viewer's answer to a Spark's Question or Poll sticker. */
export const sparkStickerResponseSchema = z.union([
  z.object({ kind: z.literal("question"), answer: z.string().trim().min(1).max(300) }).strict(),
  z.object({ kind: z.literal("poll"), optionIndex: z.number().int().min(0).max(3) }).strict(),
]);

/** PUL-P-I04: Pulse search. */
export const pulseSearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(80),
  type: z.enum(["posts", "people", "tags"]).optional(),
});

/** PUL-P-I08: save folders. "" = no folder. */
export const saveCollectionNameSchema = z.string().trim().max(40);
