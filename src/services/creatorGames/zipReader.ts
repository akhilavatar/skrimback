// -----------------------------------------------------------------------------
// src/services/creatorGames/zipReader.ts
//
// Creator round 4: reads a game's zip in memory with Node's own zlib, so no
// new package is needed. Deliberately strict — a game upload is untrusted:
//   - only "stored" (0) and "deflate" (8) entries; no encryption, no ZIP64
//   - no absolute paths, no "..", no backslashes, no symlinks
//   - every entry's real unzipped size is capped while inflating (a small
//     zip that claims a small size but inflates huge is stopped), and the
//     whole archive's unzipped total and file count are capped
//   - folders are skipped; a single top folder holding index.html is
//     flattened away (people often zip the folder, not its contents)
// -----------------------------------------------------------------------------

import { inflateRawSync } from "node:zlib";

export interface ZipLimits {
  maxFiles: number;
  maxUnzippedBytes: number;
}

export interface ZipFileEntry {
  /** Path inside the game, forward slashes, no leading slash. */
  path: string;
  data: Buffer;
}

export class ZipRejectedError extends Error {}

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

function findEndOfCentralDirectory(buf: Buffer): number {
  // The EOCD record is 22 bytes plus an optional comment of up to 65,535 bytes.
  const stop = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= stop; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  }
  throw new ZipRejectedError("That file isn't a zip, or it's damaged.");
}

/** A safe relative path, or null when the name must be refused. */
export function safeEntryPath(raw: string): string | null {
  if (!raw || raw.includes("\\") || raw.includes("\0")) return null;
  if (raw.startsWith("/") || /^[A-Za-z]:/.test(raw)) return null;
  const parts = raw.split("/");
  for (const part of parts) {
    if (part === ".." || part === ".") return null;
  }
  return parts.filter((p) => p.length > 0).join("/");
}

export function readZip(buf: Buffer, limits: ZipLimits): ZipFileEntry[] {
  if (buf.length < 22) throw new ZipRejectedError("That file isn't a zip, or it's damaged.");
  const eocd = findEndOfCentralDirectory(buf);
  const totalEntries = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new ZipRejectedError("This zip is too big or uses a format we don't take (ZIP64).");
  }
  if (cdOffset + cdSize > eocd) throw new ZipRejectedError("That file isn't a zip, or it's damaged.");
  if (totalEntries > limits.maxFiles * 2) throw new ZipRejectedError(`A game can have at most ${limits.maxFiles} files.`);

  const files: ZipFileEntry[] = [];
  const seen = new Set<string>();
  let unzippedTotal = 0;
  let p = cdOffset;
  for (let n = 0; n < totalEntries; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CEN_SIG) throw new ZipRejectedError("That file isn't a zip, or it's damaged.");
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const uncompSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const externalAttrs = buf.readUInt32LE(p + 38);
    const localOffset = buf.readUInt32LE(p + 42);
    const rawName = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + extraLen + commentLen;

    if (rawName.endsWith("/")) continue; // a folder
    if (rawName.startsWith("__MACOSX/") || rawName.split("/").pop() === ".DS_Store") continue;
    if (flags & 0x1) throw new ZipRejectedError("Password-protected zips aren't allowed.");
    const unixMode = (externalAttrs >>> 16) & 0o170000;
    if (unixMode === 0o120000) throw new ZipRejectedError("Links inside the zip aren't allowed.");
    const path = safeEntryPath(rawName);
    if (!path) throw new ZipRejectedError(`This file name isn't allowed: ${rawName.slice(0, 80)}`);
    if (seen.has(path.toLowerCase())) throw new ZipRejectedError(`Two files share the name ${path.slice(0, 80)}.`);
    seen.add(path.toLowerCase());
    if (files.length + 1 > limits.maxFiles) throw new ZipRejectedError(`A game can have at most ${limits.maxFiles} files.`);
    if (uncompSize > limits.maxUnzippedBytes - unzippedTotal) throw new ZipRejectedError("This game is too big once unzipped.");

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LOC_SIG) throw new ZipRejectedError("That file isn't a zip, or it's damaged.");
    const locNameLen = buf.readUInt16LE(localOffset + 26);
    const locExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + locNameLen + locExtraLen;
    if (dataStart + compSize > buf.length) throw new ZipRejectedError("That file isn't a zip, or it's damaged.");
    const raw = buf.subarray(dataStart, dataStart + compSize);

    let data: Buffer;
    if (method === 0) {
      data = Buffer.from(raw);
    } else if (method === 8) {
      try {
        // maxOutputLength stops a file that inflates beyond what it claims.
        data = inflateRawSync(raw, { maxOutputLength: Math.max(1, uncompSize) });
      } catch {
        throw new ZipRejectedError(`Couldn't unzip ${path.slice(0, 80)}.`);
      }
    } else {
      throw new ZipRejectedError("This zip uses a compression type we don't take. Make it with a normal zip tool.");
    }
    if (data.length !== uncompSize) throw new ZipRejectedError(`Couldn't unzip ${path.slice(0, 80)}.`);
    unzippedTotal += data.length;
    files.push({ path, data });
  }

  return flattenSingleTopFolder(files);
}

/** "mygame/index.html", "mygame/js/a.js" → "index.html", "js/a.js". */
export function flattenSingleTopFolder(files: ZipFileEntry[]): ZipFileEntry[] {
  if (files.some((f) => f.path === "index.html")) return files;
  const tops = new Set(files.map((f) => (f.path.includes("/") ? f.path.split("/")[0] : "")));
  if (tops.size !== 1 || tops.has("")) return files;
  const top = [...tops][0];
  if (!files.some((f) => f.path === `${top}/index.html`)) return files;
  return files.map((f) => ({ path: f.path.slice(top.length + 1), data: f.data }));
}
