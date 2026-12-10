import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { Router, type Request, type Response } from "express";
import type { Pool, PoolClient } from "pg";
import {
  AuthResponseSchema,
  LoginRequestSchema,
  SignupRequestSchema,
} from "@virallens/shared";
import { AUTH_COOKIE_NAME, AUTH_TOKEN_TTL_SECONDS, createAuthToken, createAuthMiddleware } from "../middleware/auth.js";

const BCRYPT_ROUNDS = 12;

interface AuthRouteOptions {
  pool: Pool;
  jwtSecret: string;
  nodeEnv: string;
}

interface UserRow {
  user_id: string;
  email: string;
  created_at: Date;
  password_hash?: string;
}

function cookieOptions(nodeEnv: string) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: nodeEnv === "production",
    path: "/",
  };
}

function publicUser(user: UserRow) {
  return AuthResponseSchema.shape.user.parse({
    id: user.user_id,
    email: user.email,
    createdAt: user.created_at.toISOString(),
  });
}

function validationError(response: Response, issues: { path: PropertyKey[]; message: string }[]) {
  return response.status(400).json({
    error: "Invalid request.",
    issues: issues.map((issue) => ({
      path: issue.path.map(String),
      message: issue.message,
    })),
  });
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

async function createSession(
  client: Pool | PoolClient,
  userId: string,
  sessionId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO auth_sessions (user_id, session_id, expires_at)
     VALUES ($1, $2, now() + ($3 * interval '1 second'))`,
    [userId, sessionId, AUTH_TOKEN_TTL_SECONDS],
  );
}

function setSessionCookie(
  response: Response,
  userId: string,
  sessionId: string,
  options: AuthRouteOptions,
): void {
  const token = createAuthToken(userId, sessionId, options.jwtSecret);
  response.cookie(AUTH_COOKIE_NAME, token, {
    ...cookieOptions(options.nodeEnv),
    maxAge: AUTH_TOKEN_TTL_SECONDS * 1000,
  });
}

function sendPublicUser(response: Response, user: UserRow, status = 200) {
  return response.status(status).json({ user: publicUser(user) });
}

export function createAuthRouter(options: AuthRouteOptions): Router {
  const router = Router();
  const auth = createAuthMiddleware(options.pool, options.jwtSecret);

  router.post("/signup", async (request: Request, response: Response, next) => {
    const parsed = SignupRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return validationError(response, parsed.error.issues);
    }

    const email = parsed.data.email.toLowerCase();
    const passwordHash = await bcrypt.hash(parsed.data.password, BCRYPT_ROUNDS);
    const client = await options.pool.connect();
    let user: UserRow;
    const sessionId = randomUUID();

    try {
      await client.query("BEGIN");
      const inserted = await client.query<UserRow>(
        `INSERT INTO users (email, password_hash)
         VALUES ($1, $2)
         RETURNING user_id, email, created_at`,
        [email, passwordHash],
      );
      user = inserted.rows[0];
      await createSession(client, user.user_id, sessionId);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      if (isUniqueViolation(error)) {
        return response.status(409).json({ error: "An account with that email already exists." });
      }
      return next(error);
    } finally {
      client.release();
    }

    setSessionCookie(response, user.user_id, sessionId, options);
    return sendPublicUser(response, user, 201);
  });

  router.post("/login", async (request: Request, response: Response) => {
    const parsed = LoginRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return validationError(response, parsed.error.issues);
    }

    const result = await options.pool.query<UserRow>(
      `SELECT user_id, email, password_hash, created_at
       FROM users
       WHERE lower(email) = $1`,
      [parsed.data.email.toLowerCase()],
    );
    const user = result.rows[0];
    if (
      user === undefined ||
      user.password_hash === undefined ||
      !(await bcrypt.compare(parsed.data.password, user.password_hash))
    ) {
      return response.status(401).json({ error: "Email or password is incorrect." });
    }

    const sessionId = randomUUID();
    await createSession(options.pool, user.user_id, sessionId);
    setSessionCookie(response, user.user_id, sessionId, options);
    return sendPublicUser(response, user);
  });

  router.post("/logout", auth, async (request: Request, response: Response) => {
    const user = request.user;
    if (user === undefined) {
      return response.status(401).json({ error: "Authentication required." });
    }

    await options.pool.query(
      `UPDATE auth_sessions
       SET revoked_at = now()
       WHERE user_id = $1
         AND session_id = $2
         AND revoked_at IS NULL`,
      [user.id, user.sessionId],
    );
    response.clearCookie(AUTH_COOKIE_NAME, cookieOptions(options.nodeEnv));
    return response.status(204).end();
  });

  router.get("/me", auth, async (request: Request, response: Response) => {
    const userId = request.user?.id;
    if (userId === undefined) {
      return response.status(401).json({ error: "Authentication required." });
    }

    const result = await options.pool.query<UserRow>(
      `SELECT user_id, email, created_at
       FROM users
       WHERE user_id = $1`,
      [userId],
    );
    const user = result.rows[0];
    if (user === undefined) {
      response.clearCookie(AUTH_COOKIE_NAME, cookieOptions(options.nodeEnv));
      return response.status(401).json({ error: "Authentication required." });
    }
    return sendPublicUser(response, user);
  });

  return router;
}
