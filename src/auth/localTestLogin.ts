// -----------------------------------------------------------------------------
// Local test login — run SkrimChat on your own computer (Docker) with NO AWS.
//
// Turned on with LOCAL_TEST_LOGIN=true (see config.ts: it refuses to start
// unless COGNITO_USER_POOL_ID is a local one, e.g. "local_test").
//
// - This server keeps its own RSA signing key in a file (made on first start,
//   LOCAL_TEST_LOGIN_KEY_FILE — keep it on a Docker volume so logins survive
//   restarts) and signs tokens that look exactly like Cognito's: an ACCESS
//   token (sub, client_id, token_use "access", username) for every API / WS
//   call, and an ID token (cognito:username, name, email) the app reads the
//   profile from. Issuer = the same derived issuer string as config.jwt, so
//   jwtVerifier.ts checks them with no special case — only the key source
//   differs (this file's key instead of Cognito's JWKS).
// - Tokens last 30 days (there is no refresh in local mode — log in again).
// - Nothing here is used when LOCAL_TEST_LOGIN is off (the default).
// -----------------------------------------------------------------------------
import { createPublicKey, generateKeyPairSync, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import jwt from "jsonwebtoken";
import { config } from "../config.js";
import { CognitoJwksClient } from "./cognitoJwksClient.js";
import { logInfo, logWarn } from "../logger.js";

export const LOCAL_KID = "local-test-1";
export const LOCAL_TOKEN_TTL_SEC = 30 * 24 * 3600;

/** Where JwtVerifier gets the public key for a token's `kid`. */
export interface SigningKeySource { getSigningKey(kid: string): Promise<string> }

let keys: { privateKey: string; publicKey: string } | null = null;
function localKeys() {
  if (keys) return keys;
  const file = config.localTestLogin.keyFile;
  if (existsSync(file)) {
    const privateKey = readFileSync(file, "utf8");
    keys = { privateKey, publicKey: createPublicKey(privateKey).export({ type: "spki", format: "pem" }).toString() };
  } else {
    const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const privateKey = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    try { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, privateKey, { mode: 0o600 }); }
    catch (err) { logWarn("Local test login: could not save the key file — logins will end when the server restarts", { file, message: err instanceof Error ? err.message : String(err) }); }
    keys = { privateKey, publicKey: pair.publicKey.export({ type: "spki", format: "pem" }).toString() };
    logInfo("Local test login: made a new signing key", { file });
  }
  return keys;
}
class LocalKeySource implements SigningKeySource {
  async getSigningKey(kid: string): Promise<string> {
    if (kid !== LOCAL_KID) throw new Error(`Unknown key id: ${kid}`);
    return localKeys().publicKey;
  }
}

/** The key source the JWT verifier should use: this server's own key in local test mode, Cognito's JWKS otherwise. */
export function makeSigningKeySource(): SigningKeySource {
  if (config.localTestLogin.enabled) {
    logWarn("LOCAL TEST LOGIN IS ON — anyone can log in by username. Only for running on your own computer, never for real users.");
    localKeys();
    return new LocalKeySource();
  }
  return new CognitoJwksClient(config.jwt.jwksUri);
}

/** Signs a Cognito-shaped access token + ID token for a local test user. */
export function signLocalTokens(user: { sub: string; username: string; displayName: string }) {
  const { privateKey } = localKeys();
  const base = { issuer: config.jwt.issuer, expiresIn: LOCAL_TOKEN_TTL_SEC, algorithm: "RS256" as const, keyid: LOCAL_KID, subject: user.sub };
  const accessToken = jwt.sign({ token_use: "access", client_id: config.jwt.audience, username: user.username, scope: "aws.cognito.signin.user.admin", jti: randomUUID() }, privateKey, base);
  const idToken = jwt.sign({
    token_use: "id", aud: config.jwt.audience, "cognito:username": user.username, preferred_username: user.username,
    name: user.displayName, email: `${user.username}@local.test`, email_verified: true, jti: randomUUID(),
  }, privateKey, base);
  return { accessToken, idToken, refreshToken: "local-test-login", expiresInSec: LOCAL_TOKEN_TTL_SEC };
}
