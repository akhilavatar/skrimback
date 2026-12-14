// -----------------------------------------------------------------------------
// Mocks AWS Cognito's AdminGetUser Admin API for tests that need
// resolveCognitoUser (src/services/cognitoAdminService.ts) to actually
// succeed. No such mocking existed anywhere in this repo before
// test/part6-user-resolve.test.ts (see that file) — every OTHER caller of
// the Cognito Admin API surface in this suite (e.g. Part 2's
// qr-pairing-start test, which calls resolveUsernameForSub) deliberately
// asserts only "fails fast with a named error", since no AWS credentials
// are configured in this test environment at all.
//
// Real AWS SDK v3 request signing needs REAL (if fake-valued) static
// credentials to resolve before it will even attempt a network call —
// without them, the SDK's CredentialsProviderError throws client-side, and
// nock never sees a request to intercept. installCognitoAdminMock() sets
// throwaway AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY env vars (`fromEnv()`
// is first in the SDK's default Node credential-provider chain, so this
// resolves instantly with no network round trip of its own).
//
// Deliberately NOT set globally in test/helpers/testEnv.ts: doing so would
// change every OTHER Cognito Admin API call in this whole suite
// (ListUsers/AdminSetUserPassword — neither mocked here) from "fails fast,
// no credentials" to "attempts a real network call", which could hang or
// flake unrelated tests. Scoping this to one test file's beforeAll/afterAll
// window is safe because vitest.config.ts's `fileParallelism: false`
// guarantees no other test file's requests are in flight while that window
// is open.
//
// The nock interceptor itself (unlike the credentials) is left installed
// after uninstallCognitoAdminMock() runs — nock has no clean single-
// interceptor removal, and `nock.cleanAll()` would also tear down
// testAuth.ts's persistent JWKS interceptor (same host, needed for the rest
// of the suite's JWT verification).
//
// IMPORTANT, learned when a second file (Part 7) started calling this
// helper alongside Part 6: nock resolves a request against the FIRST
// matching persistent interceptor it finds, in registration order, and
// never falls through to a later one — so if two files each registered
// their OWN `.persist().post("/")` interceptor, whichever file's beforeAll
// happened to run first would permanently shadow the second file's known
// users (every one of the second file's queries would 404 as
// "unrecognized", exactly the bug this comment is warning about). The fix:
// a single module-level, mutable `knownUsersRegistry` that every call
// APPENDS to, plus a `registeredInterceptor` guard so the actual nock
// interceptor is only ever installed once for the whole suite and always
// reads the CURRENT registry contents at request time (a closure over the
// array reference, not a snapshot). Safe across files because each file
// uses a disjoint username-prefix convention (part6-*, part7-*, etc.).
// -----------------------------------------------------------------------------

import nock from "nock";
import { TEST_REGION } from "./testAuth.js";

const COGNITO_ADMIN_HOST = `https://cognito-idp.${TEST_REGION}.amazonaws.com`;

export interface MockedCognitoUser {
  /** Exact string a test passes as ?username=... — AdminGetUser's `Username` request field. */
  queriedAs: string;
  sub: string;
  /** Canonical username AdminGetUser should report back. */
  canonicalUsername: string;
}

let previousAccessKeyId: string | undefined;
let previousSecretAccessKey: string | undefined;
let installed = false;
let registeredInterceptor = false;
const knownUsersRegistry: MockedCognitoUser[] = [];

/**
 * Sets throwaway static AWS credentials and ensures a persistent nock
 * interceptor for AdminGetUser is registered (matched via the
 * `x-amz-target` header — see `AwsJsonRpcProtocol.serializeRequest` in
 * `@aws-sdk/core`, which sets
 * `x-amz-target: AWSCognitoIdentityProviderService.<OperationName>`). Any
 * AdminGetUser call for a Username not present in the accumulated registry
 * gets Cognito's real UserNotFoundException wire shape (AWS JSON RPC error
 * shape: `{ __type, message }`), exercising resolveCognitoUser's real
 * null-return branch, not a test-only shortcut.
 *
 * Appends `knownUsers` to a shared, module-level registry rather than
 * replacing it and rather than registering a second competing interceptor
 * — see this module's doc comment for why (multiple files calling this
 * concurrently across a test run). Call from a `beforeAll`; pair with
 * `uninstallCognitoAdminMock()` in the matching `afterAll` — see this
 * module's doc comment for why the credential env vars must not leak past
 * this test file's own run.
 */
export function installCognitoAdminMock(knownUsers: MockedCognitoUser[]): void {
  previousAccessKeyId = process.env.AWS_ACCESS_KEY_ID;
  previousSecretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;
  process.env.AWS_ACCESS_KEY_ID = "test-fake-access-key-id";
  process.env.AWS_SECRET_ACCESS_KEY = "test-fake-secret-access-key";
  installed = true;
  knownUsersRegistry.push(...knownUsers);

  if (registeredInterceptor) return;
  registeredInterceptor = true;

  nock(COGNITO_ADMIN_HOST)
    .persist()
    .post("/")
    .reply(function reply(_uri, requestBody) {
      const target = this.req.headers["x-amz-target"];
      const targetValue = Array.isArray(target) ? target[0] : target;
      if (targetValue !== "AWSCognitoIdentityProviderService.AdminGetUser") {
        return [400, { __type: "UnrecognizedClientException", message: "Operation not mocked in this test." }];
      }
      const body = typeof requestBody === "string" ? JSON.parse(requestBody) : (requestBody as Record<string, unknown>);
      const match = knownUsersRegistry.find((u) => u.queriedAs === body.Username);
      if (!match) {
        return [400, { __type: "UserNotFoundException", message: "User does not exist." }];
      }
      return [200, { Username: match.canonicalUsername, UserAttributes: [{ Name: "sub", Value: match.sub }] }];
    });
}

/** Restores whatever AWS_* env vars were present before installCognitoAdminMock() (undefined -> deleted, matching pre-test state exactly). */
export function uninstallCognitoAdminMock(): void {
  if (!installed) return;
  installed = false;
  if (previousAccessKeyId === undefined) delete process.env.AWS_ACCESS_KEY_ID;
  else process.env.AWS_ACCESS_KEY_ID = previousAccessKeyId;
  if (previousSecretAccessKey === undefined) delete process.env.AWS_SECRET_ACCESS_KEY;
  else process.env.AWS_SECRET_ACCESS_KEY = previousSecretAccessKey;
}
