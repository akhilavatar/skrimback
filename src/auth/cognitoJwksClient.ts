// -----------------------------------------------------------------------------
// AWS Cognito JWKS client.
//
// Wraps the `jwks-rsa` library (purpose-built for fetching/caching a JWKS
// endpoint's signing keys and handling rotation) so `jwtVerifier.ts` can
// resolve a signing key by the token's `kid` header claim without knowing
// anything about HTTP fetching, caching, or rate limiting itself.
//
// Why `jwks-rsa` instead of hand-rolling this:
//  - Cognito rotates its signing keys periodically. A verifier that reads a
//    key once from a static config value (the old approach) will silently
//    start rejecting all valid tokens the moment rotation happens, with no
//    automatic recovery. Fetching live from the JWKS endpoint and caching
//    with a sane TTL means rotation is handled transparently.
//  - `jwks-rsa`'s built-in rate limiter protects the JWKS endpoint (and
//    this service) from being hammered if a burst of tokens arrives with
//    unknown/invalid `kid` values (e.g. a malicious client submitting
//    tokens with bogus `kid` headers to force cache-miss lookups).
//
// Cognito's JWKS public keys are public by design (that's the point of a
// JWKS endpoint) — nothing here is a secret, so there's no Secrets Manager
// involvement for this client. See config.ts for the broader note on where
// actual secrets (Phase 6b/6c: Postgres, Redis) must come from instead.
// -----------------------------------------------------------------------------

import jwksClient, { type JwksClient } from "jwks-rsa";

export class CognitoJwksClient {
  private readonly client: JwksClient;

  constructor(jwksUri: string) {
    this.client = jwksClient({
      jwksUri,
      cache: true,
      cacheMaxAge: 10 * 60 * 1000, // 10 minutes — sane default cache TTL for signing keys
      rateLimit: true,
      jwksRequestsPerMinute: 10, // protects the JWKS endpoint from a burst of unknown-`kid` lookups
      timeout: 5000,
    });
  }

  /**
   * Resolve the PEM-encoded public key for a given `kid`. Throws if the
   * `kid` is unknown or the JWKS endpoint can't be reached — callers (the
   * verifier) are responsible for translating that into an AuthError
   * rather than letting it crash the process.
   */
  async getSigningKey(kid: string): Promise<string> {
    const key = await this.client.getSigningKey(kid);
    return key.getPublicKey();
  }
}
