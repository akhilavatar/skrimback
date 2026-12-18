// -----------------------------------------------------------------------------
// Input validation for the user profile + follow graph REST routes
// (src/userProfileRegistry.ts). Same conventions as src/validators/
// worldsSchemas.ts / groupChatSchemas.ts: plain zod object schemas,
// `safeParse`, bounded string lengths, regex-constrained ids.
// -----------------------------------------------------------------------------

import { z } from "zod";

const USER_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
/** Lowercase letters/digits/underscore only, 3-30 chars — validated case-insensitively then normalized to lowercase (see the `.transform` below), so a single plain unique index on `users.username` is enough (no "alice" vs "Alice" collision to guard against separately). */
const USERNAME_RE = /^[A-Za-z0-9_]{3,30}$/;

export const userIdParamSchema = z.object({
  userId: z.string().regex(USER_ID_RE, "userId contains invalid characters or is too long"),
});

/** Fix: Private Account approval-gating — POST /follow-requests/:requestId/{approve,deny} route param. Same uuid-param convention as conversationSchemas.ts's requestIdParamSchema. */
/** POST /users/lookup — resolves author ids to public display info (name, @username, avatar) in one call. */
export const lookupUsersSchema = z.object({
  userIds: z.array(z.string().regex(USER_ID_RE, "userId contains invalid characters or is too long")).min(1).max(100),
});

export const followRequestIdParamSchema = z.object({
  requestId: z.string().uuid("requestId must be a valid UUID"),
});

export const usernameParamSchema = z.object({
  username: z
    .string()
    .regex(USERNAME_RE, "username must be 3-30 characters, letters/digits/underscore only")
    .transform((s) => s.toLowerCase()),
});

/**
 * Medium round 10 (IDN-B03): a profile link must be a real web address.
 * A bare "example.com" gets https:// in front; anything that isn't http or
 * https after that (javascript:, data:, mailto: ...) is refused.
 */
export function normalizeProfileLinkUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (!parsed.hostname.includes(".") || parsed.username || parsed.password) return null;
  return parsed.toString();
}

const profileLinkSchema = z.object({
  label: z.string().trim().min(1).max(60),
  url: z
    .string()
    .min(1)
    .max(500)
    .transform((s, ctx) => {
      const normalized = normalizeProfileLinkUrl(s);
      if (!normalized || normalized.length > 500) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Each link must be a web address starting with http:// or https://" });
        return z.NEVER;
      }
      return normalized;
    }),
});

/** Medium round 10 (IDN-B03): "" clears a photo; anything else must be an http(s) address (checked against our own storage in the service). */
const profileImageUrlSchema = z
  .string()
  .max(2048)
  .refine((s) => s === "" || /^https?:\/\//i.test(s), { message: "Photo address must start with https://" });

/**
 * Feature: real Age Filter (Orbit) — `dateOfBirth` is a genuinely SENSITIVE
 * field, kept out of `UserProfile`'s public shape entirely (see
 * userProfileService.ts's `upsertProfile` doc comment: it's accepted here,
 * persisted, and never read back by ANY route — not even GET /users/me).
 * `YYYY-MM-DD` calendar-date string, must be in the past and not older than
 * 120 years (matches `users.date_of_birth`'s own DB CHECK, migration
 * 1735400000000 — defense in depth, not the only bound).
 */
const DATE_OF_BIRTH_RE = /^\d{4}-\d{2}-\d{2}$/;
const dateOfBirthSchema = z.string().regex(DATE_OF_BIRTH_RE, "dateOfBirth must be YYYY-MM-DD").refine(
  (val) => {
    const parsed = new Date(`${val}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime())) return false;
    const now = Date.now();
    const minMs = now - 120 * 365.25 * 24 * 60 * 60 * 1000;
    return parsed.getTime() <= now && parsed.getTime() >= minMs;
  },
  { message: "dateOfBirth must be a real past date, no more than 120 years ago" },
).refine(
  // Low round 4 (SET-B01): same rule as the app's date picker, 13 or older.
  (val) => {
    const [y, m, d] = val.split("-").map(Number);
    const now = new Date();
    let age = now.getUTCFullYear() - y!;
    if (now.getUTCMonth() + 1 < m! || (now.getUTCMonth() + 1 === m! && now.getUTCDate() < d!)) age -= 1;
    return age >= 13;
  },
  { message: "You need to be 13 or older." },
);

/**
 * At least one field required — matches this repo's own
 * updateBrandingSchema precedent (worldsSchemas.ts): a PATCH with an empty
 * body isn't a meaningful request. `username`, when provided, is
 * normalized to lowercase here (see USERNAME_RE's doc comment above)
 * before it ever reaches userProfileService.ts's upsertProfile.
 */
/** Improvements round 8 (IDN-I11): the accent colours and avatar frames people can pick. */
export const PROFILE_ACCENTS = ["cyan", "purple", "pink", "gold", "green", "orange"] as const;
export const AVATAR_FRAMES = ["neon", "gold", "rainbow", "diya", "holi", "stars"] as const;

export const updateProfileSchema = z
  .object({
    // Low round 4 (SET-B01): same rules as the app's name box: 2+ characters, no control characters.
    displayName: z.string().trim().min(2, "Name needs at least 2 characters").max(100)
      .refine((v) => !/[\u0000-\u001F\u007F]/.test(v), "Name can't contain hidden characters").optional(),
    username: z
      .string()
      .regex(USERNAME_RE, "username must be 3-30 characters, letters/digits/underscore only")
      .transform((s) => s.toLowerCase())
      .optional(),
    bio: z.string().max(500).optional(),
    avatarUrl: profileImageUrlSchema.optional(),
    coverUrl: profileImageUrlSchema.optional(),
    location: z.string().max(120).optional(),
    links: z.array(profileLinkSchema).max(10).optional(),
    dateOfBirth: dateOfBirthSchema.optional(),
    bannerTheme: z.string().max(40).regex(/^[a-z0-9_-]*$/i, "bannerTheme must be a theme id").optional(),
    // Improvements round 8 (IDN-I11): accent colour and avatar frame ("" clears).
    profileAccent: z.enum(["", ...PROFILE_ACCENTS]).optional(),
    avatarFrame: z.enum(["", ...AVATAR_FRAMES]).optional(),
    statusMessage: z.string().max(60).optional(),
    // Improvements round 2 (IDN-I05): when the status clears itself. Must be
    // in the future and no more than 8 days away; null means "never".
    statusExpiresAt: z
      .string()
      .datetime({ offset: true })
      .refine((v) => {
        const t = Date.parse(v);
        return t > Date.now() && t <= Date.now() + 8 * 24 * 60 * 60 * 1000;
      }, "statusExpiresAt must be within the next 8 days")
      .nullable()
      .optional(),
  })
  .refine((val) => val.statusExpiresAt === undefined || val.statusMessage !== undefined, {
    message: "statusExpiresAt needs statusMessage",
  })
  .refine(
    (val) =>
      val.displayName !== undefined ||
      val.username !== undefined ||
      val.bio !== undefined ||
      val.avatarUrl !== undefined ||
      val.coverUrl !== undefined ||
      val.location !== undefined ||
      val.links !== undefined ||
      val.dateOfBirth !== undefined ||
      val.bannerTheme !== undefined ||
      val.profileAccent !== undefined ||
      val.avatarFrame !== undefined ||
      val.statusMessage !== undefined,
    { message: "At least one profile field is required" },
  );

/**
 * `limit`/`offset` are lenient-clamped by userProfileService.ts's
 * listFollowers/listFollowing (same "clamp, don't strictly reject"
 * convention as notificationSchemas.ts's listNotificationsQuerySchema),
 * not strictly enforced here.
 */
export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().nonnegative().optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
});

/**
 * Connect real-features pass — PATCH /users/me/mood. `mood` is a short,
 * free-form string (main-app's own mood picker is expected to send either
 * a short emoji+label preset or free text — this server has no fixed enum
 * to validate against, same "open string, bounded length" posture as
 * paymentSchemas.ts's purchaseType). 100 chars is generous for a status
 * line while still bounding it against an absurd value.
 */
export const updateMoodSchema = z.object({
  mood: z.string().min(1).max(100),
});

export type UserIdParam = z.infer<typeof userIdParamSchema>;
export type UsernameParam = z.infer<typeof usernameParamSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;
export type FollowRequestIdParam = z.infer<typeof followRequestIdParamSchema>;
export type UpdateMoodInput = z.infer<typeof updateMoodSchema>;
