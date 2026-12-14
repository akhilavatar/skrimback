// -----------------------------------------------------------------------------
// src/services/s3Client.ts
//
// Fix: real S3 cleanup on hard-delete. Previously, deleting content
// (pulse_posts/sparks/vibes via src/contentRegistry.ts, or the daily
// retention sweep via src/jobs/dataRetentionJob.ts) only ever removed the
// database row — any real uploaded media the row pointed at (media_url/
// video_url/thumbnail_url) was left behind in S3 forever: still fetchable
// by anyone holding the direct URL, and silently consuming storage with no
// way to reclaim it. This module is the one place S3 object deletion
// happens; every hard-delete call site that owns a media URL calls
// `deleteS3ObjectForMediaUrl` (or the lower-level `deleteS3Object` directly
// if it already has a bare key) instead of just deleting its own row.
//
// Feature: real media upload backend (src/services/s3PresignedUrlService.ts,
// src/mediaRegistry.ts) reuses this module's exported `getS3Client()` and
// `config.s3` — the same client instance, the same env vars
// (S3_BUCKET_NAME/S3_REGION/S3_PUBLIC_BASE_URL), the same default-credential-
// chain behavior. There is exactly one S3 client configuration in this repo.
//
// ============================================================================
// CAVEAT — READ BEFORE TRUSTING THIS AS "DONE": this cannot be fully
// end-to-end verified in this environment. Confirmed by grep across this
// entire repo before writing this file: there is NO real S3/presigned-
// upload infrastructure anywhere — `media_url`/`video_url`/`thumbnail_url`
// today accept ANY plain-text URL a client already has, including
// non-S3 placeholder URLs (e.g. picsum) used during development (see
// migrations/1733300000000_pulse-posts.cjs's own doc comment). This code
// is written correctly against a real design and type-checks cleanly, but
// it has NOT been exercised against a real (or LocalStack-emulated) S3
// bucket — that must happen once a real bucket exists. Until then,
// `config.s3` stays `undefined` in every real environment this repo
// currently runs in (no S3_BUCKET_NAME/S3_REGION are set anywhere), so every
// function below takes its documented no-op path.
//
// UPDATE (Feature: real media upload backend): the presigned-upload PIPELINE
// this paragraph said didn't exist yet is now built —
// src/services/s3PresignedUrlService.ts + src/mediaRegistry.ts. The CAVEAT
// above is otherwise UNCHANGED and still applies in full: no real S3 bucket
// has been configured/exercised in this environment, so `config.s3` is still
// `undefined` today, and none of this has been verified end-to-end against a
// real bucket either. See s3PresignedUrlService.ts's own module doc comment
// for exactly what was and wasn't verified for the upload side.
// ============================================================================
//
// Fails loudly, never crashes the caller: a missing/misconfigured S3 setup,
// or a real S3 API error, is logged (via logAudit, so it's a durable audit
// trail entry, not just console noise) and swallowed — `deleteS3Object`
// NEVER throws. This is deliberate: a media-cleanup failure must never
// block the actual database deletion of the row itself (per this fix's own
// explicit instruction), and the daily retention job processes many rows
// per category in one batch — one bad S3 call must not abort the rest.
// -----------------------------------------------------------------------------

import { S3Client, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { config } from "../config.js";
import { logWarn, logAudit } from "../logger.js";

let cachedClient: S3Client | null = null;

/**
 * Lazy singleton, same pattern as cognitoAdminService.ts's getClient — no
 * explicit `credentials` passed, relying on the AWS SDK's default Node
 * credential provider chain (env vars / ECS task role / instance metadata),
 * exactly like that module's own doc comment explains for the identical
 * reason. Only ever constructed when config.s3 is actually set — callers
 * must check that first (deleteS3Object does this for you).
 *
 * Exported so src/services/s3PresignedUrlService.ts (Feature: real media
 * upload backend) reuses this SAME client instance/credential chain rather
 * than constructing a second, divergent S3Client — there is exactly one S3
 * client configuration in this repo, not one per feature that happens to
 * touch S3.
 *
 * `requestChecksumCalculation: "WHEN_REQUIRED"` — found and fixed via this
 * feature's own throwaway structural verification of a generated presigned
 * URL, not assumed. The AWS SDK v3's default (`"WHEN_SUPPORTED"`)
 * automatically attaches an `x-amz-checksum-crc32` query parameter to a
 * PRESIGNED `PutObjectCommand`, computed over an EMPTY body (the real
 * upload's actual bytes don't exist yet at presign time) — that placeholder
 * checksum becomes part of the signed URL, and S3 would reject the real
 * client's later PUT of actual file content as a checksum mismatch. Setting
 * this to `"WHEN_REQUIRED"` (verified live: this query parameter disappears
 * entirely) disables that automatic behavior, so a checksum is only ever
 * attached when a command explicitly requests one. Harmless for
 * `deleteS3Object`'s `DeleteObjectCommand` (no body, no checksum concept).
 */
export function getS3Client(): S3Client {
  if (!cachedClient) {
    if (!config.s3) {
      throw new Error("getS3Client() called with no S3 configuration — callers must check config.s3 first.");
    }
    cachedClient = new S3Client({ region: config.s3.region, requestChecksumCalculation: "WHEN_REQUIRED" });
  }
  return cachedClient;
}

/**
 * Deletes one object from this app's configured S3 bucket by key.
 *
 * NEVER throws — see this file's module doc comment for why. Three
 * possible outcomes, all logged distinctly so an operator can tell them
 * apart later:
 *   - `config.s3` is `undefined` (no real bucket configured in this
 *     environment — the current, real state of every environment this repo
 *     runs in today, see the CAVEAT above): logs a warning and returns.
 *     This is NOT treated as an error — an unconfigured S3 is an expected,
 *     documented state, not a misconfiguration, for as long as Phase 2's
 *     upload infra doesn't exist yet.
 *   - The DeleteObject call succeeds: no log noise on the happy path
 *     (matches this repo's convention of not logging every successful
 *     routine operation — see e.g. contentViewsService.ts).
 *   - The DeleteObject call throws (bad credentials, wrong bucket policy,
 *     network error, object already gone, etc.): logged via
 *     logAudit("s3_deletion_failed", ...) with the key and error message,
 *     `hasDurableRecord: false` (this log line IS the only record of the
 *     failure — same convention as qrPairingRegistry.ts's
 *     qr_pairing_claim_failed).
 */
export async function deleteS3Object(key: string): Promise<void> {
  if (!config.s3) {
    logWarn("Skipping S3 object deletion — no S3 bucket configured in this environment", { key });
    return;
  }

  try {
    await getS3Client().send(new DeleteObjectCommand({ Bucket: config.s3.bucketName, Key: key }));
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    logAudit("s3_deletion_failed", { key, error: message }, false);
  }
}

/**
 * Extracts the S3 object key from a `media_url`/`video_url`/`thumbnail_url`
 * value, or returns `null` if the URL doesn't point at THIS app's own
 * configured bucket — e.g. an arbitrary external URL (a picsum placeholder,
 * a third-party CDN link) a client supplied during this repo's pre-upload-
 * pipeline development. `null` is the correct, common case in every
 * environment today (see this file's CAVEAT) and is never itself an error —
 * only OUR OWN bucket's objects are ever deletion targets; an external URL
 * is left alone entirely (this app doesn't own it and has no business
 * deleting it).
 *
 * Two recognized shapes, checked in this order:
 *   1. `config.s3.publicBaseUrl` (a CDN/CloudFront prefix), if set — a URL
 *      starting with that prefix has the key extracted as whatever follows
 *      it (leading slash stripped).
 *   2. The standard S3 virtual-hosted URL shape for the configured bucket:
 *      `https://{bucketName}.s3.{region}.amazonaws.com/{key}` or the
 *      region-less `https://{bucketName}.s3.amazonaws.com/{key}` form.
 *
 * Returns `null` (not a thrown error) for `config.s3` being unset, a
 * malformed URL, or a URL that matches neither shape — every one of those
 * is "not one of our objects," not a failure to report.
 */
export function extractS3KeyFromUrl(url: string): string | null {
  if (!config.s3) return null;

  const { bucketName, region, publicBaseUrl } = config.s3;

  if (publicBaseUrl && url.startsWith(publicBaseUrl)) {
    const rest = url.slice(publicBaseUrl.length);
    const key = rest.startsWith("/") ? rest.slice(1) : rest;
    return key.length > 0 ? key : null;
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  const virtualHostedPrefixes = [`${bucketName}.s3.${region}.amazonaws.com`, `${bucketName}.s3.amazonaws.com`];
  if (virtualHostedPrefixes.includes(parsed.hostname)) {
    const key = parsed.pathname.startsWith("/") ? parsed.pathname.slice(1) : parsed.pathname;
    return key.length > 0 ? key : null;
  }

  return null;
}

/**
 * Convenience wrapper for the common hard-delete call-site shape: "this
 * content row had a media URL field that may or may not point at our own
 * bucket, may or may not even be set — clean it up if applicable, otherwise
 * do nothing." Never throws (delegates to deleteS3Object, which doesn't).
 * A `null`/`undefined`/empty url is a plain no-op — never calls
 * extractS3KeyFromUrl or deleteS3Object at all, so a content row with no
 * media attached (e.g. a text-only Pulse post) never generates a doomed S3
 * call or a log line.
 */
export async function deleteS3ObjectForMediaUrl(url: string | null | undefined): Promise<void> {
  if (!url) return;
  const key = extractS3KeyFromUrl(url);
  if (!key) return;
  await deleteS3Object(key);
}
