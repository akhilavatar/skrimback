// -----------------------------------------------------------------------------
// Standardized error shape used by both the HTTP centralized error handler
// and WebSocket error frames, so clients can branch on a stable `code`
// instead of parsing human-readable `message` strings.
// -----------------------------------------------------------------------------

export type ErrorCode =
  | "UNAUTHENTICATED"
  | "UNAUTHORIZED"
  | "VALIDATION_ERROR"
  | "RATE_LIMITED"
  | "UNSUPPORTED_MESSAGE_TYPE"
  | "PAYLOAD_TOO_LARGE"
  | "NOT_FOUND"
  | "INTERNAL_ERROR";

export interface StandardError {
  code: ErrorCode;
  message: string;
  requestId?: string;
}
