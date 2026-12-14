// -----------------------------------------------------------------------------
// Production JWT verification (AWS Cognito, JWKS-based).
//
// Security notes:
//  - We NEVER call jwt.verify() with a multi-algorithm allowlist against a
//    single key. Instead we read the (unverified) header first to see which
//    algorithm the token claims to use, confirm that algorithm is one we
//    actually support (RS256 or ES256), resolve the *specific* signing key
//    for that token's `kid` (key id) from Cognito's JWKS endpoint, and then
//    verify with `algorithms: [thatExactAlg]`. This closes the classic
//    "alg confusion" attack (e.g. a token modified to say alg: HS256,
//    signed with an RSA public key used as an HMAC secret) that a naive
//    `algorithms: ['RS256','ES256']` call is NOT sufficient to prevent on
//    its own if verify() is ever misconfigured elsewhere.
//  - Keys are never configured statically: they're fetched live from
//    Cognito's JWKS endpoint (via CognitoJwksClient / `jwks-rsa`), cached,
//    and looked up by `kid` — so key rotation on Cognito's side is handled
//    automatically instead of silently breaking verification.
//  - Signature, expiration (exp), not-before (nbf), issuer, and audience are
//    all verified by jsonwebtoken's `verify()` — we don't reimplement that
//    logic. `iat` is present on every well-formed token by construction;
//    we don't reject based on it beyond what `verify()` already enforces.
//  - We accept Cognito *access* tokens (see config.COGNITO_TOKEN_USE) and
//    verify the `client_id` claim against the configured
//    COGNITO_APP_CLIENT_ID, rather than the `aud` claim used by ID tokens.
//  - Identity (`sub`) is only ever trusted from here — nowhere else in the
//    codebase should treat a client-supplied `userId` field as authoritative.
// -----------------------------------------------------------------------------

import jwt from "jsonwebtoken";
import type { JwtConfig, SupportedJwtAlgorithm } from "../config.js";
import { AuthError, type AuthenticatedUser, type JwtClaims } from "../types/auth.types.js";
import { sessionKeyOf, type TokenRevocationChecker } from "./revocation.js";
import type { SigningKeySource } from "./localTestLogin.js";
import { logWarn } from "../logger.js";

const SUPPORTED_ALGORITHMS: SupportedJwtAlgorithm[] = ["RS256", "ES256"];

export class JwtVerifier {
  constructor(
    private readonly jwtConfig: JwtConfig,
    private readonly revocationChecker: TokenRevocationChecker,
    private readonly jwksClient: SigningKeySource, // Cognito's JWKS, or this server's own key in local test mode (localTestLogin.ts)
  ) {}

  async verify(token: string): Promise<AuthenticatedUser> {
    if (!token || typeof token !== "string") {
      throw new AuthError("missing_token", "No token supplied.");
    }

    const decoded = jwt.decode(token, { complete: true });
    if (!decoded || typeof decoded === "string" || !decoded.header?.alg) {
      throw new AuthError("malformed_token", "Token could not be decoded.");
    }

    const alg = decoded.header.alg as string;
    if (!SUPPORTED_ALGORITHMS.includes(alg as SupportedJwtAlgorithm)) {
      throw new AuthError("unsupported_algorithm", `Unsupported JWT algorithm: ${alg}`);
    }

    const kid = decoded.header.kid;
    if (!kid || typeof kid !== "string") {
      throw new AuthError("malformed_token", "Token header is missing a `kid` (key id).");
    }

    let key: string;
    try {
      key = await this.jwksClient.getSigningKey(kid);
    } catch (err) {
      logWarn("Failed to resolve JWKS signing key", {
        kid,
        message: err instanceof Error ? err.message : String(err),
      });
      throw new AuthError("unsupported_algorithm", `No verification key available for kid: ${kid}`);
    }

    let payload: JwtClaims;
    try {
      payload = jwt.verify(token, key, {
        algorithms: [alg as SupportedJwtAlgorithm], // pinned to the single algorithm the header declared
        issuer: this.jwtConfig.issuer,
        clockTolerance: this.jwtConfig.clockToleranceSec,
      }) as JwtClaims;
    } catch (err) {
      throw this.mapVerifyError(err);
    }

    // Cognito access tokens carry the intended-audience as `client_id`, not
    // `aud` (that's an ID-token claim). jsonwebtoken's `audience` option
    // checks `aud`, so we check `client_id` ourselves here.
    if (payload.client_id !== this.jwtConfig.audience) {
      throw new AuthError("invalid_audience", "Token client_id does not match the configured app client.");
    }

    if (!payload.sub || typeof payload.sub !== "string") {
      throw new AuthError("malformed_token", "Token is missing a valid `sub` (user id) claim.");
    }

    const revoked = await this.revocationChecker.isRevoked({ jti: payload.jti, userId: payload.sub, sessionKey: sessionKeyOf(payload) });
    if (revoked) {
      throw new AuthError("revoked", "Token has been revoked.");
    }

    return { userId: payload.sub, claims: payload };
  }

  private mapVerifyError(err: unknown): AuthError {
    if (err instanceof jwt.TokenExpiredError) {
      return new AuthError("expired", "Token has expired.");
    }
    if (err instanceof jwt.NotBeforeError) {
      return new AuthError("not_yet_valid", "Token is not yet valid (nbf).");
    }
    if (err instanceof jwt.JsonWebTokenError) {
      const msg = err.message.toLowerCase();
      if (msg.includes("audience")) return new AuthError("invalid_audience", "Token audience is invalid.");
      if (msg.includes("issuer")) return new AuthError("invalid_issuer", "Token issuer is invalid.");
      return new AuthError("invalid_signature", "Token signature is invalid.");
    }
    logWarn("Unexpected error while verifying JWT", { message: err instanceof Error ? err.message : String(err) });
    return new AuthError("unknown", "Token could not be verified.");
  }
}
