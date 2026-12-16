// -----------------------------------------------------------------------------
// src/services/loveModeration.ts — checks every Love-mode photo (and frames of
// the short video) with Amazon Rekognition before anyone else can see it.
//
// Rekognition's image moderation isn't offered in ap-south-2 (Hyderabad, where
// the app's bucket lives), so the image bytes are read from S3 and sent to
// Rekognition in LOVE_REKOGNITION_REGION (default ap-south-1, Mumbai).
//
// LOVE_PHOTO_MODERATION:
//   "rekognition" (default whenever S3 is configured — i.e. production)
//   "off"         (local development only — photos are approved as-is)
// If the check itself fails (network, permissions), the photo stays "pending"
// (never shown) and is retried later — it never fails open.
// -----------------------------------------------------------------------------
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { RekognitionClient, DetectModerationLabelsCommand } from "@aws-sdk/client-rekognition";
import { config } from "../config.js";
import { getS3Client, extractS3KeyFromUrl } from "./s3Client.js";
import { logError, logInfo } from "../logger.js";

export type ModerationResult = { status: "approved" } | { status: "rejected"; reason: string } | { status: "pending"; reason: string };

/** Top-level Rekognition categories that are never allowed on a dating profile. */
const BLOCKED_CATEGORIES = [
  "Explicit",
  "Explicit Nudity",
  "Non-Explicit Nudity",
  "Non-Explicit Nudity of Intimate parts and Kissing",
  "Violence",
  "Visually Disturbing",
  "Hate Symbols",
  "Rude Gestures",
  "Drugs",
  "Drugs & Tobacco Paraphernalia & Use",
];
const MAX_BYTES = 5 * 1024 * 1024; // Rekognition's limit for inline image bytes

export function moderationMode(): "rekognition" | "off" {
  const raw = (process.env.LOVE_PHOTO_MODERATION || "").toLowerCase();
  if (raw === "off") return "off";
  if (raw === "rekognition") return "rekognition";
  return config.s3 ? "rekognition" : "off";
}

let rekognition: RekognitionClient | null = null;
function client(): RekognitionClient {
  if (!rekognition) rekognition = new RekognitionClient({ region: process.env.LOVE_REKOGNITION_REGION || "ap-south-1" });
  return rekognition;
}

/** Test hook: replace the checker (e.g. to simulate a rejected photo). */
let override: ((url: string) => Promise<ModerationResult>) | null = null;
export function __setModerationOverride(fn: ((url: string) => Promise<ModerationResult>) | null): void {
  override = fn;
}

export function isAllowedMediaUrl(url: string): boolean {
  if (!/^https:\/\//i.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(url)) return false;
  if (moderationMode() === "rekognition") return extractS3KeyFromUrl(url) !== null;
  return true;
}

/**
 * When S3 is set up, a Love photo/video must be the user's OWN upload —
 * love-media/{their Love public id}/... (the anonymous id, so the link never
 * reveals the real account). Nobody can use someone else's picture.
 */
export function isOwnLoveMedia(url: string, publicId: string): boolean {
  // Low round 7 (ORB-B25): without our storage, outside links are refused in production.
  if (!config.s3) return process.env.NODE_ENV !== "production";
  const key = extractS3KeyFromUrl(url);
  return !!key && key.startsWith(`love-media/${publicId}/`);
}

export async function moderateImage(url: string): Promise<ModerationResult> {
  if (override) return override(url);
  if (moderationMode() === "off") return { status: "approved" };
  const key = extractS3KeyFromUrl(url);
  if (!key || !config.s3) return { status: "rejected", reason: "Upload the photo from the app." };
  try {
    const obj = await getS3Client().send(new GetObjectCommand({ Bucket: config.s3.bucketName, Key: key }));
    const bytes = await obj.Body!.transformToByteArray();
    if (bytes.byteLength > MAX_BYTES) return { status: "rejected", reason: "Photo is too large (max 5 MB)." };
    const res = await client().send(new DetectModerationLabelsCommand({ Image: { Bytes: bytes }, MinConfidence: 70 }));
    const bad = (res.ModerationLabels || []).find((l) =>
      BLOCKED_CATEGORIES.some((c) => l.Name === c || l.ParentName === c || (l.ParentName || "").startsWith(c)),
    );
    if (bad) {
      logInfo("Love photo rejected by moderation", { label: bad.Name, parent: bad.ParentName });
      return { status: "rejected", reason: "This photo can't be used on a dating profile." };
    }
    return { status: "approved" };
  } catch (err) {
    logError("Love photo moderation failed", { message: err instanceof Error ? err.message : String(err) });
    return { status: "pending", reason: "Still checking this photo — it will show once approved." };
  }
}
