// -----------------------------------------------------------------------------
// PART 72 — Medium round 7: Worlds (server side).
//
// Live against the real server and Postgres:
//   - WLD-B17: a paid World needs a price.
//   - WLD-B18: a private World's coin price/payment is hidden from strangers.
//   - WLD-B20: only pending requests can be approved or denied; a declined
//     person waits 7 days; asking again while pending doesn't re-notify.
//   - WLD-B03: an event keeps the exact moment the creator picked.
//   - WLD-B33/B25: voice room mute/promote only for people in the room, a
//     removed person can't come back, and the active-room lookup names
//     who is in the room.
//   - WLD-B40: entries paid with coins are not counted as rupee revenue.
// -----------------------------------------------------------------------------
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTestServer, type TestServerHandle } from "./helpers/testServer.js";
import { signAccessToken } from "./helpers/testAuth.js";
import { pool } from "../src/db/pool.js";
import { giveAdultDob } from "./helpers/adultDob.js";
import { markRemovedFromRoom } from "../src/redis/roomModeration.js";
import { worldVoiceRoomId } from "../src/types/room.types.js";

describe("Part 72 — Medium round 7 (Worlds)", () => {
  let server: TestServerHandle;
  const stamp = Date.now().toString(36);
  const u = (n: string) => `p72-${n}-${stamp}`;
  const [owner, asker, stranger, member] = ["owner", "asker", "stranger", "member"].map(u);
  const http = async (method: string, path: string, who: string, body?: unknown) => {
    const r = await fetch(`${server.baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${signAccessToken({ subject: who })}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, j: (await r.json().catch(() => ({}))) as any };
  };
  const wait = () => new Promise((r) => setTimeout(r, 300));
  let privPaid = "";
  let openId = "";

  beforeAll(async () => {
    server = await getTestServer();
    for (const id of [owner, asker, stranger, member]) {
      await pool.query(`INSERT INTO users (user_id, display_name) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING`, [id, `Name ${id.split("-")[1]}`]);
    }
    await giveAdultDob(owner, asker, stranger, member);
  });

  afterAll(async () => {
    await pool.query("DELETE FROM notifications WHERE recipient_user_id LIKE 'p72-%' OR actor_user_id LIKE 'p72-%'");
    await pool.query("DELETE FROM payment_orders WHERE user_id LIKE 'p72-%'");
    await pool.query("DELETE FROM world_voice_sessions WHERE started_by_user_id LIKE 'p72-%'").catch(() => {});
  });

  it("refuses a paid World with no price (WLD-B17)", async () => {
    const r = await http("POST", "/worlds", owner, { name: "Paid No Price", isPaid: true });
    expect(r.status).toBe(400);
    const ok = await http("POST", "/worlds", owner, { name: "Secret Paid", isPaid: true, pricePaise: 4900, isPrivate: true });
    expect(ok.status).toBe(201);
    privPaid = ok.j.world.worldId;
    const open = await http("POST", "/worlds", owner, { name: "Open Seventy Two" });
    openId = open.j.world.worldId;
  });

  it("hides a private World's coin price and payment from strangers (WLD-B18)", async () => {
    expect((await http("GET", `/worlds/${privPaid}/coin-price`, stranger)).status).toBe(404);
    expect((await http("POST", `/worlds/${privPaid}/pay-with-coins`, stranger)).status).toBe(404);
    expect((await http("POST", "/skrimchat-world-members/request-join", asker, { worldId: privPaid })).status).toBe(202);
    const price = await http("GET", `/worlds/${privPaid}/coin-price`, asker);
    expect(price.status).toBe(200);
    expect(price.j.isPaid).toBe(true);
  });

  it("asking again while pending doesn't notify the owner twice; deny then 7-day wait (WLD-B20)", async () => {
    await wait();
    expect((await http("POST", "/skrimchat-world-members/request-join", asker, { worldId: privPaid })).status).toBe(202);
    await wait();
    const n = await pool.query(`SELECT 1 FROM notifications WHERE recipient_user_id = $1 AND type = 'world_join_request' AND actor_user_id = $2`, [owner, asker]);
    expect(n.rowCount).toBe(1);

    expect((await http("POST", `/skrimchat-world-members/${privPaid}/deny`, owner, { requesterId: asker })).status).toBe(200);
    // Already answered: neither a second deny nor an approve finds a pending request.
    expect((await http("POST", `/skrimchat-world-members/${privPaid}/deny`, owner, { requesterId: asker })).status).toBe(404);
    expect((await http("POST", `/skrimchat-world-members/${privPaid}/approve`, owner, { requesterId: asker })).status).toBe(404);

    const again = await http("POST", "/skrimchat-world-members/request-join", asker, { worldId: privPaid });
    expect(again.status).toBe(409);
    expect(again.j.code).toBe("JOIN_REQUEST_DECLINED");
    expect(typeof again.j.retryAfter).toBe("string");
  });

  it("keeps an event's exact start moment (WLD-B03)", async () => {
    const at = "2031-03-04T14:30:00.000Z";
    const p = await http("POST", `/worlds/${openId}/posts`, owner, { type: "event", eventTitle: "Talk", eventDate: "2031-03-04", eventTime: "20:00", eventStartsAt: "2031-03-04T20:00:00+05:30" });
    expect(p.status).toBe(201);
    const posts = (await http("GET", `/worlds/${openId}/posts`, owner)).j.posts;
    const ev = posts.find((x: any) => x.id === p.j.post.id);
    expect(new Date(ev.eventStartsAt).toISOString()).toBe(at);
  });

  it("voice room: mute/promote only people in the room, removed people stay out, names in the lookup (WLD-B33/B25)", async () => {
    expect((await http("POST", "/skrimchat-world-members/join", member, { worldId: openId })).status).toBeLessThan(300);
    const start = await http("POST", `/worlds/${openId}/voice-rooms`, owner, { roomFormat: "campfire", title: "Chat" });
    if (start.status === 503) { console.log("P72 VOICE SKIPPED"); return; } // voice rooms not set up in this environment
    expect(start.status).toBeLessThan(300);
    const sessionId = start.j.session.id;

    expect((await http("POST", `/voice-rooms/${sessionId}/participants/${stranger}/mute`, owner, { muted: true })).status).toBe(404);
    expect((await http("POST", `/voice-rooms/${sessionId}/participants/${stranger}/promote`, owner)).status).toBe(404);

    const active = await http("GET", `/worlds/${openId}/voice-rooms/active`, member);
    expect(active.status).toBe(200);
    expect(Array.isArray(active.j.participants)).toBe(true);
    expect(active.j.participantCount).toBe(active.j.participants.length);

    await markRemovedFromRoom(worldVoiceRoomId(openId), member);
    const back = await http("POST", `/voice-rooms/${sessionId}/join`, member);
    expect(back.status).toBe(403);
    expect(back.j.code).toBe("REMOVED_FROM_ROOM");
    await http("POST", `/voice-rooms/${sessionId}/end`, owner);
  });

  it("counts coin entries apart from rupee revenue (WLD-B40)", async () => {
    await pool.query(
      `INSERT INTO payment_orders (order_id, user_id, purchase_type, amount, currency, status, reference_id, verified_at)
       VALUES ($1, $2, 'world_subscription', 4900, 'INR', 'paid', $3, now()),
              ($4, $5, 'world_subscription', 4900, 'INR', 'paid', $3, now())`,
      [`order_p72_${stamp}`, member, privPaid, `coins_world_subscription_${privPaid}_${stranger}_${stamp}`, stranger],
    );
    const e = await http("GET", `/worlds/${privPaid}/earnings`, owner);
    expect(e.status).toBe(200);
    expect(e.j.earnings?.grossRevenuePaise ?? e.j.grossRevenuePaise).toBe(4900);
    expect(e.j.earnings?.coinEntries ?? e.j.coinEntries).toBe(1);
  });
});
