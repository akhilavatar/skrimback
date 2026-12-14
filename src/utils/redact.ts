// -----------------------------------------------------------------------------
// Log redaction.
//
// Anything passed as `meta` to the structured logger goes through this
// before it's serialized, so a call site accidentally passing a whole
// message object (which may contain a JWT, SDP, or ICE candidate) doesn't
// leak sensitive data into logs.
// -----------------------------------------------------------------------------

const SENSITIVE_KEYS = new Set([
  "token",
  "authorization",
  "jwt",
  "accesstoken",
  "refreshtoken",
  "sdp",
  "candidate",
  "password",
  "secret",
  "privatekey",
  "identityprivatekey",
  "signedprekey",
  "onetimeprekeys",
]);

const MAX_DEPTH = 4;

export function redact<T>(value: T, depth = 0): T {
  if (value === null || value === undefined) return value;
  if (depth >= MAX_DEPTH) return "[REDACTED:DEPTH]" as unknown as T;

  if (Array.isArray(value)) {
    return value.map((item) => redact(item, depth + 1)) as unknown as T;
  }

  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(key.toLowerCase())) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redact(val, depth + 1);
      }
    }
    return out as unknown as T;
  }

  return value;
}
