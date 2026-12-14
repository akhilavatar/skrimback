// -----------------------------------------------------------------------------
// Real JWT signing/verification for tests, against a real (locally
// generated, test-only) RSA keypair — the ONLY thing mocked is the network
// hop to Cognito's JWKS endpoint (via `nock`, intercepting Node's
// http/https module, which is exactly what jwks-rsa uses under the hood —
// see src/auth/cognitoJwksClient.ts). Everything downstream of that HTTP
// call (jwks-rsa's key parsing/caching, jsonwebtoken's signature/exp/nbf/
// issuer/algorithm verification, this repo's own JwtVerifier.verify —
// including its client_id-vs-audience check that's the actual mechanism
// distinguishing an access token from an id token) runs for real.
//
// Must be imported AFTER test/helpers/testEnv.ts has set
// COGNITO_REGION/COGNITO_USER_POOL_ID/COGNITO_APP_CLIENT_ID, since the
// issuer/jwksUri this file intercepts are derived from those same env vars
// by src/config.ts.
// -----------------------------------------------------------------------------

import { generateKeyPairSync, type KeyObject } from "node:crypto";
import jwt from "jsonwebtoken";
import nock from "nock";

export const TEST_REGION = "us-east-1";
export const TEST_USER_POOL_ID = "us-east-1_TESTPOOL01";
export const TEST_APP_CLIENT_ID = "test-app-client-id-0123456789";
export const TEST_ISSUER = `https://cognito-idp.${TEST_REGION}.amazonaws.com/${TEST_USER_POOL_ID}`;
const JWKS_HOST = `https://cognito-idp.${TEST_REGION}.amazonaws.com`;
const JWKS_PATH = `/${TEST_USER_POOL_ID}/.well-known/jwks.json`;

const KID = "test-signing-key-1";

let privateKey: KeyObject;
let publicJwk: Record<string, unknown>;

function ensureKeysGenerated(): void {
  if (privateKey) return;
  const { privateKey: priv, publicKey: pub } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  privateKey = priv;
  const jwk = pub.export({ format: "jwk" }) as Record<string, unknown>;
  publicJwk = { ...jwk, kid: KID, use: "sig", alg: "RS256" };
}

/**
 * Installs a persistent nock interceptor for this test-pool's JWKS
 * endpoint, serving the locally generated public key. Idempotent — safe to
 * call from every test file's beforeAll (nock.persist() + this function
 * only ever registers one interceptor per unique host+path, and repeat
 * calls just re-declare the same response).
 */
export function mockJwksEndpoint(): void {
  ensureKeysGenerated();
  nock(JWKS_HOST).persist().get(JWKS_PATH).reply(200, { keys: [publicJwk] });
}

export interface SignTokenOptions {
  subject: string;
  expiresInSec?: number;
  /** Override/omit fields for negative-path tests (e.g. a token with no client_id at all). */
  extraClaims?: Record<string, unknown>;
  /** Defaults to RS256 (Cognito's actual signing algorithm) — every real checkpoint accepts this. */
  algorithm?: "RS256";
}

/**
 * A real Cognito ACCESS token shape: `token_use: "access"`, `client_id`
 * (not `aud`) carrying the intended-audience claim — this is what
 * src/auth/jwtVerifier.ts's `payload.client_id !== audience` check reads.
 */
export function signAccessToken(opts: SignTokenOptions): string {
  ensureKeysGenerated();
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: opts.subject,
    token_use: "access",
    client_id: TEST_APP_CLIENT_ID,
    iat: now,
    jti: `test-jti-${Math.random().toString(36).slice(2)}`,
    ...opts.extraClaims,
  };
  return jwt.sign(payload, privateKey, {
    algorithm: opts.algorithm ?? "RS256",
    keyid: KID,
    issuer: TEST_ISSUER,
    expiresIn: opts.expiresInSec ?? 3600,
  });
}

/**
 * A real Cognito ID token shape: `token_use: "id"`, `aud` (not
 * `client_id`) carrying the intended-audience claim, plus the usual
 * profile-ish claims an ID token carries that an access token doesn't.
 * Deliberately has NO `client_id` claim at all (real Cognito ID tokens
 * don't carry one) — this is exactly what should make
 * JwtVerifier.verify's `payload.client_id !== audience` check reject it
 * (`undefined !== audience`), the mechanism Part 1 tests against.
 */
export function signIdToken(opts: SignTokenOptions): string {
  ensureKeysGenerated();
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: opts.subject,
    token_use: "id",
    aud: TEST_APP_CLIENT_ID,
    email: `${opts.subject}@example.test`,
    iat: now,
    ...opts.extraClaims,
  };
  return jwt.sign(payload, privateKey, {
    algorithm: opts.algorithm ?? "RS256",
    keyid: KID,
    issuer: TEST_ISSUER,
    expiresIn: opts.expiresInSec ?? 3600,
    // `aud` is already set directly on the payload above (jsonwebtoken
    // refuses to sign if both the payload AND the `audience` option try to
    // set it).
  });
}
