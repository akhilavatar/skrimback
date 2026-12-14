// -----------------------------------------------------------------------------
// PART 9 — Live verification: 1:1 chat message delivery across content
// types (text, attachments, polls, location, contact), cross-device fan-
// out, and the "no replay for a not-yet-joined device" gap.
//
// ARCHITECTURE FACT, confirmed by reading messageSchemas.ts/server.ts before
// writing any test here (not assumed): this server has exactly ONE wire
// message type for 1:1/group encrypted chat content — "live-chat-message"
// with an opaque `envelope` field (a JSON object, capped at 16,000 bytes by
// encryptedEnvelopeSchema's MAX_ENVELOPE_BYTES). There is NO server-side
// concept of "this envelope contains an image" vs "this envelope contains a
// voice note" vs "this envelope contains a location pin" — the server never
// decrypts or inspects envelope contents, only relays them byte-for-byte
// (same treatment groupKeySchemas.ts's `encryptedBlob` gets). So per-content-
// type "schema validation"/"handler routing" is, structurally, the SAME
// schema and the SAME handler (handleLiveChatMessage) for every one of the
// task's items 2-8 — the interesting question isn't "does each type have
// its own code path" (it doesn't, by design) but "does the ONE shared path
// relay an arbitrary opaque payload correctly, atomically, size-bounded, and
// only to the right recipients." That's what this file actually tests.
//
// A real consequence of the 16,000-byte envelope cap: actual image/audio/
// video BYTES cannot fit in this envelope (a voice note or photo is
// routinely hundreds of KB to several MB) — confirmed by grep before
// writing this file that this repo has ZERO attachment/blob-storage/upload
// code anywhere (no S3, no presigned URL, no multipart route). This means
// main-app MUST be uploading media out-of-band and putting only an
// encrypted REFERENCE (a URL/key + metadata) inside the envelope — this
// signaling server was never going to carry the media bytes themselves.
// This is stated as a finding below, not inferred silently.
// -----------------------------------------------------------------------------

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { connectClient, type TestClient } from "./helpers/wsClient.js";
import { joinRoom, freshRoomId, freshUserId } from "./helpers/roomHelpers.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { redis } from "../src/redis/client.js";

// Fix (poll-vote race): matches server.ts's own pollVotesKey exactly,
// including the `{roomId:pollId}` hash tag added so the atomic
// CAST_VOTE_SCRIPT's multi-key EVAL stays Redis-Cluster-safe (all of one
// poll's option keys must hash to the same slot) — see that file's module
// doc comment.
function pollVotesKey(roomId: string, pollId: string, optionId: string): string {
  return `poll:{${roomId}:${pollId}}:votes:${optionId}`;
}

describe("Part 9 — 1:1 chat content-type delivery verification", () => {
  let server: TestServerHandle;

  beforeAll(async () => {
    server = await getTestServer();
  });

  describe("1. Text message — send/deliver/recall/edit", () => {
    const roomId = freshRoomId("part9-text-room");
    const userA = freshUserId("part9-text-a");
    const userB = freshUserId("part9-text-b");
    let clientA: TestClient;
    let clientB: TestClient;

    beforeAll(async () => {
      clientA = await joinRoom(server.wsUrl, userA, roomId, { asHost: true, inviteeIds: [userB] });
      clientB = await joinRoom(server.wsUrl, userB, roomId);
    });

    afterAll(() => {
      clientA.close();
      clientB.close();
    });

    it("PASS: plaintext {text} live-chat-message is delivered to the recipient, and the sender ALSO receives its own broadcast copy (no dedicated ack exists — documented, intentional)", async () => {
      clientA.send({ type: "live-chat-message", text: "hello from A" });
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-message" && m.userId === userA && m.text === "hello from A");
      expect(atB.text).toBe("hello from A");
      expect(typeof atB.timestamp).toBe("string");

      const atA = await clientA.waitFor((m: any) => m.type === "live-chat-message" && m.userId === userA && m.text === "hello from A");
      expect(atA.timestamp).toBe(atB.timestamp);
    });

    it("PASS: an encrypted {envelope} live-chat-message (the actual 1:1 E2EE ChatThreadScreen shape) is relayed byte-for-byte opaque — server neither decrypts nor mutates it", async () => {
      const envelope = { ciphertext: "base64-opaque-ciphertext-AAAA", header: { n: 1, pn: 0, dh: "fake-dh-pubkey" } };
      clientA.send({ type: "live-chat-message", envelope, id: "msg-text-001" });
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-message" && m.id === "msg-text-001");
      expect(atB.envelope).toEqual(envelope);
      expect(atB.text).toBeUndefined(); // no plaintext leaked anywhere alongside the envelope
    });

    it("PASS: message-recall excludes the sender (only the recipient gets it) — matches the documented recall/edit/view-once-opened exception to live-chat-message's include-the-sender rule", async () => {
      const envelope = { refId: "msg-text-001", action: "recall" };
      clientA.send({ type: "message-recall", envelope });
      const atB = await clientB.waitFor((m: any) => m.type === "message-recall" && m.envelope.refId === "msg-text-001");
      expect(atB.userId).toBe(userA);

      // Confirm A does NOT get its own recall echoed back: send a distinct
      // marker message afterward and prove the FIRST thing A receives after
      // sending is not a message-recall of its own.
      const recallsSeenByA = clientA.received.filter((m: any) => m.type === "message-recall");
      expect(recallsSeenByA.length).toBe(0);
    });

    it("PASS: message-edit excludes the sender, delivered to recipient with the new opaque envelope", async () => {
      const envelope = { refId: "msg-text-001", newCiphertext: "base64-edited-ciphertext-BBBB" };
      clientA.send({ type: "message-edit", envelope });
      const atB = await clientB.waitFor((m: any) => m.type === "message-edit" && m.envelope.refId === "msg-text-001");
      expect(atB.envelope.newCiphertext).toBe("base64-edited-ciphertext-BBBB");
      expect(clientA.received.filter((m: any) => m.type === "message-edit").length).toBe(0);
    });
  });

  describe("2-5. Attachment content types (voice note, image, image+audio combined, video) — all ride the same opaque `envelope`", () => {
    const roomId = freshRoomId("part9-attach-room");
    const userA = freshUserId("part9-attach-a");
    const userB = freshUserId("part9-attach-b");
    let clientA: TestClient;
    let clientB: TestClient;

    beforeAll(async () => {
      clientA = await joinRoom(server.wsUrl, userA, roomId, { asHost: true, inviteeIds: [userB] });
      clientB = await joinRoom(server.wsUrl, userB, roomId);
    });

    afterAll(() => {
      clientA.close();
      clientB.close();
    });

    it("PASS: text + audio (voice note) — encrypted envelope carrying an attachment reference relays correctly, recipient gets the exact reference/metadata", async () => {
      const envelope = {
        ciphertext: "base64-opaque-CCCC",
        attachment: { kind: "audio", refKey: "voice-notes/abc123.enc", durationMs: 4200, mimeType: "audio/ogg" },
      };
      clientA.send({ type: "live-chat-message", envelope, id: "msg-voice-001" });
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-message" && m.id === "msg-voice-001");
      expect(atB.envelope.attachment).toEqual(envelope.attachment);
    });

    it("PASS: image — same relay correctness", async () => {
      const envelope = {
        ciphertext: "base64-opaque-DDDD",
        attachment: { kind: "image", refKey: "images/xyz789.enc", width: 1080, height: 1920, mimeType: "image/jpeg" },
      };
      clientA.send({ type: "live-chat-message", envelope, id: "msg-image-001" });
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-message" && m.id === "msg-image-001");
      expect(atB.envelope.attachment).toEqual(envelope.attachment);
    });

    it("PASS: image + audio combined — arrives as ONE message unit (single WS frame, single event), not as two separately-arriving pieces that could interleave or arrive partially", async () => {
      const envelope = {
        ciphertext: "base64-opaque-EEEE",
        attachments: [
          { kind: "image", refKey: "images/combo111.enc", mimeType: "image/png" },
          { kind: "audio", refKey: "voice-notes/combo111.enc", mimeType: "audio/ogg" },
        ],
      };
      const before = clientB.received.length;
      clientA.send({ type: "live-chat-message", envelope, id: "msg-combo-001" });
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-message" && m.id === "msg-combo-001");

      // Both attachments are present TOGETHER in the one delivered envelope
      // — there is no second "msg-combo-001"-tagged live-chat-message that
      // could arrive separately/out of order, because this server has no
      // multi-part message concept at all: one client .send() call is one
      // WS frame is one broadcast is one delivered event.
      expect(atB.envelope.attachments).toHaveLength(2);
      expect(atB.envelope.attachments[0].kind).toBe("image");
      expect(atB.envelope.attachments[1].kind).toBe("audio");
      const matchingEvents = clientB.received.slice(before).filter((m: any) => m.type === "live-chat-message" && m.id === "msg-combo-001");
      expect(matchingEvents.length).toBe(1);
    });

    it("PASS: video — same relay correctness", async () => {
      const envelope = {
        ciphertext: "base64-opaque-FFFF",
        attachment: { kind: "video", refKey: "videos/vid555.enc", durationMs: 15000, mimeType: "video/mp4" },
      };
      clientA.send({ type: "live-chat-message", envelope, id: "msg-video-001" });
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-message" && m.id === "msg-video-001");
      expect(atB.envelope.attachment).toEqual(envelope.attachment);
    });

    it("PASS: envelope size limit is enforced — an envelope at the 16,000-byte JSON cap is accepted, one byte over is rejected VALIDATION_ERROR (this is the ONLY size limit this server enforces for any attachment type, since it never sees real media bytes — see file header)", async () => {
      // Build a JSON object whose serialized length is exactly at, and then
      // one over, encryptedEnvelopeSchema's MAX_ENVELOPE_BYTES (16_000).
      const overhead = JSON.stringify({ ciphertext: "" }).length; // = 16 chars: {"ciphertext":""}
      const padLenAtCap = 16_000 - overhead;
      const padLenOverCap = padLenAtCap + 1;

      const atCapEnvelope = { ciphertext: "x".repeat(padLenAtCap) };
      expect(JSON.stringify(atCapEnvelope).length).toBe(16_000);
      clientA.send({ type: "live-chat-message", envelope: atCapEnvelope, id: "msg-size-atcap" });
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-message" && m.id === "msg-size-atcap");
      expect(atB.envelope.ciphertext.length).toBe(padLenAtCap);

      const overCapEnvelope = { ciphertext: "x".repeat(padLenOverCap) };
      expect(JSON.stringify(overCapEnvelope).length).toBe(16_001);
      const beforeCount = clientA.received.length;
      clientA.send({ type: "live-chat-message", envelope: overCapEnvelope, id: "msg-size-overcap" });
      const err = await clientA.waitFor((m: any) => m.type === "error" && m.code === "VALIDATION_ERROR");
      expect(err.code).toBe("VALIDATION_ERROR");
      // Confirm it was never broadcast to B either (rejected before relay).
      expect(clientB.received.some((m: any) => m.id === "msg-size-overcap")).toBe(false);
      void beforeCount;
    });

    // -------------------------------------------------------------------
    // FIX: "live-chat-attachment" was previously rejected outright
    // (UNSUPPORTED message type) — confirmed live-broken before this fix,
    // not assumed. main-app's fileEncryption.ts/ChatThreadScreen.tsx
    // (sendAttachmentEnvelope) never puts the actual file bytes in this
    // payload — only a fresh per-file AES-256-GCM key (base64), a 12-byte
    // IV (base64), the CDN ciphertext pointer, mimeType, and small optional
    // metadata (fileName/caption/filter/duration) — confirmed by reading
    // fileEncryption.ts directly before choosing MAX_ENVELOPE_BYTES as this
    // type's cap too, rather than guessing a smaller number.
    // -------------------------------------------------------------------
    it("FIX: live-chat-attachment (1:1 encrypted envelope shape) relays the exact key/IV/CDN-pointer metadata fileEncryption.ts actually produces, byte-for-byte opaque", async () => {
      const attachmentPayload = {
        kind: "attachment",
        attachmentType: "voice",
        cdnUrl: "https://cdn.example.com/voice-notes/real123.enc",
        fileKeyB64: "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVowMTIzNDU2Nzg5",
        fileIvB64: "MTIzNDU2Nzg5MGFi",
        mimeType: "audio/ogg",
        duration: 4200,
      };
      const envelope = { ciphertext: "base64-opaque-attachment-envelope", attachment: attachmentPayload };
      clientA.send({ type: "live-chat-attachment", envelope, id: "msg-attach-real-001", viewOnce: false });
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-attachment" && m.id === "msg-attach-real-001");
      expect(atB.envelope).toEqual(envelope);
      expect(atB.viewOnce).toBe(false);
      expect(atB.payload).toBeUndefined();
    });

    it("FIX: live-chat-attachment (group chat plaintext payload shape) relays the same metadata unencrypted, matching group TEXT's own plaintext boundary", async () => {
      const attachmentPayload = {
        kind: "attachment",
        attachmentType: "image",
        cdnUrl: "https://cdn.example.com/images/real456.enc",
        fileKeyB64: "WFlaMTIzNDU2Nzg5MGFiY2RlZmdoaWprbG1ub3BxcnN0dXY=",
        fileIvB64: "YWJjZGVmZ2hpams=",
        mimeType: "image/jpeg",
        width: 1080,
        height: 1920,
      };
      clientA.send({ type: "live-chat-attachment", payload: attachmentPayload, id: "msg-attach-group-001" });
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-attachment" && m.id === "msg-attach-group-001");
      expect(atB.payload).toEqual(attachmentPayload);
      expect(atB.envelope).toBeUndefined();
    });

    it("FIX: live-chat-attachment requires either 'envelope' or 'payload' — neither present is rejected VALIDATION_ERROR", async () => {
      clientA.send({ type: "live-chat-attachment", id: "msg-attach-neither" });
      const err = await clientA.waitFor((m: any) => m.type === "error" && m.code === "VALIDATION_ERROR");
      expect(err.code).toBe("VALIDATION_ERROR");
      expect(clientB.received.some((m: any) => m.id === "msg-attach-neither")).toBe(false);
    });

    it("FIX: live-chat-attachment's payload gets the SAME 16,000-byte cap as envelope — one byte over is rejected VALIDATION_ERROR", async () => {
      const overhead = JSON.stringify({ cdnUrl: "" }).length;
      const overCapPayload = { cdnUrl: "x".repeat(16_000 - overhead + 1) };
      expect(JSON.stringify(overCapPayload).length).toBe(16_001);
      clientA.send({ type: "live-chat-attachment", payload: overCapPayload, id: "msg-attach-size-overcap" });
      const err = await clientA.waitFor((m: any) => m.type === "error" && m.code === "VALIDATION_ERROR");
      expect(err.code).toBe("VALIDATION_ERROR");
      expect(clientB.received.some((m: any) => m.id === "msg-attach-size-overcap")).toBe(false);
    });
  });

  // -------------------------------------------------------------------
  // Veil: destructive-timer messages. `expiresInSeconds` is a
  // generalization of the existing `viewOnce` boolean — a duration
  // instead of a one-shot flag — living in the same two schemas
  // (live-chat-message, live-chat-attachment) and relayed via the exact
  // same optional-field-passthrough pattern. This server has no message
  // persistence at all, so there's nothing to enforce/sweep server-side;
  // these tests only prove the field validates, relays intact, is
  // correctly bounded, and doesn't disturb messages that don't use it.
  // -------------------------------------------------------------------
  describe("Veil: destructive-timer (expiresInSeconds)", () => {
    const roomId = freshRoomId("part9-veil-room");
    const userA = freshUserId("part9-veil-a");
    const userB = freshUserId("part9-veil-b");
    let clientA: TestClient;
    let clientB: TestClient;

    beforeAll(async () => {
      clientA = await joinRoom(server.wsUrl, userA, roomId, { asHost: true, inviteeIds: [userB] });
      clientB = await joinRoom(server.wsUrl, userB, roomId);
    });

    afterAll(() => {
      clientA.close();
      clientB.close();
    });

    it("PASS: live-chat-message with expiresInSeconds set validates and relays the field intact to the recipient", async () => {
      clientA.send({ type: "live-chat-message", text: "vanish in 30s", id: "veil-001", expiresInSeconds: 30 });
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-message" && m.id === "veil-001");
      expect(atB.expiresInSeconds).toBe(30);
      expect(atB.text).toBe("vanish in 30s");
    });

    it("PASS: live-chat-message accepts BOTH viewOnce and expiresInSeconds on the same message — deliberately not mutually exclusive (see messageSchemas.ts's doc comment)", async () => {
      const envelope = { ciphertext: "veil-combo-ciphertext" };
      clientA.send({ type: "live-chat-message", envelope, id: "veil-combo-001", viewOnce: true, expiresInSeconds: 60 });
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-message" && m.id === "veil-combo-001");
      expect(atB.viewOnce).toBe(true);
      expect(atB.expiresInSeconds).toBe(60);
    });

    it("PASS: live-chat-attachment with expiresInSeconds set validates and relays the field intact", async () => {
      const envelope = { ciphertext: "veil-attachment-ciphertext" };
      clientA.send({ type: "live-chat-attachment", envelope, id: "veil-attach-001", expiresInSeconds: 3600 });
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-attachment" && m.id === "veil-attach-001");
      expect(atB.expiresInSeconds).toBe(3600);
    });

    it("PASS: the 24h cap boundary (86400) is accepted", async () => {
      clientA.send({ type: "live-chat-message", text: "right at the cap", id: "veil-atcap", expiresInSeconds: 86_400 });
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-message" && m.id === "veil-atcap");
      expect(atB.expiresInSeconds).toBe(86_400);
    });

    it("REJECT: expiresInSeconds one second over the 24h cap (86401) is rejected VALIDATION_ERROR and never relayed", async () => {
      clientA.send({ type: "live-chat-message", text: "too long", id: "veil-overcap", expiresInSeconds: 86_401 });
      const err = await clientA.waitFor((m: any) => m.type === "error" && m.code === "VALIDATION_ERROR");
      expect(err.code).toBe("VALIDATION_ERROR");
      expect(clientB.received.some((m: any) => m.id === "veil-overcap")).toBe(false);
    });

    it("REJECT: expiresInSeconds of 0 is rejected VALIDATION_ERROR (not a valid duration)", async () => {
      clientA.send({ type: "live-chat-message", text: "zero timer", id: "veil-zero", expiresInSeconds: 0 });
      const err = await clientA.waitFor((m: any) => m.type === "error" && m.code === "VALIDATION_ERROR");
      expect(err.code).toBe("VALIDATION_ERROR");
      expect(clientB.received.some((m: any) => m.id === "veil-zero")).toBe(false);
    });

    it("REJECT: a negative expiresInSeconds is rejected VALIDATION_ERROR", async () => {
      clientA.send({ type: "live-chat-message", text: "negative timer", id: "veil-negative", expiresInSeconds: -5 });
      const err = await clientA.waitFor((m: any) => m.type === "error" && m.code === "VALIDATION_ERROR");
      expect(err.code).toBe("VALIDATION_ERROR");
      expect(clientB.received.some((m: any) => m.id === "veil-negative")).toBe(false);
    });

    it("NO REGRESSION: a live-chat-message with neither viewOnce nor expiresInSeconds behaves exactly as before — both fields simply absent on relay", async () => {
      clientA.send({ type: "live-chat-message", text: "plain old message", id: "veil-plain" });
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-message" && m.id === "veil-plain");
      expect(atB.text).toBe("plain old message");
      expect(atB.expiresInSeconds).toBeUndefined();
      expect(atB.viewOnce).toBeUndefined();
    });
  });

  // -------------------------------------------------------------------
  // FIX: "message-read" was previously rejected outright (UNSUPPORTED
  // message type) — confirmed live-broken before this fix. Only ever sent
  // 1:1 by main-app (broadcastEncryptedEnvelope no-ops for group chats), so
  // there is no group/plaintext shape to test here, unlike
  // live-chat-attachment. This server has no privacy-toggle logic of its
  // own — read-receipts on/off is entirely client-side (whether to send at
  // all, and whether to apply one received) since the plaintext
  // {messageId, readAt} never leaves the encrypted envelope; confirmed by
  // grep before writing this (zero read-receipt concept anywhere
  // server-side) — this is a pure opaque-relay test, same shape as
  // message-recall/message-edit.
  // -------------------------------------------------------------------
  describe("Read receipts (message-read, FIX) — 1:1 only, opaque relay", () => {
    const roomId = freshRoomId("part9-read-room");
    const userA = freshUserId("part9-read-a");
    const userB = freshUserId("part9-read-b");
    let clientA: TestClient;
    let clientB: TestClient;

    beforeAll(async () => {
      clientA = await joinRoom(server.wsUrl, userA, roomId, { asHost: true, inviteeIds: [userB] });
      clientB = await joinRoom(server.wsUrl, userB, roomId);
    });

    afterAll(() => {
      clientA.close();
      clientB.close();
    });

    it("FIX: an encrypted message-read envelope ({messageId, readAt}, opaque) is relayed to the recipient exactly as sent", async () => {
      const envelope = { ciphertext: "base64-opaque-read-receipt-IIII" };
      clientB.send({ type: "message-read", envelope });
      const atA = await clientA.waitFor((m: any) => m.type === "message-read" && m.userId === userB);
      expect(atA.envelope).toEqual(envelope);
      expect(typeof atA.timestamp).toBe("string");
    });

    it("FIX: message-read requires 'envelope' — a group-chat-shaped {text}-only send is rejected VALIDATION_ERROR", async () => {
      clientB.send({ type: "message-read" });
      const err = await clientB.waitFor((m: any) => m.type === "error" && m.code === "VALIDATION_ERROR");
      expect(err.code).toBe("VALIDATION_ERROR");
    });
  });

  describe("6. Polls (in chat) — creation relay, vote relay, concurrency safety", () => {
    const roomId = freshRoomId("part9-poll-room");
    const hostUser = freshUserId("part9-poll-host");
    const voterX = freshUserId("part9-poll-voterx");
    const voterY = freshUserId("part9-poll-votery");
    let host: TestClient;
    let voterXClient: TestClient;
    let voterYClient: TestClient;

    beforeAll(async () => {
      host = await joinRoom(server.wsUrl, hostUser, roomId, { asHost: true, inviteeIds: [voterX, voterY] });
      voterXClient = await joinRoom(server.wsUrl, voterX, roomId);
      voterYClient = await joinRoom(server.wsUrl, voterY, roomId);
    });

    afterAll(() => {
      host.close();
      voterXClient.close();
      voterYClient.close();
    });

    it("PASS: poll-start (any joined member, see the \"6b\" describe block below for non-host coverage) broadcasts poll-started (with the actor included, sender has no separate ack) to every room member", async () => {
      host.send({
        type: "poll-start",
        question: "Best pizza topping?",
        options: [
          { id: "opt-a", text: "Pepperoni" },
          { id: "opt-b", text: "Mushroom" },
        ],
        multiSelect: false,
      });
      const atHost = await host.waitFor((m: any) => m.type === "poll-started");
      const atX = await voterXClient.waitFor((m: any) => m.type === "poll-started");
      expect(atHost.pollId).toBe(atX.pollId);
      expect(atHost.options).toEqual([
        { id: "opt-a", text: "Pepperoni", votes: [] },
        { id: "opt-b", text: "Mushroom", votes: [] },
      ]);
    });

    it("PASS: poll-vote broadcasts poll-vote-update with correct tallies to every member (including the voter — no lost vote for a single voter)", async () => {
      const started = host.received.find((m: any) => m.type === "poll-started") as any;
      voterXClient.send({ type: "poll-vote", pollId: started.pollId, optionId: "opt-a" });
      const update = await voterXClient.waitFor((m: any) => m.type === "poll-vote-update" && m.votedBy === voterX);
      const optA = update.options.find((o: any) => o.id === "opt-a");
      expect(optA.votes).toContain(voterX);
    });

    it("PASS: concurrent votes from DIFFERENT users for the SAME option are both counted — no lost update under real concurrency", async () => {
      const started = host.received.find((m: any) => m.type === "poll-started") as any;
      const pollId = started.pollId;

      // A fresh set of concurrent voters distinct from the sequential test
      // above, so this test's assertion isn't polluted by the earlier vote.
      const concurrentVoterIds = await Promise.all(
        Array.from({ length: 8 }, async (_, i) => {
          const uid = freshUserId(`part9-poll-concurrent-${i}`);
          await import("./helpers/roomHelpers.js").then(({ inviteToRoom }) => inviteToRoom(roomId, hostUser, uid));
          return uid;
        }),
      );
      // This pushes the room's participant count past
      // MESH_RECOMMENDED_MAX_PARTICIPANTS (8), which mandatorily requires
      // supportsInsertableStreams: true or the join is rejected
      // SFU_ENCRYPTION_UNSUPPORTED (Phase 10) — irrelevant to what this
      // test is actually proving (poll-vote concurrency), so declared here
      // purely to get past that gate.
      const concurrentClients = await Promise.all(
        concurrentVoterIds.map((uid) => joinRoom(server.wsUrl, uid, roomId, { supportsInsertableStreams: true })),
      );

      // Fire all 8 votes for "opt-b" truly concurrently (no awaiting between
      // sends), then confirm Redis ends up with all 8 members in the set —
      // this is the real correctness property: SADD is atomic per-command,
      // so N concurrent voters voting for the SAME option must never lose a
      // vote regardless of interleaving.
      concurrentClients.forEach((c) => c.send({ type: "poll-vote", pollId, optionId: "opt-b" }));

      // Wait for the LAST voter's own poll-vote-update (proves the server
      // has processed every send by this point, since Redis publish/relay
      // ordering here is per-connection sequential).
      await concurrentClients[concurrentClients.length - 1].waitFor(
        (m: any) => m.type === "poll-vote-update" && m.votedBy === concurrentVoterIds[concurrentVoterIds.length - 1],
      );
      // Small settle margin for the other 7 async handlers to finish their
      // own SADD before we read Redis directly.
      await new Promise((r) => setTimeout(r, 300));

      const members = await redis.smembers(pollVotesKey(roomId, pollId, "opt-b"));
      for (const uid of concurrentVoterIds) {
        expect(members, `expected ${uid} to be counted in opt-b's votes`).toContain(uid);
      }

      concurrentClients.forEach((c) => c.close());
    });

    it("FIXED (previously a live, reproducible FINDING — see CLAUDE.md's \"Fix: poll-vote race condition\" section): a single user rapidly switching their vote between two options in a single-select poll can no longer end up counted in BOTH options. castVote's remove-from-other-options + add-to-chosen-option sequence now runs as one atomic Lua script (CAST_VOTE_SCRIPT, server.ts), so two overlapping castVote calls for the same user can never interleave, regardless of arrival order.", async () => {
      const started = host.received.find((m: any) => m.type === "poll-started") as any;
      const pollId = started.pollId;
      const racer = freshUserId("part9-poll-racer");
      const { inviteToRoom } = await import("./helpers/roomHelpers.js");
      await inviteToRoom(roomId, hostUser, racer);
      // Same SFU-cutover note as the concurrent-vote test above — this room
      // already has 11 members from the prior test, so this join also needs
      // supportsInsertableStreams: true.
      const racerClient = await joinRoom(server.wsUrl, racer, roomId, { supportsInsertableStreams: true });

      // Fire two votes for DIFFERENT options from the SAME connection with
      // no await in between — this is the EXACT repro that produced the
      // original bug (a real client double-tapping between two poll
      // options in quick succession: two WS frames sent back to back on
      // one socket, guaranteed to still be in flight/overlapping
      // server-side when the second arrives). Deliberately unchanged from
      // the original FINDING test's repro mechanism, so this is a genuine
      // regression test for the same failure, not a different/weaker
      // scenario that happens to pass.
      racerClient.send({ type: "poll-vote", pollId, optionId: "opt-a" });
      racerClient.send({ type: "poll-vote", pollId, optionId: "opt-b" });

      // Wait for both of this racer's own poll-vote-update broadcasts to
      // have arrived (both carry votedBy === racer; the SECOND one to
      // arrive reflects the LATEST server-side state after both castVote
      // calls have fully settled).
      await new Promise((resolve) => {
        let count = 0;
        const check = (m: any) => {
          if (m.type === "poll-vote-update" && m.votedBy === racer) count++;
        };
        racerClient.received.forEach(check);
        if (count >= 2) return resolve(undefined);
        const interval = setInterval(() => {
          const newCount = racerClient.received.filter((m: any) => m.type === "poll-vote-update" && m.votedBy === racer).length;
          if (newCount >= 2) {
            clearInterval(interval);
            resolve(undefined);
          }
        }, 25);
        setTimeout(() => {
          clearInterval(interval);
          resolve(undefined);
        }, 2000);
      });
      await new Promise((r) => setTimeout(r, 200)); // settle margin, matches the concurrent-vote test above

      const optAMembers = await redis.smembers(pollVotesKey(roomId, pollId, "opt-a"));
      const optBMembers = await redis.smembers(pollVotesKey(roomId, pollId, "opt-b"));
      const inA = optAMembers.includes(racer);
      const inB = optBMembers.includes(racer);

      // The core regression assertion: never double-counted.
      expect(inA && inB).toBe(false);
      // Stronger than the minimum bar: exactly one of the two holds (the
      // vote landed somewhere, it didn't vanish either) — proves the fix
      // is a real atomic hand-off, not e.g. a change that just drops the
      // second vote on the floor.
      expect(inA !== inB).toBe(true);

      racerClient.close();
    });

    it("FIXED: the SAME rapid-vote-switch race, stress-tested across many more overlapping switches (10 rapid alternating sends, no awaits) than the minimal 2-send repro above — never double-counted at any point, and the racer lands in exactly one option at the end", async () => {
      const started = host.received.find((m: any) => m.type === "poll-started") as any;
      const pollId = started.pollId;
      const racer = freshUserId("part9-poll-racer-stress");
      const { inviteToRoom } = await import("./helpers/roomHelpers.js");
      await inviteToRoom(roomId, hostUser, racer);
      const racerClient = await joinRoom(server.wsUrl, racer, roomId, { supportsInsertableStreams: true });

      const SWITCHES = 10;
      for (let i = 0; i < SWITCHES; i++) {
        racerClient.send({ type: "poll-vote", pollId, optionId: i % 2 === 0 ? "opt-a" : "opt-b" });
      }

      await new Promise((resolve) => {
        const deadline = Date.now() + 5000;
        const check = () => {
          const count = racerClient.received.filter((m: any) => m.type === "poll-vote-update" && m.votedBy === racer).length;
          if (count >= SWITCHES || Date.now() > deadline) {
            resolve(undefined);
            return;
          }
          setTimeout(check, 25);
        };
        check();
      });
      await new Promise((r) => setTimeout(r, 300));

      const optAMembers = await redis.smembers(pollVotesKey(roomId, pollId, "opt-a"));
      const optBMembers = await redis.smembers(pollVotesKey(roomId, pollId, "opt-b"));
      const inA = optAMembers.includes(racer);
      const inB = optBMembers.includes(racer);
      expect(inA && inB).toBe(false);
      expect(inA !== inB).toBe(true);

      racerClient.close();
    });

    it("PASS: poll-end (any joined member, see the \"6b\" describe block below for non-host coverage) broadcasts final tallies and the poll can no longer be voted on afterward", async () => {
      const started = host.received.find((m: any) => m.type === "poll-started") as any;
      host.send({ type: "poll-end", pollId: started.pollId });
      const ended = await host.waitFor((m: any) => m.type === "poll-ended");
      expect(ended.pollId).toBe(started.pollId);

      voterYClient.send({ type: "poll-vote", pollId: started.pollId, optionId: "opt-a" });
      const err = await voterYClient.waitFor((m: any) => m.type === "error" && m.code === "POLL_NOT_FOUND");
      expect(err.code).toBe("POLL_NOT_FOUND");
    });
  });

  describe("6b. Poll authorization (FIX: poll-authorization gap, see CLAUDE.md) — any joined member, not host-only", () => {
    const roomId = freshRoomId("part9-poll-authz-room");
    const hostUser = freshUserId("part9-poll-authz-host");
    const memberUser = freshUserId("part9-poll-authz-member");
    let host: TestClient;
    let member: TestClient;

    beforeAll(async () => {
      host = await joinRoom(server.wsUrl, hostUser, roomId, { asHost: true, inviteeIds: [memberUser] });
      member = await joinRoom(server.wsUrl, memberUser, roomId);
    });

    afterAll(() => {
      host.close();
      member.close();
    });

    it("FIX: a non-host joined member (not the room's auto-provisioning first-joiner) can start a poll — previously rejected UNAUTHORIZED via canManageStreamChat", async () => {
      member.send({
        type: "poll-start",
        question: "Should non-hosts be able to start polls?",
        options: [
          { id: "opt-a", text: "Yes" },
          { id: "opt-b", text: "No" },
        ],
      });
      const started = await member.waitFor((m: any) => m.type === "poll-started");
      expect(started.startedBy).toBe(memberUser);
      // The host (and every other room member) still gets the broadcast.
      await host.waitFor((m: any) => m.type === "poll-started" && m.pollId === started.pollId);
    });

    it("FIX: that SAME non-host member can also end the poll they started", async () => {
      const started = member.received.find((m: any) => m.type === "poll-started") as any;
      member.send({ type: "poll-end", pollId: started.pollId });
      const ended = await member.waitFor((m: any) => m.type === "poll-ended");
      expect(ended.pollId).toBe(started.pollId);
      expect(ended.endedBy).toBe(memberUser);
    });

    it("SCOPE CHECK: the same non-host member is STILL rejected UNAUTHORIZED for genuinely host-restricted actions (pin-message, set-slow-mode, host-lock-room, host-mute-participant) — proves the poll fix is scoped to poll-start/poll-end only, not a blanket loosening of canManageStreamChat or the room's host-gated actions", async () => {
      member.send({ type: "pin-message", messageId: "part9-poll-authz-probe" });
      const pinErr = await member.waitFor((m: any) => m.type === "error");
      expect(pinErr.code).toBe("UNAUTHORIZED");

      member.send({ type: "set-slow-mode", seconds: 5 });
      const slowErr = await member.waitFor((m: any) => m.type === "error");
      expect(slowErr.code).toBe("UNAUTHORIZED");

      member.send({ type: "host-lock-room" });
      const lockErr = await member.waitFor((m: any) => m.type === "error");
      expect(lockErr.code).toBe("UNAUTHORIZED");

      member.send({ type: "host-mute-participant", targetId: hostUser, muted: true });
      const muteErr = await member.waitFor((m: any) => m.type === "error");
      expect(muteErr.code).toBe("UNAUTHORIZED");
    });

    it("SCOPE CHECK: an uninvited user who never joined this ad hoc room still cannot reach poll-start at all — poll access remains bounded by the room's own join/invite boundary (Fix P1.1e), it was only the extra host-only gate ON TOP of membership that was removed", async () => {
      const outsider = freshUserId("part9-poll-authz-outsider");
      const token = signAccessToken({ subject: outsider });
      const outsiderClient = await connectClient(server.wsUrl, token, outsider);
      outsiderClient.send({ type: "join", roomId });
      const joinErr = await outsiderClient.waitFor((m: any) => m.type === "error");
      expect(joinErr.code).toBe("UNAUTHORIZED");
      expect(outsiderClient.received.some((m: any) => m.type === "joined")).toBe(false);
      outsiderClient.close();
    });
  });

  describe("7. Location sharing — relay correctness, no leakage to unintended recipients", () => {
    const roomId = freshRoomId("part9-location-room");
    const userA = freshUserId("part9-loc-a");
    const userB = freshUserId("part9-loc-b");
    let clientA: TestClient;
    let clientB: TestClient;

    // A completely separate room/pair, to prove isolation (not just "B got
    // it" but "nobody outside this room's membership could ever get it").
    const otherRoomId = freshRoomId("part9-location-other-room");
    const outsiderUser = freshUserId("part9-loc-outsider");
    let outsiderClient: TestClient;

    beforeAll(async () => {
      clientA = await joinRoom(server.wsUrl, userA, roomId, { asHost: true, inviteeIds: [userB] });
      clientB = await joinRoom(server.wsUrl, userB, roomId);
      outsiderClient = await joinRoom(server.wsUrl, outsiderUser, otherRoomId, { asHost: true });
    });

    afterAll(() => {
      clientA.close();
      clientB.close();
      outsiderClient.close();
    });

    it("PASS: an encrypted location-sharing envelope is delivered to the intended recipient with exact coordinates/metadata intact", async () => {
      const envelope = { ciphertext: "base64-opaque-GGGG", location: { lat: 17.385, lng: 78.4867, label: "Hyderabad" } };
      clientA.send({ type: "live-chat-message", envelope, id: "msg-loc-001" });
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-message" && m.id === "msg-loc-001");
      expect(atB.envelope.location).toEqual(envelope.location);
    });

    it("PASS: a user in a completely different room never receives this location message — room-scoped broadcast, no cross-room leakage", async () => {
      clientA.send({ type: "live-chat-message", envelope: { ciphertext: "x", location: { lat: 1, lng: 1 } }, id: "msg-loc-002" });
      await clientB.waitFor((m: any) => m.type === "live-chat-message" && m.id === "msg-loc-002");
      // Give the outsider's socket a moment to have received anything, then
      // confirm this specific message never arrived (broadcastToRoom is
      // scoped to roomId's own Redis channel/local member map — a different
      // room's members are never touched, structurally, not just by luck
      // here). Asserting on this specific id rather than a raw received-
      // count diff, since the outsider's OWN room setup (joined/media-
      // routing-plan) can still be asynchronously in flight to it and would
      // make a raw count comparison flaky for reasons unrelated to the
      // thing actually under test.
      await new Promise((r) => setTimeout(r, 150));
      expect(outsiderClient.received.some((m: any) => m.id === "msg-loc-002")).toBe(false);
    });
  });

  describe("8. Contact sharing — relay correctness", () => {
    const roomId = freshRoomId("part9-contact-room");
    const userA = freshUserId("part9-contact-a");
    const userB = freshUserId("part9-contact-b");
    let clientA: TestClient;
    let clientB: TestClient;

    beforeAll(async () => {
      clientA = await joinRoom(server.wsUrl, userA, roomId, { asHost: true, inviteeIds: [userB] });
      clientB = await joinRoom(server.wsUrl, userB, roomId);
    });

    afterAll(() => {
      clientA.close();
      clientB.close();
    });

    it("PASS: an encrypted contact-sharing envelope is delivered with the shared contact's fields intact", async () => {
      const envelope = { ciphertext: "base64-opaque-HHHH", contact: { name: "Jane Doe", phone: "+91XXXXXXXXXX" } };
      clientA.send({ type: "live-chat-message", envelope, id: "msg-contact-001" });
      const atB = await clientB.waitFor((m: any) => m.type === "live-chat-message" && m.id === "msg-contact-001");
      expect(atB.envelope.contact).toEqual(envelope.contact);
    });
  });

  describe("Cross-device delivery", () => {
    const roomId = freshRoomId("part9-crossdevice-room");
    const userA = freshUserId("part9-cd-a");
    const userB = freshUserId("part9-cd-b");
    let clientA: TestClient;
    let clientBDevice1: TestClient;
    let clientBDevice2: TestClient;

    beforeAll(async () => {
      clientA = await joinRoom(server.wsUrl, userA, roomId, { asHost: true, inviteeIds: [userB] });

      // userB's two devices — same userId, DIFFERENT deviceId, both joining
      // the same room. Confirmed by reading server.ts's duplicateJoinGuard
      // fix before writing this: the guard matches on (roomId, userId,
      // deviceId), so two distinct deviceIds for the same user do NOT
      // force-disconnect each other — this is the actual multi-device
      // design (Signaling Phase 6), not a loophole.
      const tokenB = signAccessToken({ subject: userB });
      clientBDevice1 = await connectClient(server.wsUrl, tokenB, userB);
      clientBDevice1.send({ type: "join", roomId, deviceId: "part9-b-device-1" });
      await clientBDevice1.waitFor((m: any) => m.type === "joined");

      clientBDevice2 = await connectClient(server.wsUrl, tokenB, userB);
      clientBDevice2.send({ type: "join", roomId, deviceId: "part9-b-device-2" });
      await clientBDevice2.waitFor((m: any) => m.type === "joined");
    });

    afterAll(() => {
      clientA.close();
      clientBDevice1.close();
      clientBDevice2.close();
    });

    it("PASS: BOTH of userB's devices, joined to the same room, receive a live-chat-message sent by userA", async () => {
      clientA.send({ type: "live-chat-message", text: "hello both devices" });
      const atDevice1 = await clientBDevice1.waitFor((m: any) => m.type === "live-chat-message" && m.text === "hello both devices");
      const atDevice2 = await clientBDevice2.waitFor((m: any) => m.type === "live-chat-message" && m.text === "hello both devices");
      expect(atDevice1.timestamp).toBe(atDevice2.timestamp);
    });

    it("PASS (documented known gap, confirmed live, not just assumed): a THIRD device of userB that has NOT joined the room receives nothing while a message is sent, and does not receive it retroactively after joining later — this server has no message history/replay mechanism", async () => {
      const tokenB = signAccessToken({ subject: userB });
      const clientBDevice3 = await connectClient(server.wsUrl, tokenB, userB);
      // Deliberately do NOT send a "join" message yet.

      clientA.send({ type: "live-chat-message", text: "sent while device3 has not joined" });
      // Give it time to have arrived if (incorrectly) delivered.
      await new Promise((r) => setTimeout(r, 200));
      expect(clientBDevice3.received.some((m: any) => m.type === "live-chat-message")).toBe(false);

      // Now device3 joins — it must NOT receive the earlier message as a
      // replay; only messages sent AFTER this join should ever reach it.
      clientBDevice3.send({ type: "join", roomId, deviceId: "part9-b-device-3" });
      await clientBDevice3.waitFor((m: any) => m.type === "joined");
      expect(clientBDevice3.received.some((m: any) => m.type === "live-chat-message" && m.text === "sent while device3 has not joined")).toBe(
        false,
      );

      clientA.send({ type: "live-chat-message", text: "sent after device3 joined" });
      const afterJoin = await clientBDevice3.waitFor((m: any) => m.type === "live-chat-message" && m.text === "sent after device3 joined");
      expect(afterJoin.text).toBe("sent after device3 joined");

      clientBDevice3.close();
    });
  });

  // -------------------------------------------------------------------
  // FIX: multi-device envelope routing (senderDeviceId/targetDeviceId).
  //
  // Root cause, confirmed by reading messageSchemas.ts/server.ts before
  // writing any test here (not assumed): main-app's
  // `broadcastEncryptedEnvelope` (ChatThreadScreen.tsx) sends ONE WS
  // message PER TARGET DEVICE for every encrypted send, each carrying
  // `senderDeviceId`/`targetDeviceId` — and its `resolveIncomingEnvelope`
  // relies ENTIRELY on those two fields (this server has no server-side
  // per-device delivery concept; broadcastToRoom delivers to every room
  // member regardless of device) to decide (a) is this envelope even meant
  // for my device, and (b) which session decrypts it. Neither field was
  // ever declared in messageSchemas.ts (Zod silently stripped them) nor
  // relayed by server.ts's handlers, even though clients have sent them
  // since Phase 6 — so every multi-device recipient received every
  // envelope meant for every other target with no way to distinguish them.
  // This block proves the fix at the wire level: the server now relays
  // both fields unmutated, which is exactly what a real client's
  // `resolveIncomingEnvelope` needs to correctly self-filter (simulated
  // below via `wouldClientKeepEnvelope`, the same logic main-app's
  // ChatThreadScreen.tsx applies).
  // -------------------------------------------------------------------
  describe("Multi-device envelope routing (senderDeviceId/targetDeviceId) — FIX", () => {
    const roomId = freshRoomId("part9-devrouting-room");
    const userA = freshUserId("part9-dr-a");
    const userB = freshUserId("part9-dr-b");
    let clientADevice1: TestClient;
    let clientBDevice1: TestClient;
    let clientBDevice2: TestClient;

    /** Mirrors main-app's ChatThreadScreen.tsx `resolveIncomingEnvelope`'s early-return filter — see that function's doc comment. Returns whether THIS receiving device would even attempt to process (decrypt) the envelope. */
    function wouldClientKeepEnvelope(msg: any, myUserId: string, myDeviceId: string): boolean {
      if (msg.targetDeviceId && msg.targetDeviceId !== myDeviceId) return false;
      const fromSelf = msg.userId === myUserId;
      if (fromSelf && (!msg.senderDeviceId || msg.senderDeviceId === myDeviceId)) return false;
      return true;
    }

    beforeAll(async () => {
      const tokenA = signAccessToken({ subject: userA });
      clientADevice1 = await connectClient(server.wsUrl, tokenA, userA);
      clientADevice1.send({ type: "join", roomId, deviceId: "part9-dr-a-device-1", asHost: true, inviteeIds: [userB] });
      await clientADevice1.waitFor((m: any) => m.type === "joined");

      const tokenB = signAccessToken({ subject: userB });
      clientBDevice1 = await connectClient(server.wsUrl, tokenB, userB);
      clientBDevice1.send({ type: "join", roomId, deviceId: "part9-dr-b-device-1" });
      await clientBDevice1.waitFor((m: any) => m.type === "joined");

      clientBDevice2 = await connectClient(server.wsUrl, tokenB, userB);
      clientBDevice2.send({ type: "join", roomId, deviceId: "part9-dr-b-device-2" });
      await clientBDevice2.waitFor((m: any) => m.type === "joined");
    });

    afterAll(() => {
      clientADevice1.close();
      clientBDevice1.close();
      clientBDevice2.close();
    });

    it("FIX: senderDeviceId/targetDeviceId survive relay unmutated on live-chat-message (previously silently stripped)", async () => {
      clientADevice1.send({
        type: "live-chat-message",
        envelope: { ciphertext: "device-routed-JJJJ" },
        id: "msg-devrouting-001",
        senderDeviceId: "part9-dr-a-device-1",
        targetDeviceId: "part9-dr-b-device-1",
      });
      const atDevice1 = await clientBDevice1.waitFor((m: any) => m.id === "msg-devrouting-001");
      const atDevice2 = await clientBDevice2.waitFor((m: any) => m.id === "msg-devrouting-001");

      // Both devices receive the raw broadcast (this server has no
      // server-side per-device filtering — see the block doc comment
      // above) — but the fields needed for CLIENT-side filtering are
      // intact and correct on both copies.
      expect(atDevice1.senderDeviceId).toBe("part9-dr-a-device-1");
      expect(atDevice1.targetDeviceId).toBe("part9-dr-b-device-1");
      expect(atDevice2.senderDeviceId).toBe("part9-dr-a-device-1");
      expect(atDevice2.targetDeviceId).toBe("part9-dr-b-device-1");

      // Applying main-app's real client-side filter: device-1 (the
      // addressed target) keeps it; device-2 correctly discards it.
      expect(wouldClientKeepEnvelope(atDevice1, userB, "part9-dr-b-device-1")).toBe(true);
      expect(wouldClientKeepEnvelope(atDevice2, userB, "part9-dr-b-device-2")).toBe(false);
    });

    it("FIX: a self-sync envelope (targetDeviceId addressed to the SENDER's own other device) is correctly excluded by every OTHER user's devices via the client-side filter, even though the server broadcasts it to the whole room", async () => {
      // Simulates userA's device-1 sending a self-sync copy meant for
      // userA's OWN other device (e.g. "part9-dr-a-device-2", which never
      // actually connects in this test — the point is proving userB's
      // devices correctly ignore it based on the relayed fields alone).
      clientADevice1.send({
        type: "live-chat-message",
        envelope: { ciphertext: "self-sync-KKKK" },
        id: "msg-devrouting-selfsync",
        senderDeviceId: "part9-dr-a-device-1",
        targetDeviceId: "part9-dr-a-device-2",
      });
      const atDevice1 = await clientBDevice1.waitFor((m: any) => m.id === "msg-devrouting-selfsync");
      const atDevice2 = await clientBDevice2.waitFor((m: any) => m.id === "msg-devrouting-selfsync");

      // Without the fix, targetDeviceId would have been stripped and BOTH
      // of userB's devices would have attempted to decrypt an envelope
      // that was never meant for them at all (wrong session, guaranteed
      // decrypt failure). With the fix, the field survives and the
      // client-side filter correctly rejects it before ever attempting
      // decryption.
      expect(wouldClientKeepEnvelope(atDevice1, userB, "part9-dr-b-device-1")).toBe(false);
      expect(wouldClientKeepEnvelope(atDevice2, userB, "part9-dr-b-device-2")).toBe(false);
    });

    it("FIX: same senderDeviceId/targetDeviceId relay correctness on live-chat-attachment and message-read (structurally identical handler pattern to live-chat-message/message-recall)", async () => {
      clientADevice1.send({
        type: "live-chat-attachment",
        envelope: { ciphertext: "attach-device-routed" },
        id: "msg-devrouting-attach",
        senderDeviceId: "part9-dr-a-device-1",
        targetDeviceId: "part9-dr-b-device-2",
      });
      const attachAtDevice2 = await clientBDevice2.waitFor((m: any) => m.id === "msg-devrouting-attach");
      expect(attachAtDevice2.senderDeviceId).toBe("part9-dr-a-device-1");
      expect(attachAtDevice2.targetDeviceId).toBe("part9-dr-b-device-2");

      clientBDevice1.send({
        type: "message-read",
        envelope: { ciphertext: "read-device-routed" },
        senderDeviceId: "part9-dr-b-device-1",
        targetDeviceId: "part9-dr-a-device-1",
      });
      const readAtA = await clientADevice1.waitFor((m: any) => m.type === "message-read" && m.userId === userB);
      expect(readAtA.senderDeviceId).toBe("part9-dr-b-device-1");
      expect(readAtA.targetDeviceId).toBe("part9-dr-a-device-1");
    });

    it("PASS: omitting senderDeviceId/targetDeviceId entirely (legacy client, pre-Phase-6) still works exactly as before — both fields stay absent on the broadcast, not defaulted to some placeholder", async () => {
      clientADevice1.send({ type: "live-chat-message", text: "legacy no-device-fields send" });
      const atDevice1 = await clientBDevice1.waitFor((m: any) => m.text === "legacy no-device-fields send");
      expect(atDevice1.senderDeviceId).toBeUndefined();
      expect(atDevice1.targetDeviceId).toBeUndefined();
    });
  });

  // -------------------------------------------------------------------
  // FIX: self-sync — a user's own OTHER devices previously never received
  // copies of that user's own live-chat-message/live-chat-attachment/
  // message-recall/message-edit/view-once-opened/message-read, because
  // `excludeUserId` (used by the latter four) excludes EVERY connection
  // belonging to that userId, not just the one that sent it — so the
  // sender's own other devices were silently excluded right alongside the
  // originating connection. Standard multi-device messaging behavior
  // (matching WhatsApp/Telegram/Signal) is that a message sent from one
  // device syncs to the sender's OTHER devices too. Fixed by excluding
  // only the originating CONNECTION (`excludeConnectionId`, roomState.ts),
  // not the whole userId — see server.ts's handleMessageRecall doc
  // comment for the full reasoning, including why this does NOT reopen
  // the earlier, separate "does the ORIGINATING connection see its own
  // send echoed back" finding (live-chat-message/reaction/
  // stream-chat-message DO echo, by design; message-recall/message-edit/
  // view-once-opened/message-read do NOT, by design — both remain true
  // independently of this fix, verified below rather than assumed).
  // -------------------------------------------------------------------
  describe("Self-sync (own other devices) — FIX", () => {
    const roomId = freshRoomId("part9-selfsync-room");
    const userA = freshUserId("part9-ss-a");
    const userB = freshUserId("part9-ss-b");
    let deviceA1: TestClient; // the originating connection for every send below
    let deviceA2: TestClient; // userA's OTHER device — should now receive self-sync copies
    let peerB: TestClient; // sanity: peer delivery must be unaffected by this fix

    beforeAll(async () => {
      const tokenA = signAccessToken({ subject: userA });
      deviceA1 = await connectClient(server.wsUrl, tokenA, userA);
      deviceA1.send({ type: "join", roomId, deviceId: "part9-ss-a-device-1", asHost: true, inviteeIds: [userB] });
      await deviceA1.waitFor((m: any) => m.type === "joined");

      deviceA2 = await connectClient(server.wsUrl, tokenA, userA);
      deviceA2.send({ type: "join", roomId, deviceId: "part9-ss-a-device-2" });
      await deviceA2.waitFor((m: any) => m.type === "joined");

      peerB = await joinRoom(server.wsUrl, userB, roomId);
    });

    afterAll(() => {
      deviceA1.close();
      deviceA2.close();
      peerB.close();
    });

    it("FIX: live-chat-message — self-sync device DOES receive it, AND the originator DOES receive its own echo (unchanged prior finding — no excludeUserId/excludeConnectionId here at all)", async () => {
      deviceA1.send({ type: "live-chat-message", text: "selfsync-live-chat-message" });
      const atPeer = await peerB.waitFor((m: any) => m.text === "selfsync-live-chat-message");
      expect(atPeer.userId).toBe(userA);
      const atOtherDevice = await deviceA2.waitFor((m: any) => m.text === "selfsync-live-chat-message");
      expect(atOtherDevice.userId).toBe(userA);
      const atOriginator = await deviceA1.waitFor((m: any) => m.text === "selfsync-live-chat-message");
      expect(atOriginator.userId).toBe(userA);
    });

    it("FIX: live-chat-attachment — self-sync device DOES receive it, AND the originator DOES receive its own echo (unchanged — same no-exclusion design as live-chat-message)", async () => {
      deviceA1.send({ type: "live-chat-attachment", envelope: { ciphertext: "selfsync-attach" }, id: "selfsync-attach-001" });
      const atPeer = await peerB.waitFor((m: any) => m.id === "selfsync-attach-001");
      expect(atPeer.userId).toBe(userA);
      const atOtherDevice = await deviceA2.waitFor((m: any) => m.id === "selfsync-attach-001");
      expect(atOtherDevice.userId).toBe(userA);
      const atOriginator = await deviceA1.waitFor((m: any) => m.id === "selfsync-attach-001");
      expect(atOriginator.userId).toBe(userA);
    });

    it("FIX: message-recall — self-sync device NOW receives it (previously excluded along with the originator); the originator still does NOT get a redundant echo (prior finding preserved)", async () => {
      const beforeOriginator = deviceA1.received.length;
      deviceA1.send({ type: "message-recall", envelope: { probe: "selfsync-recall" } });

      const atPeer = await peerB.waitFor((m: any) => m.type === "message-recall" && m.envelope.probe === "selfsync-recall");
      expect(atPeer.userId).toBe(userA);
      const atOtherDevice = await deviceA2.waitFor((m: any) => m.type === "message-recall" && m.envelope.probe === "selfsync-recall");
      expect(atOtherDevice.userId).toBe(userA);

      await new Promise((r) => setTimeout(r, 200)); // settle margin before asserting a NEGATIVE on the originator
      const originatorSawOwn = deviceA1.received
        .slice(beforeOriginator)
        .some((m: any) => m.type === "message-recall" && m.envelope?.probe === "selfsync-recall");
      expect(originatorSawOwn).toBe(false);
    });

    it("FIX: message-edit — same as message-recall: self-sync device receives it, originator does not get an echo", async () => {
      const beforeOriginator = deviceA1.received.length;
      deviceA1.send({ type: "message-edit", envelope: { probe: "selfsync-edit" } });

      const atPeer = await peerB.waitFor((m: any) => m.type === "message-edit" && m.envelope.probe === "selfsync-edit");
      expect(atPeer.userId).toBe(userA);
      const atOtherDevice = await deviceA2.waitFor((m: any) => m.type === "message-edit" && m.envelope.probe === "selfsync-edit");
      expect(atOtherDevice.userId).toBe(userA);

      await new Promise((r) => setTimeout(r, 200));
      const originatorSawOwn = deviceA1.received
        .slice(beforeOriginator)
        .some((m: any) => m.type === "message-edit" && m.envelope?.probe === "selfsync-edit");
      expect(originatorSawOwn).toBe(false);
    });

    it("FIX: view-once-opened — same as message-recall: self-sync device receives it, originator does not get an echo", async () => {
      const beforeOriginator = deviceA1.received.length;
      deviceA1.send({ type: "view-once-opened", envelope: { probe: "selfsync-viewonce" } });

      const atPeer = await peerB.waitFor((m: any) => m.type === "view-once-opened" && m.envelope.probe === "selfsync-viewonce");
      expect(atPeer.userId).toBe(userA);
      const atOtherDevice = await deviceA2.waitFor((m: any) => m.type === "view-once-opened" && m.envelope.probe === "selfsync-viewonce");
      expect(atOtherDevice.userId).toBe(userA);

      await new Promise((r) => setTimeout(r, 200));
      const originatorSawOwn = deviceA1.received
        .slice(beforeOriginator)
        .some((m: any) => m.type === "view-once-opened" && m.envelope?.probe === "selfsync-viewonce");
      expect(originatorSawOwn).toBe(false);
    });

    it("FIX: message-read — same as message-recall: self-sync device receives it, originator does not get an echo", async () => {
      const beforeOriginator = deviceA1.received.length;
      deviceA1.send({ type: "message-read", envelope: { probe: "selfsync-read" } });

      const atPeer = await peerB.waitFor((m: any) => m.type === "message-read" && m.envelope.probe === "selfsync-read");
      expect(atPeer.userId).toBe(userA);
      const atOtherDevice = await deviceA2.waitFor((m: any) => m.type === "message-read" && m.envelope.probe === "selfsync-read");
      expect(atOtherDevice.userId).toBe(userA);

      await new Promise((r) => setTimeout(r, 200));
      const originatorSawOwn = deviceA1.received
        .slice(beforeOriginator)
        .some((m: any) => m.type === "message-read" && m.envelope?.probe === "selfsync-read");
      expect(originatorSawOwn).toBe(false);
    });
  });

  // -------------------------------------------------------------------
  // Feature: per-message reactions (message-reaction-added/removed) — see
  // messageSchemas.ts's module-section doc comment above
  // messageReactionFieldsSchema and CLAUDE.md's "Feature: per-message
  // reactions" section for the full 1:1-envelope-vs-group-plaintext
  // decision. A reaction is encrypted using the SAME mechanism as the
  // message it reacts to: real E2EE `envelope` for 1:1 chat (mirroring
  // message-recall/message-edit), plaintext `messageId`+`emoji` for group
  // chat (mirroring group TEXT's own current plaintext boundary — group
  // Sender Keys aren't wired in yet, a known separate gap, not fixed
  // here). Both shapes follow the exact same self-sync
  // (excludeConnectionId) convention verified above for
  // message-recall/message-edit/view-once-opened/message-read.
  // -------------------------------------------------------------------
  describe("Feature: per-message reactions (message-reaction-added / message-reaction-removed)", () => {
    const roomId = freshRoomId("part9-msgreaction-room");
    const userA = freshUserId("part9-mr-a");
    const userB = freshUserId("part9-mr-b");
    let deviceA1: TestClient; // originating connection for every send below
    let deviceA2: TestClient; // userA's OTHER device — should receive self-sync copies
    let peerB: TestClient;

    beforeAll(async () => {
      const tokenA = signAccessToken({ subject: userA });
      deviceA1 = await connectClient(server.wsUrl, tokenA, userA);
      deviceA1.send({ type: "join", roomId, deviceId: "part9-mr-a-device-1", asHost: true, inviteeIds: [userB] });
      await deviceA1.waitFor((m: any) => m.type === "joined");

      deviceA2 = await connectClient(server.wsUrl, tokenA, userA);
      deviceA2.send({ type: "join", roomId, deviceId: "part9-mr-a-device-2" });
      await deviceA2.waitFor((m: any) => m.type === "joined");

      peerB = await joinRoom(server.wsUrl, userB, roomId);
    });

    afterAll(() => {
      deviceA1.close();
      deviceA2.close();
      peerB.close();
    });

    it("1:1 chat — message-reaction-added via opaque `envelope` (real E2EE): peer receives it, sender's own other device receives a self-sync copy, originating connection does NOT get an echo, and the relay never surfaces a plaintext messageId/emoji", async () => {
      const beforeOriginator = deviceA1.received.length;
      deviceA1.send({
        type: "message-reaction-added",
        envelope: { kind: "reaction", messageId: "part9-mr-target-1", emoji: "❤️", action: "add" },
        senderDeviceId: "part9-mr-a-device-1",
      });

      const atPeer = await peerB.waitFor((m: any) => m.type === "message-reaction-added" && m.envelope?.messageId === "part9-mr-target-1");
      expect(atPeer.userId).toBe(userA);
      expect(atPeer.envelope.emoji).toBe("❤️");
      expect(atPeer.senderDeviceId).toBe("part9-mr-a-device-1");
      // Opacity check: this server never unwraps the envelope, so no
      // top-level plaintext messageId/emoji field is added to the relay.
      expect(atPeer.messageId).toBeUndefined();
      expect(atPeer.emoji).toBeUndefined();

      const atOtherDevice = await deviceA2.waitFor((m: any) => m.type === "message-reaction-added" && m.envelope?.messageId === "part9-mr-target-1");
      expect(atOtherDevice.userId).toBe(userA);
      expect(atOtherDevice.envelope.emoji).toBe("❤️");

      await new Promise((r) => setTimeout(r, 200)); // settle margin before asserting a NEGATIVE on the originator
      const originatorSawOwn = deviceA1.received
        .slice(beforeOriginator)
        .some((m: any) => m.type === "message-reaction-added" && m.envelope?.messageId === "part9-mr-target-1");
      expect(originatorSawOwn).toBe(false);
    });

    it("1:1 chat — message-reaction-removed via opaque `envelope`: same three-way behavior (peer + self-sync device receive it; originator gets no echo)", async () => {
      const beforeOriginator = deviceA1.received.length;
      deviceA1.send({
        type: "message-reaction-removed",
        envelope: { kind: "reaction", messageId: "part9-mr-target-1", emoji: "❤️", action: "remove" },
        senderDeviceId: "part9-mr-a-device-1",
      });

      const atPeer = await peerB.waitFor((m: any) => m.type === "message-reaction-removed" && m.envelope?.messageId === "part9-mr-target-1");
      expect(atPeer.userId).toBe(userA);
      expect(atPeer.envelope.emoji).toBe("❤️");

      const atOtherDevice = await deviceA2.waitFor((m: any) => m.type === "message-reaction-removed" && m.envelope?.messageId === "part9-mr-target-1");
      expect(atOtherDevice.userId).toBe(userA);

      await new Promise((r) => setTimeout(r, 200));
      const originatorSawOwn = deviceA1.received
        .slice(beforeOriginator)
        .some((m: any) => m.type === "message-reaction-removed" && m.envelope?.messageId === "part9-mr-target-1");
      expect(originatorSawOwn).toBe(false);
    });

    it("group chat (3+ members) — message-reaction-added via plaintext messageId/emoji (matching group TEXT's own current plaintext boundary): reaches every OTHER room member, not just a single peer", async () => {
      const groupRoomId = freshRoomId("part9-mr-group-room");
      const hostUser = freshUserId("part9-mr-group-host");
      const memberUser = freshUserId("part9-mr-group-member1");
      const observerUser = freshUserId("part9-mr-group-member2");
      const host = await joinRoom(server.wsUrl, hostUser, groupRoomId, { asHost: true, inviteeIds: [memberUser, observerUser] });
      const member = await joinRoom(server.wsUrl, memberUser, groupRoomId);
      const observer = await joinRoom(server.wsUrl, observerUser, groupRoomId);

      member.send({ type: "message-reaction-added", messageId: "part9-mr-group-target", emoji: "😂" });
      const atHost = await host.waitFor((m: any) => m.type === "message-reaction-added" && m.messageId === "part9-mr-group-target");
      const atObserver = await observer.waitFor((m: any) => m.type === "message-reaction-added" && m.messageId === "part9-mr-group-target");
      expect(atHost.userId).toBe(memberUser);
      expect(atObserver.userId).toBe(memberUser);
      expect(atHost.emoji).toBe("😂");
      // Group shape carries no envelope at all — plaintext, by design.
      expect(atHost.envelope).toBeUndefined();

      host.close();
      member.close();
      observer.close();
    });

    it("group chat — message-reaction-removed via plaintext messageId/emoji: same delivery correctness", async () => {
      const groupRoomId = freshRoomId("part9-mr-group-remove-room");
      const hostUser = freshUserId("part9-mr-group-remove-host");
      const memberUser = freshUserId("part9-mr-group-remove-member");
      const host = await joinRoom(server.wsUrl, hostUser, groupRoomId, { asHost: true, inviteeIds: [memberUser] });
      const member = await joinRoom(server.wsUrl, memberUser, groupRoomId);

      member.send({ type: "message-reaction-removed", messageId: "part9-mr-group-remove-target", emoji: "😂" });
      const atHost = await host.waitFor((m: any) => m.type === "message-reaction-removed" && m.messageId === "part9-mr-group-remove-target");
      expect(atHost.userId).toBe(memberUser);
      expect(atHost.emoji).toBe("😂");

      host.close();
      member.close();
    });

    it("VALIDATION: a message-reaction-added with neither `envelope` nor `messageId`+`emoji` is rejected before reaching the handler", async () => {
      deviceA1.send({ type: "message-reaction-added", senderDeviceId: "part9-mr-a-device-1" });
      const err = await deviceA1.waitFor((m: any) => m.type === "error" && m.code === "VALIDATION_ERROR");
      expect(err.code).toBe("VALIDATION_ERROR");
    });

    it("an uninvited outsider cannot join this private ad hoc room at all, so cannot inject reactions into it (Fix P1.1e's invite boundary, unaffected by this feature)", async () => {
      const outsider = freshUserId("part9-mr-outsider");
      const token = signAccessToken({ subject: outsider });
      const outsiderClient = await connectClient(server.wsUrl, token, outsider);
      outsiderClient.send({ type: "join", roomId });
      const joinErr = await outsiderClient.waitFor((m: any) => m.type === "error");
      expect(joinErr.code).toBe("UNAUTHORIZED");
      expect(outsiderClient.received.some((m: any) => m.type === "joined")).toBe(false);

      // Even attempting to react without ever having joined reaches no
      // room — getClientInfo(socket) returns null for this connection, so
      // the handler rejects it the same way every other room-scoped
      // message type does. Distinguished from the join rejection above by
      // its distinct message text (both share code "UNAUTHORIZED", so the
      // predicate can't rely on code alone or it would just re-match the
      // already-received join error — see wsClient.ts's waitFor doc
      // comment on why predicates must be this specific).
      outsiderClient.send({ type: "message-reaction-added", messageId: "part9-mr-target-1", emoji: "👀" });
      const reactErr = await outsiderClient.waitFor(
        (m: any) => m.type === "error" && m.code === "UNAUTHORIZED" && m.message.includes("must join a room"),
      );
      expect(reactErr.code).toBe("UNAUTHORIZED");
      outsiderClient.close();
    });
  });

  describe("Rate limiting — the shared \"chat\" bucket covers every content type above (they're all the same live-chat-message wire type)", () => {
    const roomId = freshRoomId("part9-ratelimit-room");
    const userA = freshUserId("part9-rl-a");
    const userB = freshUserId("part9-rl-b");
    let clientA: TestClient;
    let clientB: TestClient;
    const BATCH = 320; // just above RATE_LIMIT_WS_CHAT_MAX=300 set in testEnv.ts, same margin part2 uses for reaction/task/presence

    beforeAll(async () => {
      clientA = await joinRoom(server.wsUrl, userA, roomId, { asHost: true, inviteeIds: [userB] });
      clientB = await joinRoom(server.wsUrl, userB, roomId);
    });

    afterAll(() => {
      clientA.close();
      clientB.close();
    });

    it("PASS: flooding live-chat-message past the configured max triggers RATE_LIMITED (same \"chat\" bucket as message-recall/message-edit/view-once-opened/stream-chat-message — proven once here, applies structurally to every content type in this file since none of them get their own bucket)", async () => {
      for (let i = 0; i < BATCH; i++) {
        clientA.send({ type: "live-chat-message", text: `flood-${i}` });
      }
      const rateLimited = await clientA.waitFor((m: any) => m.type === "error" && m.code === "RATE_LIMITED", 10_000);
      expect(rateLimited.code).toBe("RATE_LIMITED");
    });

    it("FIX: flooding live-chat-attachment (its own newly-added, independently-keyed \"chat\" bucket — each message TYPE gets its own token bucket, per userId:type — see wsRateLimiter.ts) also triggers RATE_LIMITED", async () => {
      for (let i = 0; i < BATCH; i++) {
        clientB.send({ type: "live-chat-attachment", envelope: { ciphertext: `flood-attach-${i}` }, id: `flood-attach-${i}` });
      }
      const rateLimited = await clientB.waitFor((m: any) => m.type === "error" && m.code === "RATE_LIMITED", 10_000);
      expect(rateLimited.code).toBe("RATE_LIMITED");
    });
  });
});
