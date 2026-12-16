// -----------------------------------------------------------------------------
// PART 78 — Low round 1 (sign-in and safety): no rank for 0 Pulse, upload
// links check the file's extension against its type and cap the size, and the
// states list carries Hindi and local names.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { extensionMatchesType, maxUploadBytesFor } from "../src/services/s3PresignedUrlService.js";
import { statesWithDistricts } from "../src/services/geoService.js";

describe("Part 78 — Low round 1", () => {
  let server: TestServerHandle;
  const tag = `p78${Date.now().toString(36)}`;
  const me = `${tag}-a`;
  const http = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };

  beforeAll(async () => {
    server = await getTestServer();
  });
  afterAll(async () => {
    await pool.query("DELETE FROM user_stats WHERE user_id LIKE 'p78%'").catch(() => {});
  });

  it("TRM-B18: no rank until there is some Pulse", async () => {
    const r = await http(me, "GET", "/user-stats/me");
    expect(r.status).toBe(200);
    expect(r.j.pulseScore).toBe(0);
    expect(r.j.rank).toBeNull();
    await pool.query(
      `INSERT INTO user_stats (user_id, pulse_score) VALUES ($1, 5) ON CONFLICT (user_id) DO UPDATE SET pulse_score = 5`,
      [me],
    );
    const r2 = await http(me, "GET", "/user-stats/me");
    expect(typeof r2.j.rank).toBe("number");
    expect(r2.j.rank).toBeGreaterThan(0);
  });

  it("SYS-B05: extension must match the type, sizes are capped, no setting names in replies", async () => {
    expect(extensionMatchesType(`pulse-media/${me}/x.exe`, "image/png")).toBe(false);
    expect(extensionMatchesType(`pulse-media/${me}/x.PNG`, "image/png")).toBe(true);
    expect(extensionMatchesType(`chat-media/${me}/report.exe`, "application/octet-stream")).toBe(true);
    expect(extensionMatchesType(`pulse-media/${me}/noext`, "image/jpeg")).toBe(true);
    expect(maxUploadBytesFor("image/png")).toBe(25 * 1024 * 1024);

    const bad = await http(me, "POST", "/media/presigned-url", { path: `pulse-media/${me}/x.exe`, contentType: "image/png", contentLength: 10 });
    expect(bad.status).toBe(400);
    const big = await http(me, "POST", "/media/presigned-url", { path: `pulse-media/${me}/x.png`, contentType: "image/png", contentLength: 40 * 1024 * 1024 });
    expect(big.status).toBe(400);
    const ok = await http(me, "POST", "/media/presigned-url", { path: `pulse-media/${me}/x.png`, contentType: "image/png", contentLength: 1000 });
    expect(ok.status).not.toBe(400);
    expect(JSON.stringify(ok.j)).not.toMatch(/S3_BUCKET_NAME|S3_REGION/);
  });

  it("SYS-B06: every state and UT has a Hindi name", () => {
    const states = statesWithDistricts();
    const missing = states.filter((s) => !s.nameHi).map((s) => s.name);
    expect(missing).toEqual([]);
    const up = states.find((s) => s.name === "Uttar Pradesh");
    expect(up?.nameHi).toBe("उत्तर प्रदेश");
  });
});
