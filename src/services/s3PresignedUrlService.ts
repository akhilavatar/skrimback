// -----------------------------------------------------------------------------
// src/services/s3PresignedUrlService.ts
//
// Feature: real media upload backend. Root cause: main-app's
// src/lib/services/s3Upload.ts (uploadToS3) is fully built and already
// calls `POST /media/presigned-url` — but that route has never existed in
// this repo (confirmed by grep before writing this). Every media upload
// (avatar, cover photo, chat photo/video/voice-note/file, Pulse/Spark/Vibe
// media, portfolio media, book publications) silently fails client-side and
// falls back to a broken local-only state.
//
// WIRE CONTRACT — confirmed by reading main-app's real source before writing
// any code, NOT guessed from this task's own illustrative spec (which
// assumed a `{category, filename, contentType}` body the server builds a key
// from). That is not what the real client sends:
//
//   - `src/lib/s3Paths.ts`'s `getS3UploadPath(category, entityId, fileName)`
//     ALREADY constructs the full S3 key CLIENT-SIDE, in the exact shape
//     `{category}/{userId}/{fileName}` (voice-notes/profile-pictures) or
//     `{category}/{userId}/{entityId}/{fileName}` (every other category) —
//     `userId` is always the caller's own real, authenticated Cognito sub.
//   - `src/lib/services/s3Upload.ts`'s `uploadToS3` sends that ALREADY-BUILT
//     key as `POST /media/presigned-url`'s `{path, contentType}` body — not
//     `{category, filename}`. It only ever reads `response.uploadUrl` back
//     (no `publicUrl`/`key` field is consumed) — it builds its own final CDN
//     URL from a SEPARATE client-side config source
//     (`runtimeConfig.ts`'s `cloudfrontDomain`, fetched from `/config.json`,
//     nothing to do with this repo's own REST surface).
//
// This means the SERVER'S real job here is narrower than "build a key from
// category+filename": the client already built the key; this service's job
// is to (1) verify that key actually belongs to the calling user's own
// namespace and a real, known upload category, and (2) sign a short-lived
// presigned PUT for exactly that key. `publicUrl`/`key` are still returned,
// additively (a client not yet aware of them just ignores them — same
// "additive field a client not yet aware of just ignores" convention used
// throughout this repo, e.g. the Coin Wallet payments-verify response) —
// useful for any future/other consumer, and because a `publicUrl` built the
// same way keeps this service's own idea of "our bucket's URL shape" in
// sync with s3Client.ts's `extractS3KeyFromUrl` (Fix: real S3 cleanup on
// hard-delete), so an object uploaded via this route is later correctly
// recognized as ours if it's ever hard-deleted.
//
// AUTHORIZATION BOUNDARY — the actual security-relevant part of this
// service: a presigned PUT is a scoped, time-limited WRITE capability for
// one exact S3 key. The one thing that must never happen is minting one for
// a key outside an allowed category, or inside another user's namespace
// segment. `validateAndAuthorizePath` is the sole gate for this — checked
// BEFORE ever touching the AWS SDK.
//
// CONFIG-OPTIONAL DEVIATION, flagged rather than silently applied — this
// task's own instructions asked for S3_BUCKET_NAME/region to be "required,
// throw a clear startup error if missing." This repo already made, and
// extensively documented, the OPPOSITE deliberate decision for
// `config.s3` (see S3Config's doc comment, src/config.ts): making it
// required would fail this ENTIRE service to start — every feature, not
// just media upload — in every environment, since no environment this repo
// runs in today has S3 configured at all (confirmed: S3_BUCKET_NAME/
// S3_REGION are unset everywhere; see s3Client.ts's own CAVEAT). Crashing
// the whole process over that would violate this repo's own "preserve all
// existing functionality" ground rule and re-litigate a decision already
// made deliberately for the identical config shape. Instead: `config.s3`
// stays optional (unchanged, shared with s3Client.ts); this service throws
// a clearly-typed `S3NotConfiguredError` the moment a caller actually tries
// to generate a presigned URL with no S3 configured, which
// src/mediaRegistry.ts maps to a clear `503` — "fail clearly, not
// confusingly," the actual goal behind the task's "throw at startup"
// wording, without the strictly worse "crash every environment at process
// start" side effect.
//
// PRODUCTION CREDENTIALS: never long-lived AWS_ACCESS_KEY_ID/
// AWS_SECRET_ACCESS_KEY in a real deployment — the ECS task's attached IAM
// role should grant `s3:PutObject` (this feature) / `s3:DeleteObject`
// (s3Client.ts) directly, resolved automatically via the AWS SDK's default
// Node credential provider chain (same as every other AWS client in this
// repo — cognitoAdminService.ts, s3Client.ts — none of them pass explicit
// `credentials`). AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY remain a purely
// OPTIONAL, LOCAL/DEV-ONLY fallback the SDK's own credential chain already
// honors if present in `process.env` — nothing in this repo's code needs to
// special-case them; see .env.example for the operational note.
//
// TESTING CAVEAT — stated plainly, not overclaimed: full end-to-end upload
// (PUT real bytes to a presigned URL, then GET them back) requires a real
// (or LocalStack-emulated) S3 bucket, neither of which is available in this
// environment. What CAN be, and was, verified without one: the code
// type-checks cleanly, `generatePresignedUploadUrl` produces a
// well-formed, correctly-SigV4-signed URL (inspected structurally — host,
// path, and the expected `X-Amz-*` query parameters), and the
// no-S3-configured path (the actual, current state of every real
// environment) correctly throws `S3NotConfiguredError` rather than
// producing a broken URL. Live upload/download against a real bucket MUST
// be manually verified before this is relied on in any environment that
// configures real S3.
// -----------------------------------------------------------------------------

import { createHash, randomUUID } from "node:crypto";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { config } from "../config.js";
import { getS3Client } from "./s3Client.js";
import { pool } from "../db/pool.js";

/**
 * The real, confirmed set of upload categories — read directly from
 * main-app's `src/lib/s3Paths.ts`'s `S3Category` union, not guessed or
 * invented here. `world-media` is declared in that union but has NO actual
 * `uploadToS3` call site anywhere in main-app today (confirmed by grep) —
 * included anyway since it's part of the real, declared client-side type
 * (a future world-cover-image upload would need it), not fabricated scope.
 */
export const MEDIA_UPLOAD_CATEGORIES = [
  "pulse-media",
  "spark-media",
  "vibe-media",
  "books-media",
  "chat-media",
  "voice-notes",
  "world-media",
  "profile-pictures",
  "portfolio-media",
  // Orbit → Love mode dating photos / short video (checked by moderation before anyone sees them).
  "love-media",
  // Orbit → Vyapora listing photos (checked by moderation before buyers see them).
  "vyapora-media",
] as const;

export type MediaUploadCategory = (typeof MEDIA_UPLOAD_CATEGORIES)[number];

/**
 * Content types this route will sign a PUT for. Deliberately generous but
 * bounded, not a strict codec allowlist — covers every real call site
 * confirmed in main-app: images (avatars/covers/Pulse/Spark media),
 * video (Vibes/chat video), audio (voice notes), PDF (book publications),
 * and `application/octet-stream` — the latter is NOT a loophole: chat
 * attachments and voice notes are end-to-end encrypted CLIENT-SIDE before
 * upload (see AttachmentPicker.tsx/ChatInput.tsx's `encrypted.ciphertext`),
 * so their real MIME type is opaque ciphertext bytes by design — this
 * server has no business (and no ability) to inspect what's really inside,
 * only to bound the declared Content-Type to a known, reasonable set.
 */
const ALLOWED_UPLOAD_CONTENT_TYPES = new Set<string>([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "audio/mpeg",
  "audio/webm",
  "audio/mp4",
  "audio/wav",
  "audio/ogg",
  "application/pdf",
  "application/octet-stream",
]);

/**
 * Low SYS-B05: a file's extension must match the type it claims (no
 * `x.exe` sent as image/png), and every upload has a size cap that is signed
 * into the link so S3 itself refuses a bigger file. `application/octet-stream`
 * stays open to any name: end-to-end encrypted chat files are sent that way and
 * keep their original name.
 */
const EXTENSIONS_BY_TYPE: Record<string, string[]> = {
  "image/jpeg": ["jpg", "jpeg", "jfif", "pjpeg"],
  "image/png": ["png"],
  "image/webp": ["webp"],
  "image/gif": ["gif"],
  "video/mp4": ["mp4", "m4v"],
  "video/webm": ["webm"],
  "video/quicktime": ["mov", "qt"],
  "audio/mpeg": ["mp3", "mpeg", "mpga"],
  "audio/webm": ["webm", "weba"],
  "audio/mp4": ["m4a", "mp4", "aac"],
  "audio/wav": ["wav"],
  "audio/ogg": ["ogg", "oga", "opus"],
  "application/pdf": ["pdf"],
};
const MB = 1024 * 1024;
export function maxUploadBytesFor(contentType: string): number {
  if (contentType.startsWith("image/")) return 25 * MB;
  if (contentType.startsWith("audio/")) return 100 * MB;
  if (contentType === "application/pdf") return 50 * MB;
  return 500 * MB; // video and encrypted files
}
export function extensionMatchesType(path: string, contentType: string): boolean {
  const allowed = EXTENSIONS_BY_TYPE[contentType];
  if (!allowed) return true; // application/octet-stream
  const name = path.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return true; // no extension at all
  return allowed.includes(name.slice(dot + 1).toLowerCase());
}

/** Short-lived — this is only for the client's own immediate PUT, not a durable link. */
const PRESIGNED_URL_EXPIRY_SECONDS = 300;

const PATH_SEGMENT_RE = /^[A-Za-z0-9._-]+$/;
const MAX_PATH_LENGTH = 512;

export class S3NotConfiguredError extends Error {
  constructor() {
    // Low SYS-B05: the reply never names the server's settings.
    super("Media upload isn't set up on this server yet.");
    this.name = "S3NotConfiguredError";
  }
}

export class InvalidMediaPathError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "InvalidMediaPathError";
  }
}

/**
 * The actual authorization boundary for this whole feature: verifies `path`
 * (the client-constructed S3 key) is shaped exactly like main-app's real
 * `getS3UploadPath` output AND belongs to the calling user's own namespace,
 * before this service ever signs a write capability for it. Never trusts
 * the client's own claimed category/userId — re-derives both from the path
 * itself and compares against the real, JWT-verified `requesterUserId`.
 *
 * Accepted shapes (matching s3Paths.ts exactly):
 *   `{category}/{userId}/{fileName}`               (3 segments)
 *   `{category}/{userId}/{entityId}/{fileName}`     (4 segments)
 *
 * Throws `InvalidMediaPathError` for: wrong segment count, an unknown
 * category, a `userId` segment that isn't EXACTLY the requester's own real
 * userId (this is what stops one user from requesting a presigned PUT into
 * another user's namespace, or an arbitrary bucket path), or any segment
 * containing a character outside `[A-Za-z0-9._-]` (rules out path
 * traversal — `..`, leading `/`, etc. — independently of whatever
 * sanitization the client already claims to have done; never trust that
 * server-side).
 */
/** CON-B63: the key folder for chat media: "h" + the first 32 hex of sha256(account id). */
export function mediaOwnerSegment(userId: string): string {
  return `h${createHash("sha256").update(userId).digest("hex").slice(0, 32)}`;
}

function validateAndAuthorizePath(path: string, requesterUserId: string, loveOwnerId?: string | null): void {
  if (path.length === 0 || path.length > MAX_PATH_LENGTH) {
    throw new InvalidMediaPathError(`path must be between 1 and ${MAX_PATH_LENGTH} characters.`);
  }
  if (path.startsWith("/") || path.includes("//")) {
    throw new InvalidMediaPathError("path must not start with '/' or contain empty segments.");
  }

  const segments = path.split("/");
  if (segments.length !== 3 && segments.length !== 4) {
    throw new InvalidMediaPathError("path must have the shape {category}/{userId}/{fileName} or {category}/{userId}/{entityId}/{fileName}.");
  }

  for (const segment of segments) {
    if (!PATH_SEGMENT_RE.test(segment)) {
      throw new InvalidMediaPathError(`path segment "${segment}" contains characters outside [A-Za-z0-9._-].`);
    }
  }

  const [category, pathUserId] = segments;
  if (!(MEDIA_UPLOAD_CATEGORIES as readonly string[]).includes(category)) {
    throw new InvalidMediaPathError(`Unknown upload category "${category}". Allowed: ${MEDIA_UPLOAD_CATEGORIES.join(", ")}.`);
  }
  // Love mode photos are seen by strangers before a match, so their path uses
  // the anonymous Love profile id (love_profiles.public_id) — never the real
  // account id, which would reveal who the profile belongs to.
  const expectedOwner = category === "love-media" ? loveOwnerId : requesterUserId;
  // Low round 2 (CON-B63): chat files and voice notes are seen by everyone in
  // the chat, so the app puts a one-way hash of the account id in the key
  // instead of the id itself. The plain id still works for older apps.
  const hashedOk = (category === "chat-media" || category === "voice-notes") && pathUserId === mediaOwnerSegment(requesterUserId);
  if (!hashedOk && (!expectedOwner || pathUserId !== expectedOwner)) {
    throw new InvalidMediaPathError(category === "love-media"
      ? "Love mode uploads must use your Love profile id (turn on Love mode first)."
      : "path's userId segment must match the authenticated requester's own userId.");
  }
}

/**
 * Builds the eventual public URL for a key, using the SAME two recognized
 * shapes s3Client.ts's `extractS3KeyFromUrl` already parses — so an object
 * uploaded through this route is correctly recognized as "ours" if a later
 * hard-delete tries to clean it up. Prefers `config.s3.publicBaseUrl` (a
 * CDN/CloudFront prefix) when set; falls back to the plain S3
 * virtual-hosted URL shape otherwise (fine for early testing — CloudFront
 * should be the real production path, see .env.example).
 */
function buildPublicUrl(key: string): string {
  const { bucketName, region, publicBaseUrl } = config.s3!;
  if (publicBaseUrl) {
    const base = publicBaseUrl.endsWith("/") ? publicBaseUrl.slice(0, -1) : publicBaseUrl;
    return `${base}/${key}`;
  }
  return `https://${bucketName}.s3.${region}.amazonaws.com/${key}`;
}

export interface PresignedUploadResult {
  uploadUrl: string;
  publicUrl: string;
  key: string;
}

/**
 * Generates a presigned S3 PUT URL for `path`, after validating both the
 * content type and the path's own category/ownership shape. Throws
 * `S3NotConfiguredError` if `config.s3` is unset (see this file's module
 * doc comment for why that's a request-time error here, not a startup
 * crash), `InvalidMediaPathError` for a malformed/unauthorized path, or a
 * plain `Error` for a disallowed content type.
 *
 * KNOWN LIMITATION, not required for this pass (flagged, not silently
 * omitted): this is a presigned PUT, not a presigned POST policy — it
 * cannot enforce a maximum upload size ahead of time the way a POST policy
 * with a `content-length-range` condition could. If upload-size abuse ever
 * becomes a real concern, switching to a presigned POST policy would be the
 * correct future hardening step; not built here.
 */
/** BOK-B02: book uploads must be PDFs of at most 50 MB, and the size is signed into the link. */
export const BOOK_PDF_MAX_BYTES = 50 * 1024 * 1024;

export async function generatePresignedUploadUrl(path: string, contentType: string, requesterUserId: string, contentLength?: number): Promise<PresignedUploadResult> {
  // Request validation runs BEFORE the config.s3 check, deliberately — a
  // malformed/unauthorized request is a client-side problem regardless of
  // this environment's S3 readiness, and should always be reported as a 400,
  // not masked behind a 503 that would incorrectly suggest the request
  // itself was fine and only the server wasn't ready. Caught live by this
  // feature's own throwaway test: with config.s3 unset (this environment's
  // real, current state), every validation case incorrectly reported 503
  // until this ordering was corrected.
  if (!ALLOWED_UPLOAD_CONTENT_TYPES.has(contentType)) {
    throw new InvalidMediaPathError(`Unsupported contentType "${contentType}".`);
  }
  const loveOwnerId = path.startsWith("love-media/")
    ? ((await pool.query<{ public_id: string }>(`SELECT public_id FROM love_profiles WHERE user_id = $1`, [requesterUserId])).rows[0]?.public_id ?? null)
    : null;
  validateAndAuthorizePath(path, requesterUserId, loveOwnerId);
  const isBook = path.startsWith("books-media/");
  if (isBook) {
    if (contentType !== "application/pdf") throw new InvalidMediaPathError("Books must be PDF files.");
    if (!contentLength) throw new InvalidMediaPathError("contentLength is required for book uploads.");
    if (contentLength > BOOK_PDF_MAX_BYTES) throw new InvalidMediaPathError("Book PDFs can be up to 50 MB.");
  }

  // CON-B63: chat files and voice notes must say their size, so it is signed into the link.
  if ((path.startsWith("chat-media/") || path.startsWith("voice-notes/")) && !contentLength) {
    throw new InvalidMediaPathError("contentLength is required for chat uploads.");
  }
  if (!extensionMatchesType(path, contentType)) {
    throw new InvalidMediaPathError("The file's name doesn't match its type.");
  }
  const maxBytes = maxUploadBytesFor(contentType);
  if (contentLength && contentLength > maxBytes) {
    throw new InvalidMediaPathError(`This file is too big. The limit is ${Math.round(maxBytes / MB)} MB.`);
  }

  if (!config.s3) {
    throw new S3NotConfiguredError();
  }

  // When the size is given it is part of the signature, so S3 refuses a bigger file.
  const command = new PutObjectCommand({ Bucket: config.s3.bucketName, Key: path, ContentType: contentType, ...(contentLength ? { ContentLength: contentLength } : {}) });
  const uploadUrl = await getSignedUrl(getS3Client(), command, { expiresIn: PRESIGNED_URL_EXPIRY_SECONDS });

  return { uploadUrl, publicUrl: buildPublicUrl(path), key: path };
}

/**
 * Not consumed by main-app's real `uploadToS3` (which always computes its
 * own key client-side via `getS3UploadPath`) — exported only so a future
 * caller that doesn't already have a full key (e.g. a server-initiated
 * upload) can still get a collision-safe, correctly-namespaced key for a
 * given category/user without duplicating this shape elsewhere.
 */
export function buildMediaKey(category: MediaUploadCategory, requesterUserId: string, fileName: string): string {
  const sanitizedFileName = fileName.replace(/[^A-Za-z0-9._-]/g, "_");
  return `${category}/${requesterUserId}/${randomUUID()}-${sanitizedFileName}`;
}
