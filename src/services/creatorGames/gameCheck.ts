// -----------------------------------------------------------------------------
// src/services/creatorGames/gameCheck.ts
//
// Creator round 9: the automatic check every uploaded game version gets,
// before anything is stored.
//
//   blocked — adult words in the game's name or description, or a picture
//             that looks like nudity or sexual content. Nothing is stored;
//             the creator is told why.
//   unsure  — something the check can't judge on its own (adult words inside
//             the game's files, a swimsuit-type picture, GIF/WebP/SVG
//             pictures, video, 3D models, very many pictures, a picture the
//             photo check couldn't read, or the photo check being off). The
//             version waits for a reviewer, as every version did before.
//   clean   — goes live at once.
//
// Games may only use files from their own zip (see gameFilesCsp), so what is
// checked here is everything a game can show.
//
// CREATOR_GAMES_AUTO_CHECK   on (default) | off — off sends every version to
//                            a reviewer, as before round 9.
// CREATOR_GAMES_PHOTO_CHECK  aws  — Amazon Rekognition (default when S3 is set)
//                            test — local testing without AWS: a picture whose
//                                   file name has "nsfw-test" counts as adult,
//                                   "unsure-test" as unclear, anything else clean
//                            off  — pictures aren't checked, so a game with
//                                   JPG/PNG pictures waits for a reviewer
// Both are read on every check, so they can change without a restart.
// -----------------------------------------------------------------------------

import { RekognitionClient, DetectModerationLabelsCommand } from "@aws-sdk/client-rekognition";
import { config } from "../../config.js";
import { logError, logInfo } from "../../logger.js";
import type { ZipFileEntry } from "./zipReader.js";

export type CheckResult =
  | { result: "clean"; note: null }
  | { result: "unsure"; note: string }
  | { result: "blocked"; note: string };

export function autoCheckEnabled(): boolean {
  return (process.env.CREATOR_GAMES_AUTO_CHECK || "on").toLowerCase() !== "off";
}

export type PhotoCheckMode = "aws" | "test" | "off";

export function photoCheckMode(): PhotoCheckMode {
  const raw = (process.env.CREATOR_GAMES_PHOTO_CHECK || "").toLowerCase();
  if (raw === "aws" || raw === "test" || raw === "off") return raw;
  return config.s3 ? "aws" : "off";
}

// ---- Words -------------------------------------------------------------------

/**
 * Adult words, matched as whole words in lower case. Kept to words that are
 * clearly sexual so ordinary game text ("kiss the frog", "strip of land")
 * isn't caught; words that are also common names or places are left out.
 * Includes a few Hindi and Telugu words written in English letters.
 */
export const ADULT_WORDS: readonly string[] = [
  "porn", "porno", "pornography", "pornhub", "xvideos", "xnxx", "xxx", "hentai", "nsfw", "rule34", "onlyfans",
  "nude", "nudes", "nudity", "naked", "sex", "sexy", "sexual", "erotic", "erotica", "fetish", "bdsm",
  "boobs", "boobies", "tits", "titties", "pussy", "vagina", "penis", "dildo", "blowjob", "handjob",
  "orgasm", "cumshot", "milf", "stripper", "striptease", "camgirl", "escort service",
  "chudai", "nangi", "sexy bhabhi", "dengudu",
];

const WORD_RE = new RegExp(`(?<![a-z0-9])(${ADULT_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+")).join("|")})(?![a-z0-9])`, "i");

/** The first adult word in the text, or null. */
export function findAdultWord(text: string): string | null {
  const m = WORD_RE.exec(text);
  return m ? m[1].toLowerCase() : null;
}

const TEXT_FILES = new Set(["html", "htm", "js", "mjs", "json", "txt", "xml", "csv"]);
const MAX_TEXT_BYTES_PER_FILE = 2 * 1024 * 1024;
const MAX_TEXT_BYTES_TOTAL = 20 * 1024 * 1024;

// ---- Pictures ----------------------------------------------------------------

const PHOTO_FILES = new Set(["png", "jpg", "jpeg"]);
/** Kinds of file the photo check can't read; a game with any of them waits for a reviewer. */
const UNREADABLE_PICTURES: Record<string, string> = {
  gif: "GIF pictures", webp: "WebP pictures", svg: "SVG pictures",
  mp4: "video", webm: "video", glb: "3D models", gltf: "3D models",
};
/** Pictures smaller than this are icons and dots, not worth checking. */
const MIN_PHOTO_BYTES = 2 * 1024;
/** Rekognition's limit for pictures sent as bytes. */
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
export const MAX_CHECKED_PHOTOS = 300;
const PHOTO_CONCURRENCY = 6;

/** Rekognition labels (old and new names) that block a game. */
const BLOCK_LABELS = [
  "Explicit", "Explicit Nudity", "Explicit Sexual Activity", "Sexual Activity", "Sex Toys",
  "Nudity", "Graphic Male Nudity", "Graphic Female Nudity", "Exposed Male Genitalia",
  "Exposed Female Genitalia", "Exposed Buttocks or Anus", "Exposed Female Nipple",
];
/** Labels that need a person to look. */
const UNSURE_LABELS = [
  "Non-Explicit Nudity", "Non-Explicit Nudity of Intimate parts and Kissing", "Suggestive",
  "Swimwear or Underwear", "Partial Nudity", "Female Swimwear Or Underwear", "Male Swimwear Or Underwear",
  "Revealing Clothes", "Implied Nudity", "Obstructed Intimate Parts",
];

type PhotoVerdict = "clean" | "unsure" | "blocked" | "error";

function labelMatches(list: string[], name: string | undefined, parent: string | undefined): boolean {
  return list.some((l) => l === name || l === parent);
}

let rekognition: RekognitionClient | null = null;
function client(): RekognitionClient {
  if (!rekognition) {
    rekognition = new RekognitionClient({
      region: process.env.CREATOR_GAMES_REKOGNITION_REGION || process.env.LOVE_REKOGNITION_REGION || "ap-south-1",
    });
  }
  return rekognition;
}

/** For tests: replace the photo check. */
let photoOverride: ((path: string, data: Buffer) => Promise<PhotoVerdict>) | null = null;
export function setPhotoCheckOverrideForTests(fn: typeof photoOverride): void {
  photoOverride = fn;
}

async function checkPhoto(mode: PhotoCheckMode, path: string, data: Buffer): Promise<PhotoVerdict> {
  if (photoOverride) return photoOverride(path, data);
  if (mode === "test") {
    const name = path.toLowerCase();
    if (name.includes("nsfw-test")) return "blocked";
    if (name.includes("unsure-test")) return "unsure";
    return "clean";
  }
  try {
    const res = await client().send(new DetectModerationLabelsCommand({ Image: { Bytes: data }, MinConfidence: 70 }));
    const labels = res.ModerationLabels || [];
    if (labels.some((l) => labelMatches(BLOCK_LABELS, l.Name, l.ParentName))) return "blocked";
    if (labels.some((l) => labelMatches(UNSURE_LABELS, l.Name, l.ParentName))) return "unsure";
    return "clean";
  } catch (err) {
    logError("Creator game photo check failed", { path, message: err instanceof Error ? err.message : String(err) });
    return "error";
  }
}

function extOf(path: string): string {
  const dot = path.lastIndexOf(".");
  return dot === -1 ? "" : path.slice(dot + 1).toLowerCase();
}

// ---- The check ---------------------------------------------------------------

export async function checkGameVersion(title: string, description: string, files: ZipFileEntry[]): Promise<CheckResult> {
  const nameWord = findAdultWord(`${title}\n${description}`);
  if (nameWord) {
    return { result: "blocked", note: "This game can't go on SkrimChat: its name or description has adult words." };
  }

  const unsure: string[] = [];

  // Words inside the game's own files go to a reviewer rather than blocking,
  // since game code can hold words out of context.
  let textBytes = 0;
  for (const f of files) {
    if (!TEXT_FILES.has(extOf(f.path))) continue;
    if (textBytes >= MAX_TEXT_BYTES_TOTAL) { unsure.push("The game has too much text to check automatically."); break; }
    const slice = f.data.subarray(0, Math.min(f.data.length, MAX_TEXT_BYTES_PER_FILE, MAX_TEXT_BYTES_TOTAL - textBytes));
    textBytes += slice.length;
    const word = findAdultWord(slice.toString("utf8"));
    if (word) { unsure.push(`Adult words were found in ${f.path.slice(0, 80)}.`); break; }
  }

  const unreadable = new Set<string>();
  for (const f of files) {
    const kind = UNREADABLE_PICTURES[extOf(f.path)];
    if (kind) unreadable.add(kind);
  }
  if (unreadable.size > 0) unsure.push(`The automatic check can't look at ${[...unreadable].join(", ")}.`);

  const photos = files.filter((f) => PHOTO_FILES.has(extOf(f.path)) && f.data.length >= MIN_PHOTO_BYTES);
  const mode = photoCheckMode();
  if (photos.length > 0) {
    if (mode === "off") {
      unsure.push("Pictures aren't checked automatically on this server.");
    } else if (photos.length > MAX_CHECKED_PHOTOS) {
      unsure.push(`The game has more than ${MAX_CHECKED_PHOTOS} pictures, too many to check automatically.`);
    } else {
      const big = photos.find((p) => p.data.length > MAX_PHOTO_BYTES);
      const toCheck = photos.filter((p) => p.data.length <= MAX_PHOTO_BYTES);
      if (big) unsure.push(`A picture is too big for the automatic check (${big.path.slice(0, 80)}).`);
      let blockedPath: string | null = null;
      let unsurePath: string | null = null;
      let errorPath: string | null = null;
      for (let i = 0; i < toCheck.length; i += PHOTO_CONCURRENCY) {
        const batch = toCheck.slice(i, i + PHOTO_CONCURRENCY);
        const verdicts = await Promise.all(batch.map((p) => checkPhoto(mode, p.path, p.data)));
        for (let j = 0; j < verdicts.length; j++) {
          const path = batch[j].path.slice(0, 80);
          if (verdicts[j] === "blocked" && blockedPath === null) blockedPath = path;
          if (verdicts[j] === "unsure" && unsurePath === null) unsurePath = path;
          if (verdicts[j] === "error" && errorPath === null) errorPath = path;
        }
        if (blockedPath !== null) break;
      }
      if (blockedPath !== null) {
        logInfo("Creator game blocked by the photo check", { path: blockedPath });
        return { result: "blocked", note: `This game can't go on SkrimChat: a picture looks like nudity or sexual content (${blockedPath}).` };
      }
      if (unsurePath !== null) unsure.push(`A picture needs a person to look at it (${unsurePath}).`);
      if (errorPath !== null) unsure.push(`The photo check couldn't read a picture (${errorPath}).`);
    }
  }

  if (unsure.length > 0) return { result: "unsure", note: `Waiting for a reviewer. ${unsure.join(" ")}` };
  return { result: "clean", note: null };
}
