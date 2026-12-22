// -----------------------------------------------------------------------------
// src/services/creatorGames/gameFiles.ts
//
// Creator round 4: which files a game may contain, the type each is served
// as, and where they are kept (S3 or, on your own computer, a local folder).
// Files live under creator-games/<gameId>/<versionId>/<path>; a version is
// never changed after upload, so files can be cached for a long time.
// -----------------------------------------------------------------------------

import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { PutObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } from "@aws-sdk/client-s3";
import { config } from "../../config.js";
import { getS3Client } from "../s3Client.js";
import { logAudit } from "../../logger.js";

/** File types a game may contain, with the type each is served as. */
export const GAME_FILE_TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json",
  txt: "text/plain; charset=utf-8",
  xml: "application/xml",
  csv: "text/csv",
  wasm: "application/wasm",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  webm: "video/webm",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  glb: "model/gltf-binary",
  gltf: "model/gltf+json",
  bin: "application/octet-stream",
  atlas: "text/plain; charset=utf-8",
  fnt: "text/plain; charset=utf-8",
};

export function extensionOf(path: string): string {
  const name = path.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function contentTypeFor(path: string): string | null {
  return GAME_FILE_TYPES[extensionOf(path)] ?? null;
}

export function versionPrefix(gameId: string, versionId: string): string {
  return `creator-games/${gameId}/${versionId}/`;
}

/** Where a local-storage key lives on disk; null if it would leave the folder. */
export function localPathFor(key: string): string | null {
  const root = resolve(config.creatorGames.localDir);
  const full = resolve(join(root, key));
  return full === root || full.startsWith(root + sep) ? full : null;
}

export async function putGameFile(key: string, data: Buffer, contentType: string): Promise<void> {
  if (config.creatorGames.storage === "s3") {
    const bucket = config.creatorGames.s3Bucket;
    if (!bucket || !config.s3) throw new Error("Creator games are set to S3 storage but S3 isn't configured (S3_BUCKET_NAME/S3_REGION).");
    await getS3Client().send(new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: data,
      ContentType: contentType,
      // A version's files never change, so browsers and the CDN may keep them.
      CacheControl: "public, max-age=31536000, immutable",
    }));
    return;
  }
  const path = localPathFor(key);
  if (!path) throw new Error("Bad game file path.");
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
}

/** Deletes every file under a prefix. Never throws (logged instead). */
export async function deleteGameFiles(prefix: string): Promise<void> {
  try {
    if (config.creatorGames.storage === "s3") {
      const bucket = config.creatorGames.s3Bucket;
      if (!bucket || !config.s3) return;
      const client = getS3Client();
      let token: string | undefined;
      do {
        const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
        const keys = (page.Contents ?? []).map((o) => o.Key).filter((k): k is string => !!k);
        if (keys.length > 0) {
          await client.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true } }));
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
      return;
    }
    const path = localPathFor(prefix);
    if (path) await rm(path, { recursive: true, force: true });
  } catch (err) {
    logAudit("creator_game_files_delete_failed", { prefix, error: err instanceof Error ? err.message : String(err) }, false);
  }
}

/**
 * The address a version's entry file is opened from. With
 * CREATOR_GAMES_PLAY_BASE_URL set (production: its own domain) it's a full
 * https address; otherwise a server path (/creator-games-files/…) that the
 * app puts after the server's own address.
 */
export function playUrlFor(storagePrefix: string, entryFile: string): string {
  const keyPath = `${storagePrefix}${entryFile}`.replace(/^creator-games\//, "");
  const base = config.creatorGames.playBaseUrl;
  return base ? `${base}/${keyPath}` : `/creator-games-files/${keyPath}`;
}
