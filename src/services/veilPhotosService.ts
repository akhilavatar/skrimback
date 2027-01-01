// -----------------------------------------------------------------------------
// Connect & Veil round 6: photos in Veil.
//
// The phone encrypts a Veil photo before uploading it (to the usual
// chat-media folder, under a key that starts "veil-"), and the file key only
// travels inside the E2E message — the server never sees the picture. This
// service only tracks when each Veil photo file must be deleted from storage:
//   - the sender's phone registers it after upload, with the message's
//     disappear timer (POST /veil/photos);
//   - the sender's phone can delete it right away when the message is gone
//     (POST /veil/photos/delete);
//   - src/jobs/veilSafetyWipeJob.ts deletes every file past delete_after,
//     which is never later than VEIL_PHOTO_MAX_DAYS after upload;
//   - a safety wipe / "Clear all Veil data" deletes all of your Veil photos.
// -----------------------------------------------------------------------------
import { pool } from "../db/pool.js";
import { config } from "../config.js";
import { deleteS3Object, extractS3KeyFromUrl } from "./s3Client.js";
import { mediaOwnerSegment } from "./s3PresignedUrlService.js";

/** The storage key of a Veil photo this person uploaded, or null if the URL isn't one. */
export function ownVeilPhotoKey(url: string, userId: string): string | null {
  const key = extractS3KeyFromUrl(url);
  if (!key) return null;
  const parts = key.split("/");
  // chat-media/<owner hash>/veil-<id>/<file>
  if (parts.length < 4 || parts[0] !== "chat-media" || parts[1] !== mediaOwnerSegment(userId) || !parts[2]!.startsWith("veil-")) return null;
  if (parts.some((p) => p === "" || p === "." || p === "..")) return null;
  return key;
}

/** Registers an uploaded Veil photo. deleteAfterSeconds is the message's timer (capped at VEIL_PHOTO_MAX_DAYS). */
export async function registerVeilPhoto(userId: string, key: string, deleteAfterSeconds: number | null): Promise<string> {
  const maxSeconds = config.veilPhotoMaxDays * 86_400;
  const seconds = deleteAfterSeconds && deleteAfterSeconds > 0 ? Math.min(deleteAfterSeconds, maxSeconds) : maxSeconds;
  const r = await pool.query<{ delete_after: Date }>(
    `INSERT INTO veil_photos (s3_key, owner_user_id, delete_after) VALUES ($1, $2, now() + make_interval(secs => $3))
     ON CONFLICT (s3_key) DO UPDATE SET delete_after = LEAST(veil_photos.delete_after, EXCLUDED.delete_after)
       WHERE veil_photos.owner_user_id = EXCLUDED.owner_user_id
     RETURNING delete_after`,
    [key, userId, seconds],
  );
  return new Date(r.rows[0]?.delete_after ?? Date.now() + seconds * 1000).toISOString();
}

/** Deletes one of your Veil photos from storage now. */
export async function deleteVeilPhoto(userId: string, key: string): Promise<void> {
  await deleteS3Object(key);
  await pool.query(`DELETE FROM veil_photos WHERE s3_key = $1 AND owner_user_id = $2`, [key, userId]);
}

/** Deletes every Veil photo file past its time. Returns how many. */
export async function deleteDueVeilPhotos(limit: number): Promise<number> {
  const r = await pool.query<{ s3_key: string }>(
    `SELECT s3_key FROM veil_photos WHERE delete_after <= now() ORDER BY delete_after LIMIT $1`,
    [limit],
  );
  for (const row of r.rows) {
    await deleteS3Object(row.s3_key);
    await pool.query(`DELETE FROM veil_photos WHERE s3_key = $1`, [row.s3_key]);
  }
  return r.rows.length;
}

/** Safety wipe / "Clear all Veil data": deletes all of this person's Veil photo files. */
export async function deleteAllVeilPhotosOf(userId: string): Promise<number> {
  const r = await pool.query<{ s3_key: string }>(`SELECT s3_key FROM veil_photos WHERE owner_user_id = $1`, [userId]);
  for (const row of r.rows) await deleteS3Object(row.s3_key);
  await pool.query(`DELETE FROM veil_photos WHERE owner_user_id = $1`, [userId]);
  return r.rows.length;
}
