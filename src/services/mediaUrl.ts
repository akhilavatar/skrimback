// Checks that a media URL a user sends us points at our own storage.
// With S3 configured, only our bucket / public base URL is accepted.
// Without S3 (local dev), any https URL, or http on localhost, is accepted.
import { config } from "../config.js";
import { extractS3KeyFromUrl } from "./s3Client.js";

export const MAX_MEDIA_URL_LENGTH = 2048;

export function isAppMediaUrl(url: unknown): url is string {
  if (typeof url !== "string" || url.length === 0 || url.length > MAX_MEDIA_URL_LENGTH) return false;
  if (config.s3) return extractS3KeyFromUrl(url) !== null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol === "https:") return true;
  return parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
}
