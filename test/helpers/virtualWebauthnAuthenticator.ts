// -----------------------------------------------------------------------------
// A minimal, REAL (not mocked) virtual WebAuthn authenticator for testing
// src/veilWebauthnRegistry.ts's registration/authentication ceremony
// end-to-end without a real browser or physical authenticator — the same
// "virtual authenticator" idea WebAuthn test suites commonly use (e.g. the
// Chrome DevTools Protocol's WebAuthn domain), hand-rolled here since no
// such tool is scriptable from a plain Node test process.
//
// Generates a real P-256 (ES256) keypair via node:crypto, hand-builds the
// small, fixed-shape CBOR structures WebAuthn needs (an attestationObject
// with fmt "none" for registration; no CBOR at all is needed for an
// assertion), and produces REAL DER-encoded ECDSA signatures over the
// exact bytes (authenticatorData + SHA-256(clientDataJSON)) the WebAuthn
// spec defines — @simplewebauthn/server's verifyRegistrationResponse/
// verifyAuthenticationResponse decode and cryptographically verify these
// exactly as they would a real browser's output.
//
// Deliberately NOT a general CBOR/COSE library — every structure below has
// a small, fixed shape (a 3-key attestation object, a 5-key EC2 COSE
// public key), so the bytes are assembled directly rather than via a
// generic encoder.
// -----------------------------------------------------------------------------

import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";

function cborTextString(s: string): Buffer {
  const bytes = Buffer.from(s, "utf8");
  if (bytes.length >= 24) throw new Error("cborTextString: only short strings supported");
  return Buffer.concat([Buffer.from([0x60 | bytes.length]), bytes]);
}

function cborByteString(bytes: Buffer): Buffer {
  if (bytes.length < 24) return Buffer.concat([Buffer.from([0x40 | bytes.length]), bytes]);
  if (bytes.length < 256) return Buffer.concat([Buffer.from([0x58, bytes.length]), bytes]);
  const len = Buffer.alloc(2);
  len.writeUInt16BE(bytes.length);
  return Buffer.concat([Buffer.from([0x59]), len, bytes]);
}

/** Small, non-negative integer (major type 0) — only used here for values < 24. */
function cborUint(n: number): Buffer {
  if (n >= 24 || n < 0) throw new Error("cborUint: only 0-23 supported");
  return Buffer.from([n]);
}

/** Small negative integer (major type 1), encoded as -1-n — only used here for values in [-24, -1]. */
function cborNegInt(n: number): Buffer {
  if (n > -1 || n < -24) throw new Error("cborNegInt: only -1..-24 supported");
  return Buffer.from([0x20 | (-1 - n)]);
}

interface EcPublicKeyCoords {
  x: Buffer;
  y: Buffer;
}

function extractEcCoords(publicKey: KeyObject): EcPublicKeyCoords {
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  return { x: Buffer.from(jwk.x, "base64url"), y: Buffer.from(jwk.y, "base64url") };
}

/** COSE_Key map for an ES256 (P-256) EC2 public key: {1: 2, 3: -7, -1: 1, -2: x, -3: y}. */
function buildCosePublicKey(publicKey: KeyObject): Buffer {
  const { x, y } = extractEcCoords(publicKey);
  return Buffer.concat([
    Buffer.from([0xa5]), // map, 5 entries
    cborUint(1),
    cborUint(2), // kty: EC2
    cborUint(3),
    cborNegInt(-7), // alg: ES256
    cborNegInt(-1),
    cborUint(1), // crv: P-256
    cborNegInt(-2),
    cborByteString(x),
    cborNegInt(-3),
    cborByteString(y),
  ]);
}

function rpIdHash(rpId: string): Buffer {
  return createHash("sha256").update(rpId, "utf8").digest();
}

export interface VirtualCredential {
  credentialIdB64Url: string;
  privateKey: KeyObject;
  publicKey: KeyObject;
  counter: number;
}

export function createVirtualCredential(): VirtualCredential {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  return {
    credentialIdB64Url: randomBytes(32).toString("base64url"),
    privateKey,
    publicKey,
    counter: 0,
  };
}

function clientDataJSON(type: "webauthn.create" | "webauthn.get", challengeB64Url: string, origin: string): Buffer {
  return Buffer.from(JSON.stringify({ type, challenge: challengeB64Url, origin, crossOrigin: false }), "utf8");
}

/** Builds a full RegistrationResponseJSON-shaped object (as `unknown`, matching how the real route body is validated opaquely). */
export function buildRegistrationResponse(cred: VirtualCredential, challengeB64Url: string, rpId: string, origin: string): unknown {
  const credentialIdBytes = Buffer.from(cred.credentialIdB64Url, "base64url");

  const flags = 0b01000101; // UP=1, UV=1, AT=1
  const counter = Buffer.alloc(4); // 0
  const aaguid = Buffer.alloc(16); // all-zero, unattested authenticator
  const credIdLen = Buffer.alloc(2);
  credIdLen.writeUInt16BE(credentialIdBytes.length);
  const cosePublicKey = buildCosePublicKey(cred.publicKey);

  const authData = Buffer.concat([rpIdHash(rpId), Buffer.from([flags]), counter, aaguid, credIdLen, credentialIdBytes, cosePublicKey]);

  const attestationObject = Buffer.concat([
    Buffer.from([0xa3]), // map, 3 entries: fmt, attStmt, authData
    cborTextString("fmt"),
    cborTextString("none"),
    cborTextString("attStmt"),
    Buffer.from([0xa0]), // empty map
    cborTextString("authData"),
    cborByteString(authData),
  ]);

  const cdj = clientDataJSON("webauthn.create", challengeB64Url, origin);

  return {
    id: cred.credentialIdB64Url,
    rawId: cred.credentialIdB64Url,
    response: {
      clientDataJSON: cdj.toString("base64url"),
      attestationObject: attestationObject.toString("base64url"),
    },
    clientExtensionResults: {},
    type: "public-key",
  };
}

/** Builds a full AuthenticationResponseJSON-shaped object, signed for real with the credential's own private key. */
export function buildAuthenticationResponse(
  cred: VirtualCredential,
  challengeB64Url: string,
  rpId: string,
  origin: string,
  signCounter: number,
): unknown {
  const flags = 0b00000101; // UP=1, UV=1, AT=0
  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(signCounter);
  const authenticatorData = Buffer.concat([rpIdHash(rpId), Buffer.from([flags]), counter]);

  const cdj = clientDataJSON("webauthn.get", challengeB64Url, origin);
  const clientDataHash = createHash("sha256").update(cdj).digest();

  const signer = createSign("SHA256");
  signer.update(Buffer.concat([authenticatorData, clientDataHash]));
  signer.end();
  const signature = signer.sign(cred.privateKey); // DER-encoded ECDSA signature, per the WebAuthn spec

  return {
    id: cred.credentialIdB64Url,
    rawId: cred.credentialIdB64Url,
    response: {
      clientDataJSON: cdj.toString("base64url"),
      authenticatorData: authenticatorData.toString("base64url"),
      signature: signature.toString("base64url"),
    },
    clientExtensionResults: {},
    type: "public-key",
  };
}
