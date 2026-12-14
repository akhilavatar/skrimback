// -----------------------------------------------------------------------------
// Thin real-WebSocket test client: connects to the live test server over an
// actual `ws` connection (same client library main-app effectively talks
// the same protocol as, at the wire level), buffers every inbound message,
// and offers a `waitFor` helper for assertions that need to wait on a
// specific message rather than racing a fixed timeout.
// -----------------------------------------------------------------------------

import { WebSocket } from "ws";

export interface TestClient {
  socket: WebSocket;
  userId: string;
  received: unknown[];
  send(message: Record<string, unknown>): void;
  waitFor(predicate: (msg: any) => boolean, timeoutMs?: number): Promise<any>;
  waitForClose(timeoutMs?: number): Promise<{ code: number; reason: string }>;
  close(): void;
}

export function connectClient(wsUrl: string, token: string, userId: string): Promise<TestClient> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`${wsUrl}?token=${encodeURIComponent(token)}`);
    const received: unknown[] = [];
    const waiters: Array<{ predicate: (msg: any) => boolean; resolve: (msg: any) => void }> = [];

    const settleOpenReject = (err: Error) => {
      socket.removeAllListeners();
      reject(err);
    };

    socket.once("open", () => {
      socket.removeListener("error", settleOpenReject);
      resolve(client);
    });
    socket.once("error", settleOpenReject);

    socket.on("message", (data) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(data.toString());
      } catch {
        return;
      }
      received.push(parsed);
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].predicate(parsed)) {
          const [waiter] = waiters.splice(i, 1);
          waiter.resolve(parsed);
        }
      }
    });

    const client: TestClient = {
      socket,
      userId,
      received,
      send(message) {
        socket.send(JSON.stringify(message));
      },
      waitFor(predicate, timeoutMs = 5000) {
        // Checks the already-received buffer first (a match may have
        // arrived during a PRIOR `await` in the same test, e.g. while
        // awaiting a different client's delivery of the same broadcast —
        // real, near-simultaneous local deliveries, not a stale event).
        // Every predicate in this suite is written specific enough (exact
        // type + a distinguishing field like text/pollId/taskId) to only
        // ever match the ONE event a given call site actually triggered —
        // callers that can't make a predicate that specific (e.g. "wait
        // for a SECOND, structurally-identical event") need a different
        // approach (a fresh connection that's never received a first one,
        // as this suite does for its "joined"-after-rejoin cases) rather
        // than relying on this method to distinguish old from new.
        const already = received.find(predicate);
        if (already !== undefined) return Promise.resolve(already);
        return new Promise((res, rej) => {
          const timer = setTimeout(() => {
            const idx = waiters.findIndex((w) => w.predicate === predicate);
            if (idx >= 0) waiters.splice(idx, 1);
            rej(new Error(`Timed out after ${timeoutMs}ms waiting for a matching message. Received so far: ${JSON.stringify(received)}`));
          }, timeoutMs);
          waiters.push({
            predicate,
            resolve: (msg) => {
              clearTimeout(timer);
              res(msg);
            },
          });
        });
      },
      waitForClose(timeoutMs = 5000) {
        return new Promise((res, rej) => {
          if (socket.readyState === WebSocket.CLOSED) {
            res({ code: 1000, reason: "" });
            return;
          }
          const timer = setTimeout(() => rej(new Error(`Timed out after ${timeoutMs}ms waiting for close`)), timeoutMs);
          socket.once("close", (code, reasonBuf) => {
            clearTimeout(timer);
            res({ code, reason: reasonBuf.toString() });
          });
        });
      },
      close() {
        if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
          socket.close();
        }
      },
    };
  });
}

/** Rejects on either a WS "unexpected-response" (HTTP-level upgrade rejection, e.g. 401/429) or a normal "error" event — used to assert an upgrade is REJECTED, so this resolves with the rejection details instead of throwing. */
export function connectClientExpectingRejection(wsUrl: string, token: string): Promise<{ statusCode?: number }> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`${wsUrl}?token=${encodeURIComponent(token)}`);
    let settled = false;

    socket.once("unexpected-response", (_req, res) => {
      if (settled) return;
      settled = true;
      res.resume();
      resolve({ statusCode: res.statusCode });
    });
    socket.once("open", () => {
      if (settled) return;
      settled = true;
      socket.close();
      reject(new Error("Expected the WebSocket upgrade to be rejected, but it succeeded."));
    });
    socket.once("error", () => {
      if (settled) return;
      settled = true;
      resolve({});
    });
  });
}
