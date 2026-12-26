// -----------------------------------------------------------------------------
// PART 205 — 3D round V1: Vyapora 360° spin. Off by default (404 SPIN_OFF).
// When on: 12–24 frames, each checked like a photo; buyers see a spin only
// once every frame passed; one refused frame drops the whole spin.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { config } from "../src/config.js";
import { __setModerationOverride } from "../src/services/loveModeration.js";

describe("Part 205 — 3D round V1: Vyapora 360° spin", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const [seller, buyer] = ["seller", "buyer"].map((n) => `part205-${n}-${stamp}`);
  const http = async (method: string, path: string, u: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${signAccessToken({ subject: u })}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const frames = (n: number, tag = "f") => Array.from({ length: n }, (_, i) => `https://cdn.example.com/vyapora-media/${seller}/spin-${tag}${i}.webp`);
  let listingId = "";
  const wasEnabled = config.vyaporaSpin.enabled;

  beforeAll(async () => {
    server = await getTestServer();
    __setModerationOverride(async (url) => (url.includes("bad") ? { status: "rejected", reason: "Not allowed" } : { status: "approved" }));
    await http("PUT", "/vyapora/shop/me", seller, { name: "Spin Shop", sellerType: "shop", state: "Telangana", district: "Hyderabad" });
    const l = await http("POST", "/vyapora/listings", seller, { category: "other_products", title: "Brass lamp", unit: "piece", retailPricePaise: 50000 });
    listingId = l.j.listing.id;
  });
  afterAll(async () => {
    (config.vyaporaSpin as { enabled: boolean }).enabled = wasEnabled;
    __setModerationOverride(null);
    await pool.query("DELETE FROM vyapora_listings WHERE seller_id LIKE 'part205-%'");
    await pool.query("DELETE FROM vyapora_shops WHERE user_id LIKE 'part205-%'");
  });

  it("is off by default", async () => {
    (config.vyaporaSpin as { enabled: boolean }).enabled = false;
    const r = await http("PUT", `/vyapora/listings/${listingId}/spin`, seller, { frameUrls: frames(12) });
    expect(r.status).toBe(404);
    expect(r.j.code).toBe("SPIN_OFF");
    expect((await http("GET", "/vyapora/catalog", seller)).j.spin.enabled).toBe(false);
  });

  it("saves a checked spin that buyers then see", async () => {
    (config.vyaporaSpin as { enabled: boolean }).enabled = true;
    const r = await http("PUT", `/vyapora/listings/${listingId}/spin`, seller, { frameUrls: frames(12) });
    expect(r.status).toBe(200);
    expect(r.j.listing.spin.status).toBe("approved");
    expect(r.j.listing.spin.frames).toHaveLength(12);
    const asBuyer = await http("GET", `/vyapora/listings/${listingId}`, buyer);
    expect(asBuyer.j.listing.spin.frames.map((f: any) => f.url)).toEqual(frames(12));
  });

  it("refuses too few frames, and drops the whole spin when a frame is refused", async () => {
    expect((await http("PUT", `/vyapora/listings/${listingId}/spin`, seller, { frameUrls: frames(5) })).status).toBe(400);
    const bad = [...frames(11, "g"), `https://cdn.example.com/vyapora-media/${seller}/spin-bad.webp`];
    const r = await http("PUT", `/vyapora/listings/${listingId}/spin`, seller, { frameUrls: bad });
    expect(r.j.listing.spin.status).toBe("rejected");
    expect((await http("GET", `/vyapora/listings/${listingId}`, buyer)).j.listing.spin).toBeNull();
  });

  it("lets only the seller remove it", async () => {
    expect((await http("DELETE", `/vyapora/listings/${listingId}/spin`, buyer)).status).toBe(404);
    const r = await http("DELETE", `/vyapora/listings/${listingId}/spin`, seller);
    expect(r.status).toBe(200);
    expect(r.j.listing.spin).toBeNull();
  });
});
