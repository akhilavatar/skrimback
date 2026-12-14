// -----------------------------------------------------------------------------
// Local test login routes — ONLY mounted when LOCAL_TEST_LOGIN=true (running
// on your own computer with Docker, no AWS). See src/auth/localTestLogin.ts.
//
//   POST /dev-auth/login {username, displayName?}  → Cognito-shaped tokens
//        (no password: anyone who can reach this server can log in as any
//        username — that's the point of a test login, and why it never runs
//        with a real user pool). New usernames get an account (users row,
//        id "local-<username>"); existing ones log back in to the same account.
//   GET  /dev-auth/users                            → the local accounts so far
//        (for the quick-pick buttons on the login screen).
// -----------------------------------------------------------------------------
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { pool } from "./db/pool.js";
import { signLocalTokens } from "./auth/localTestLogin.js";
import { TokenBucketRateLimiter } from "./ratelimit/tokenBucket.js";
import { logInfo } from "./logger.js";

const loginSchema = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9_.]{3,30}$/, "Username: 3–30 letters, numbers, _ or ."),
  displayName: z.string().trim().max(40).optional(),
});
const limiter = new TokenBucketRateLimiter("http-local-test-login");
const RULE = { max: 60, windowMs: 60_000 };

export const localTestLoginRouter = Router();

localTestLoginRouter.post("/dev-auth/login", (req: Request, res: Response, next: NextFunction) => {
  const parsed = loginSchema.safeParse(req.body ?? {});
  if (!parsed.success) { res.status(400).json({ success: false, error: parsed.error.issues[0]?.message ?? "Invalid request." }); return; }
  (async () => {
    if (!(await limiter.consume(req.socket.remoteAddress || "local", RULE))) { res.status(429).json({ success: false, error: "Too many logins. Wait a minute." }); return; }
    const { username } = parsed.data;
    const existing = await pool.query<{ user_id: string; display_name: string | null }>(`SELECT user_id, display_name FROM users WHERE lower(username) = $1 LIMIT 1`, [username]);
    let sub = existing.rows[0]?.user_id;
    let displayName = existing.rows[0]?.display_name || parsed.data.displayName || username;
    if (!sub) {
      sub = `local-${username.replace(/\./g, "_")}`;
      displayName = parsed.data.displayName || username;
      await pool.query(`INSERT INTO users (user_id, username, display_name) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO NOTHING`, [sub, username, displayName]);
      logInfo("Local test login: new account", { sub, username });
    }
    res.json({ success: true, user: { sub, username, displayName }, ...signLocalTokens({ sub, username, displayName }) });
  })().catch(next);
});

localTestLoginRouter.get("/dev-auth/users", (_req: Request, res: Response, next: NextFunction) => {
  pool.query<{ username: string; display_name: string | null }>(`SELECT username, display_name FROM users WHERE user_id LIKE 'local-%' AND username IS NOT NULL ORDER BY created_at LIMIT 50`)
    .then((r) => res.json({ success: true, users: r.rows.map((u) => ({ username: u.username, displayName: u.display_name || u.username })) }))
    .catch(next);
});
