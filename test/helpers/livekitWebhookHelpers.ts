// -----------------------------------------------------------------------------
// Signs a fake LiveKit webhook payload the same way LiveKit's own server
// does, for driving real signature-verification tests against
// src/livekitWebhook.ts's POST /webhooks/livekit — see that file's
// WebhookReceiver.receive() call, and node_modules/livekit-server-sdk's own
// WebhookReceiver.test.ts, which this mirrors: sha256 = base64(sha256(body)),
// carried as a claim on a JWT (AccessToken) signed with the SAME apiKey/
// apiSecret pair the receiver verifies against (test/helpers/testEnv.ts's
// LIVEKIT_API_KEY/LIVEKIT_API_SECRET).
// -----------------------------------------------------------------------------

import { createHash } from "node:crypto";
import { AccessToken } from "livekit-server-sdk";

const LIVEKIT_API_KEY = "test-livekit-api-key";
const LIVEKIT_API_SECRET = "test-livekit-api-secret-0123456789";

export function shaOf(body: string): string {
  return createHash("sha256").update(body).digest("base64");
}

/** Returns { body, authHeader } for a genuinely validly-signed webhook payload. */
export async function signWebhookPayload(payload: unknown, apiSecret: string = LIVEKIT_API_SECRET): Promise<{ body: string; authHeader: string }> {
  const body = JSON.stringify(payload);
  const token = new AccessToken(LIVEKIT_API_KEY, apiSecret);
  token.sha256 = shaOf(body);
  const authHeader = await token.toJwt();
  return { body, authHeader };
}
