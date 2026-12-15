// -----------------------------------------------------------------------------
// PART 68 — Medium round 3 (calls and system): /metrics needs its token when
// one is set; /health says only that the service is up; one report per
// person per item, missing items are 404, authors can't report their own
// posts, and report text loses angle brackets; every 429 carries
// Retry-After; copies of one send to many devices count once.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { config } from "../src/config.js";
import { WsMessageRateLimiter } from "../src/ratelimit/wsRateLimiter.js";

describe("Part 68 — Medium round 3: calls and system", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [a, b, c, d] = ["a", "b", "c", "d"].map((n) => `part68-${n}-${stamp}`);
  let postId = "";
  const http = async (method: string, path: string, u: string | null, body?: unknown) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (u) headers.Authorization = `Bearer ${signAccessToken({ subject: u })}`;
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, headers: r.headers, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
    for (const u of [a, b, c, d]) await pool.query(`INSERT INTO users (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [u]);
    const r = await pool.query<{ id: string }>(`INSERT INTO pulse_posts (author_user_id, caption) VALUES ($1, 'hello') RETURNING id`, [a]);
    postId = r.rows[0].id;
  });
  afterAll(async () => {
    await pool.query(`DELETE FROM content_reports WHERE reporter_user_id LIKE 'part68-%'`);
    await pool.query(`DELETE FROM pulse_posts WHERE author_user_id LIKE 'part68-%'`);
  });

  it("/health shows only that the service is up", async () => {
    const r = await fetch(`${server.baseUrl}/health`);
    const j = await r.json();
    expect(Object.keys(j).sort()).toEqual(["service", "status"]);
  });

  it("/metrics needs the bearer token when one is set", async () => {
    const cfg = config as unknown as { metricsToken: string | undefined };
    const before = cfg.metricsToken;
    cfg.metricsToken = "part68-metrics-secret-123";
    try {
      expect((await fetch(`${server.baseUrl}/metrics`)).status).toBe(401);
      expect((await fetch(`${server.baseUrl}/metrics`, { headers: { Authorization: "Bearer wrong" } })).status).toBe(401);
      const ok = await fetch(`${server.baseUrl}/metrics`, { headers: { Authorization: "Bearer part68-metrics-secret-123", Origin: "http://evil.example" } });
      expect(ok.status).toBe(200);
      expect(ok.headers.get("access-control-allow-origin")).toBeNull();
    } finally {
      cfg.metricsToken = before;
    }
  });

  it("keeps one report per person per post and cleans the text", async () => {
    const first = await http("POST", "/content-reports", b, { contentType: "pulse_post", contentId: postId, reason: "spam", details: "<script>x</script> bad" });
    expect(first.status).toBe(201);
    expect(first.j.report.details).toBe("scriptx/script bad");
    expect(first.j.report.reportedUserId).toBe(a);
    const again = await http("POST", "/content-reports", b, { contentType: "pulse_post", contentId: postId, reason: "harassment" });
    expect(again.status).toBe(200);
    expect(again.j.alreadyReported).toBe(true);
    expect(again.j.report.id).toBe(first.j.report.id);
    const rows = await pool.query(`SELECT 1 FROM content_reports WHERE reporter_user_id = $1`, [b]);
    expect(rows.rowCount).toBe(1);
  });

  it("refuses reports on missing posts, your own posts, and with no reason", async () => {
    const missing = await http("POST", "/content-reports", c, { contentType: "spark", contentId: "00000000-0000-4000-8000-000000000000", reason: "spam" });
    expect(missing.status).toBe(404);
    const own = await http("POST", "/content-reports", a, { contentType: "pulse_post", contentId: postId, reason: "spam" });
    expect(own.status).toBe(400);
    const noReason = await http("POST", "/content-reports", c, { contentType: "pulse_post", contentId: postId, reason: "" });
    expect(noReason.status).toBe(400);
    expect(noReason.j.error).toBe("Pick a reason for the report.");
  });

  it("sends Retry-After with every 429", async () => {
    let last: Awaited<ReturnType<typeof http>> | undefined;
    for (let i = 0; i < 12; i++) {
      last = await http("POST", "/content-reports", d, { contentType: "spark", contentId: "00000000-0000-4000-8000-000000000001", reason: "spam" });
      if (last.status === 429) break;
    }
    expect(last!.status).toBe(429);
    const wait = Number(last!.headers.get("retry-after"));
    expect(wait).toBeGreaterThanOrEqual(1);
    expect(wait).toBeLessThanOrEqual(120);
  });

  it("counts all device copies of one chat send as one", async () => {
    const limiter = new WsMessageRateLimiter();
    const u = `part68-ws-${stamp}`;
    const rule = config.wsRateLimits.chat;
    // One send to 30 devices, repeated: each send uses one token only.
    for (let send = 0; send < Math.min(rule.max, 3); send++) {
      const fan = `fan${send}${stamp}`.padEnd(8, "x");
      for (let copy = 0; copy < 30; copy++) expect(await limiter.allow(u, "live-chat-message", fan)).toBe(true);
    }
    await limiter.clearUser(u);
  });
});
