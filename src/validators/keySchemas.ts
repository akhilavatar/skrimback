// -----------------------------------------------------------------------------
// Input validation for the device & key-management HTTP routes
// (Encryption Phase E1 — src/keyRegistry.ts).
//
// Same conventions as src/validators/messageSchemas.ts (the WS message
// validators): plain zod object schemas, `safeParse`, bounded string
// lengths, regex-constrained ids. Key material is validated for FORMAT
// (base64, correct decoded byte length for its declared algorithm) here;
// actual signature verification lives in
// src/services/keyCryptoService.ts (it needs Node's `crypto`, not zod).
// -----------------------------------------------------------------------------

import { z } from "zod";
import {
  decodedByteLength,
  RAW_ED25519_PUBLIC_KEY_BYTES,
  RAW_ED25519_SIGNATURE_BYTES,
  RAW_X25519_PUBLIC_KEY_BYTES,
} from "../services/keyCryptoService.js";

const USER_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const DEVICE_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

const MAX_DEVICE_NAME_LEN = 128;
const MAX_DEVICE_TYPE_LEN = 32;
const MAX_PLATFORM_LEN = 32;

export const userIdSchema = z.string().regex(USER_ID_RE, "userId contains invalid characters or is too long");
export const deviceIdSchema = z.string().regex(DEVICE_ID_RE, "deviceId contains invalid characters or is too long");

/** A base64 string that decodes to exactly `expectedBytes` bytes. */
function fixedLengthBase64(expectedBytes: number, label: string) {
  return z
    .string()
    .regex(BASE64_RE, `${label} must be base64-encoded`)
    .refine((value) => decodedByteLength(value) === expectedBytes, {
      message: `${label} must decode to exactly ${expectedBytes} bytes`,
    });
}

export const ed25519PublicKeySchema = fixedLengthBase64(RAW_ED25519_PUBLIC_KEY_BYTES, "Ed25519 public key");
export const x25519PublicKeySchema = fixedLengthBase64(RAW_X25519_PUBLIC_KEY_BYTES, "X25519 public key");
export const ed25519SignatureSchema = fixedLengthBase64(RAW_ED25519_SIGNATURE_BYTES, "Ed25519 signature");

// A one-time prekey is itself just an X25519 public key.
export const oneTimePrekeySchema = x25519PublicKeySchema;

/**
 * A signed prekey submission: the X25519 public key itself, plus an
 * Ed25519 signature over its raw bytes made with the device's signing
 * identity key. The signature is verified against the device's
 * `signingIdentityPublicKey` by the route handler (keyCryptoService),
 * not here — this schema only checks shape/length.
 */
export const signedPrekeySubmissionSchema = z.object({
  publicKey: x25519PublicKeySchema,
  signature: ed25519SignatureSchema,
});

export const deviceRegisterSchema = z.object({
  userId: userIdSchema,
  deviceId: deviceIdSchema,
  deviceName: z.string().min(1).max(MAX_DEVICE_NAME_LEN),
  deviceType: z.string().min(1).max(MAX_DEVICE_TYPE_LEN),
  platform: z.string().min(1).max(MAX_PLATFORM_LEN),
  signingIdentityPublicKey: ed25519PublicKeySchema,
  identityPublicKey: x25519PublicKeySchema,
  signedPrekey: signedPrekeySubmissionSchema,
  oneTimePrekeys: z.array(oneTimePrekeySchema).max(1000).optional().default([]),
});

export const deviceRevokeSchema = z.object({
  userId: userIdSchema,
  deviceId: deviceIdSchema,
  reason: z.string().max(256).optional(),
});

export const devicesListQuerySchema = z.object({
  /** Ignored — GET /devices always lists the signed-in caller's own devices.
   *  (It used to be required, and the app never sent it, so every call
   *  failed with 400 and copying messages to your other devices broke.) */
  userId: userIdSchema.optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(20),
});

export const keysRotateSchema = z.object({
  userId: userIdSchema,
  deviceId: deviceIdSchema,
  signedPrekey: signedPrekeySubmissionSchema,
  reason: z.string().max(256).optional(),
});

/**
 * Optional device_id accepted on the pre-E1 routes (/register-key,
 * /keys/bundle, /keys/bundle/:userId, /keys/replenish, /key/:userId) for
 * backward compatibility — when omitted, keyRegistry.ts falls back to that
 * user's legacy default device id (see keyRegistry.ts's
 * `defaultDeviceId`).
 */
export const optionalDeviceIdSchema = deviceIdSchema.optional();

// Fix round 4 (SYS-B03): the pre-E1 write routes used to take any body.
/** Most one-time prekeys accepted in one request. */
export const MAX_ONE_TIME_PREKEYS_PER_REQUEST = 200;

export const registerKeySchema = z.object({
  publicKey: z.string().min(1).max(512).regex(BASE64_RE, "publicKey must be base64-encoded"),
  deviceId: optionalDeviceIdSchema,
});

export const keysBundleSchema = z.object({
  deviceId: optionalDeviceIdSchema,
  bundle: z.object({
    identityPublicKey: x25519PublicKeySchema,
    signingIdentityPublicKey: ed25519PublicKeySchema,
    signedPrekey: x25519PublicKeySchema,
    signedPreKeySignature: ed25519SignatureSchema,
    oneTimePrekeys: z.array(oneTimePrekeySchema).max(MAX_ONE_TIME_PREKEYS_PER_REQUEST).optional().default([]),
  }),
});

export const keysReplenishSchema = z.object({
  deviceId: optionalDeviceIdSchema,
  oneTimePrekeys: z.array(oneTimePrekeySchema).min(1).max(MAX_ONE_TIME_PREKEYS_PER_REQUEST),
});

export type DeviceRegisterInput = z.infer<typeof deviceRegisterSchema>;
export type DeviceRevokeInput = z.infer<typeof deviceRevokeSchema>;
export type DevicesListQuery = z.infer<typeof devicesListQuerySchema>;
export type KeysRotateInput = z.infer<typeof keysRotateSchema>;
