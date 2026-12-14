// -----------------------------------------------------------------------------
// Key-format and signature verification helpers (Encryption Phase E1).
//
// Scope reminder: this is key INFRASTRUCTURE only — verifying that a
// client-submitted signed prekey is actually signed by the identity key the
// client claims owns it, and that submitted keys are the right length for
// their declared algorithm. This module does NOT implement X3DH, the
// Double Ratchet, Sender Keys, MLS, or any message/call encryption — it has
// no notion of sessions, ratchets, or ciphertext.
//
// All key material here is treated as opaque, base64-encoded raw bytes:
//   - Ed25519 public keys / X25519 public keys: 32 raw bytes.
//   - Ed25519 signatures: 64 raw bytes.
// The server NEVER generates key material — every key and signature
// originates on the client (see skrimchat-app's src/lib/e2e/keyStorage.ts)
// and is only verified/stored here.
// -----------------------------------------------------------------------------

import { createPublicKey, verify as verifySignature, type KeyObject } from "node:crypto";

export const RAW_ED25519_PUBLIC_KEY_BYTES = 32;
export const RAW_X25519_PUBLIC_KEY_BYTES = 32;
export const RAW_ED25519_SIGNATURE_BYTES = 64;

/**
 * Decodes a base64 string and returns its byte length, or `undefined` if
 * the input isn't valid base64 at all (rather than throwing) so callers can
 * fold this into a validation error message.
 */
export function decodedByteLength(base64: string): number | undefined {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 !== 0) {
    return undefined;
  }
  try {
    return Buffer.from(base64, "base64").length;
  } catch {
    return undefined;
  }
}

function base64UrlFromBytes(bytes: Buffer): string {
  return bytes.toString("base64url");
}

/**
 * Builds a Node `KeyObject` for a raw Ed25519 public key by wrapping it in
 * a JWK (`{kty:"OKP", crv:"Ed25519", x:<raw key, base64url>}`) — Node's
 * `crypto.createPublicKey` accepts that form directly, so no DER/SPKI
 * prefix-wrangling is needed for raw WebCrypto-exported public keys.
 */
function ed25519PublicKeyFromRaw(rawPublicKey: Buffer): KeyObject {
  return createPublicKey({
    key: {
      kty: "OKP",
      crv: "Ed25519",
      x: base64UrlFromBytes(rawPublicKey),
    },
    format: "jwk",
  });
}

/**
 * Verifies that `signatureBase64` is a valid Ed25519 signature, made by the
 * private key corresponding to `signingPublicKeyBase64`, over the exact
 * bytes of `signedDataBase64`.
 *
 * Used to verify that a submitted signed prekey (or rotated prekey) was
 * actually signed by the device's own identity signing key — never to
 * verify anything about message/call content (out of scope for E1).
 *
 * @returns false (never throws) on any malformed input or verification
 * failure, so callers can treat "couldn't verify" and "verification
 * failed" the same way (reject the request).
 */
export function verifyEd25519Signature(
  signingPublicKeyBase64: string,
  signedDataBase64: string,
  signatureBase64: string,
): boolean {
  try {
    const publicKeyBytes = Buffer.from(signingPublicKeyBase64, "base64");
    const dataBytes = Buffer.from(signedDataBase64, "base64");
    const signatureBytes = Buffer.from(signatureBase64, "base64");

    if (publicKeyBytes.length !== RAW_ED25519_PUBLIC_KEY_BYTES) return false;
    if (signatureBytes.length !== RAW_ED25519_SIGNATURE_BYTES) return false;

    const publicKey = ed25519PublicKeyFromRaw(publicKeyBytes);
    // Ed25519 is used as a one-shot (PureEdDSA) signature scheme — Node's
    // `crypto.verify` takes a `null` algorithm for it (no separate digest
    // step is applied by the caller; that's internal to Ed25519 itself).
    return verifySignature(null, dataBytes, publicKey, signatureBytes);
  } catch {
    return false;
  }
}
