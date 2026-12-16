// -----------------------------------------------------------------------------
// src/services/backupCodeService.ts
//
// Phase 8 part 2: account-recovery backup codes. Storage, hashing, and
// single-use redemption. `user_id` throughout is the Cognito `sub` — same
// convention as devices/prekey_bundles/key_rotation_history (E1).
//
// Hashing: Node's built-in `crypto.scrypt` (no new dependency — same
// "Node's own `crypto`, not a new library" convention
// src/services/keyCryptoService.ts already uses for Ed25519 verification).
// Each code gets its own random salt; the plaintext is generated with
// enough entropy (10 chars from a 32-symbol alphabet, ~50 bits) that
// scrypt here is defense-in-depth on top of already-strong randomness,
// not the sole brute-force defense — the redeem route's rate limiting
// (src/backupCodeRegistry.ts) is the primary defense against online
// guessing, since scrypt cost alone can't stop that.
//
// Plaintext codes are NEVER stored — `generateBackupCodes` is the only
// function that ever sees them, and it hands them back to its caller
// exactly once. Everything else in this file only ever touches hashes.
// -----------------------------------------------------------------------------

import { randomBytes, randomInt, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { pool } from "../db/pool.js";
import { logAudit } from "../logger.js";

const scrypt = promisify(scryptCallback) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number },
) => Promise<Buffer>;

// 32 symbols, excludes visually-ambiguous characters (0/O, 1/I/L).
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 10; // ~50 bits of entropy (log2(32) * 10)
const CODE_GROUP_SIZE = 5; // displayed as "XXXXX-XXXXX"

export const BACKUP_CODE_COUNT = 10;

const SCRYPT_KEYLEN = 64;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };

function generateRawCode(): string {
  let raw = "";
  for (let i = 0; i < CODE_LENGTH; i++) {
    raw += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return raw;
}

function formatCode(raw: string): string {
  const groups: string[] = [];
  for (let i = 0; i < raw.length; i += CODE_GROUP_SIZE) {
    groups.push(raw.slice(i, i + CODE_GROUP_SIZE));
  }
  return groups.join("-");
}

/**
 * Strips formatting/whitespace and uppercases, so "abcde-12345",
 * "ABCDE12345", and "abcde 12345" (however a user re-types a displayed
 * code) all normalize to the same comparison value. Applied both when
 * hashing at generation time and when verifying a redeemed candidate.
 */
export function normalizeCode(input: string): string {
  return input.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

async function hashCode(normalizedCode: string): Promise<{ hash: string; salt: string }> {
  const salt = randomBytes(16);
  const derived = await scrypt(normalizedCode, salt, SCRYPT_KEYLEN, SCRYPT_PARAMS);
  return { hash: derived.toString("hex"), salt: salt.toString("hex") };
}

async function verifyCode(normalizedCode: string, saltHex: string, hashHex: string): Promise<boolean> {
  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(hashHex, "hex");
  const derived = await scrypt(normalizedCode, salt, expected.length, SCRYPT_PARAMS);
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

/**
 * (Re)generates a user's ENTIRE backup-code set: any previous set (used or
 * unused) is deleted first, in the same transaction as the new inserts —
 * one active set at a time, matching this feature's documented
 * regenerate-invalidates-old-set requirement, not an accumulating pile.
 * Returns the BACKUP_CODE_COUNT plaintext, formatted codes — this is the
 * only place they ever exist outside the caller's one-time response.
 */
export async function generateBackupCodes(userId: string): Promise<string[]> {
  const rawCodes = Array.from({ length: BACKUP_CODE_COUNT }, () => generateRawCode());
  const hashed = await Promise.all(rawCodes.map((raw) => hashCode(normalizeCode(raw))));

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM backup_codes WHERE user_id = $1", [userId]);
    for (const { hash, salt } of hashed) {
      await client.query("INSERT INTO backup_codes (user_id, code_hash, code_salt) VALUES ($1, $2, $3)", [
        userId,
        hash,
        salt,
      ]);
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  logAudit("backup_codes_generated", { userId, count: BACKUP_CODE_COUNT }, true);
  return rawCodes.map(formatCode);
}

export interface BackupCodeStatus {
  totalRemaining: number;
  totalGenerated: number;
  generatedAt: string | null;
}

export async function getBackupCodeStatus(userId: string): Promise<BackupCodeStatus> {
  const result = await pool.query<{ used_at: string | null; created_at: string }>(
    "SELECT used_at, created_at FROM backup_codes WHERE user_id = $1",
    [userId],
  );
  const rows = result.rows;
  const totalGenerated = rows.length;
  const totalRemaining = rows.filter((r) => r.used_at === null).length;
  const generatedAt =
    rows.length > 0 ? rows.reduce((min, r) => (r.created_at < min ? r.created_at : min), rows[0].created_at) : null;
  return { totalRemaining, totalGenerated, generatedAt };
}

interface BackupCodeRow {
  id: number;
  code_hash: string;
  code_salt: string;
}

/**
 * Verifies `candidateCode` against `userId`'s outstanding (unused) backup
 * codes and, on a match, marks that ONE code used — single-use, enforced
 * at the query level. `SELECT ... FOR UPDATE` locks every unused row for
 * this user for the duration of the verification loop (CPU-bound scrypt
 * calls, not a network call — brief), so a concurrent redemption attempt
 * for the SAME user serializes behind this one rather than racing it;
 * that's an acceptable, simple correctness guarantee for a low-frequency
 * recovery operation, not a hot path that needs finer-grained locking.
 * Returns true if a code was consumed, false if no match — "no match" is a
 * normal, expected outcome (wrong code), not an error.
 */
export async function redeemBackupCode(userId: string, candidateCode: string): Promise<boolean> {
  return (await redeemBackupCodeReturningId(userId, candidateCode)) !== null;
}

/**
 * Medium round 11 (TRM-B10): gives a code back if the password reset that
 * used it failed for a reason that's the server's to judge (a weak new
 * password), so the person isn't left one code short. Only the row that was
 * just used, and only if it was used in the last few minutes.
 */
export async function releaseBackupCode(userId: string, codeId: number): Promise<void> {
  await pool.query(
    "UPDATE backup_codes SET used_at = NULL WHERE id = $1 AND user_id = $2 AND used_at > now() - interval '5 minutes'",
    [codeId, userId],
  );
}

export async function redeemBackupCodeReturningId(userId: string, candidateCode: string): Promise<number | null> {
  const normalized = normalizeCode(candidateCode);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query<BackupCodeRow>(
      "SELECT id, code_hash, code_salt FROM backup_codes WHERE user_id = $1 AND used_at IS NULL FOR UPDATE",
      [userId],
    );

    let matchedId: number | null = null;
    for (const row of result.rows) {
      if (await verifyCode(normalized, row.code_salt, row.code_hash)) {
        matchedId = row.id;
        break;
      }
    }

    if (matchedId === null) {
      await client.query("ROLLBACK");
      return null;
    }

    await client.query("UPDATE backup_codes SET used_at = now() WHERE id = $1", [matchedId]);
    await client.query("COMMIT");
    return matchedId;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Durable audit trail (backup_code_audit_logs) + the same structured
 * `logAudit` log stream device_audit_logs' writer already uses. `userId`
 * is usually a real Cognito `sub`, but for a "no such account" outcome
 * (src/backupCodeRegistry.ts's redeem handler) there IS no sub to log —
 * that one caller passes the raw, lowercased username string it was given
 * instead, which is fine for an internal audit trail (usernames aren't
 * secrets the way codes/passwords are) but worth noting since it's the one
 * case this column doesn't hold an actual sub.
 */
export async function logBackupCodeAudit(
  userId: string,
  action: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await pool.query("INSERT INTO backup_code_audit_logs (user_id, action, metadata) VALUES ($1, $2, $3::jsonb)", [
    userId,
    action,
    JSON.stringify(metadata),
  ]);
  logAudit(`backup_code_${action}`, { userId, ...metadata }, true);
}
