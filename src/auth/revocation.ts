// -----------------------------------------------------------------------------
// Token revocation.
//
// Phase 1 ships an interface + a no-op implementation only ("prepare
// interface", per spec) — there's no shared store (Redis) yet to hold a
// revocation list. jwtVerifier.ts depends on this interface, not a
// concrete implementation, so Phase 2 can inject a Redis-backed
// RevocationChecker (e.g. checking `jti` against a "revoked" SET) without
// touching the verifier itself.
// -----------------------------------------------------------------------------

export interface TokenRevocationChecker {
  isRevoked(params: { jti: string | undefined; userId: string }): Promise<boolean>;
}

export class NoopRevocationChecker implements TokenRevocationChecker {
  async isRevoked(): Promise<boolean> {
    return false;
  }
}
