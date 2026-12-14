// -----------------------------------------------------------------------------
// Auth-related types.
//
// `JwtClaims` documents the *expected* payload shape issued by the auth
// service upstream of this signaling server. `rooms` is an optional
// authorization claim (see config.enforceRoomClaim / roomAuthorization.ts)
// listing the room ids this token holder is currently allowed to join.
// -----------------------------------------------------------------------------

export interface JwtClaims {
  /** Subject — the authenticated user id. This is the ONLY source of truth for userId. */
  sub: string;
  iss: string;
  /**
   * Cognito *access* tokens (the token type this server accepts — see
   * config.COGNITO_TOKEN_USE) carry the intended-audience as `client_id`,
   * not `aud`. We verify this against COGNITO_APP_CLIENT_ID.
   */
  client_id: string;
  /** Present on Cognito ID tokens; not used for verification here (see `client_id` above). */
  aud?: string | string[];
  exp: number;
  iat: number;
  nbf?: number;
  /** JWT ID, used for revocation lookups. */
  jti?: string;
  /** Optional authorization claim: room ids this user may join right now. */
  rooms?: string[];
  [key: string]: unknown;
}

export interface AuthenticatedUser {
  userId: string;
  claims: JwtClaims;
}

export type AuthFailureReason =
  | "missing_token"
  | "malformed_token"
  | "unsupported_algorithm"
  | "invalid_signature"
  | "expired"
  | "not_yet_valid"
  | "invalid_issuer"
  | "invalid_audience"
  | "revoked"
  | "unknown";

export class AuthError extends Error {
  readonly reason: AuthFailureReason;

  constructor(reason: AuthFailureReason, message: string) {
    super(message);
    this.name = "AuthError";
    this.reason = reason;
  }
}
