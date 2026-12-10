import type { NextFunction, Request, Response } from "express";
import type { Pool } from "pg";
import jwt from "jsonwebtoken";
import { z } from "zod";

export const AUTH_COOKIE_NAME = "virallens_token";
export const AUTH_TOKEN_TTL_SECONDS = 12 * 60 * 60;
const TOKEN_ISSUER = "virallens-api";
const TOKEN_AUDIENCE = "virallens-web";

export interface AuthenticatedUser {
  id: string;
  sessionId: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export function createAuthToken(
  userId: string,
  sessionId: string,
  secret: string,
): string {
  return jwt.sign({ sub: userId, jti: sessionId }, secret, {
    algorithm: "HS256",
    audience: TOKEN_AUDIENCE,
    expiresIn: AUTH_TOKEN_TTL_SECONDS,
    issuer: TOKEN_ISSUER,
  });
}

export function createAuthMiddleware(pool: Pool, secret: string) {
  return async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    const token: unknown = request.cookies?.[AUTH_COOKIE_NAME];
    if (typeof token !== "string") {
      response.status(401).json({ error: "Authentication required." });
      return;
    }

    let claims: jwt.JwtPayload;
    try {
      const verified = jwt.verify(token, secret, {
        algorithms: ["HS256"],
        audience: TOKEN_AUDIENCE,
        issuer: TOKEN_ISSUER,
      });
      if (typeof verified === "string") {
        response.status(401).json({ error: "Authentication required." });
        return;
      }
      claims = verified;
    } catch (error) {
      if (
        error instanceof jwt.JsonWebTokenError ||
        error instanceof jwt.NotBeforeError
      ) {
        response.status(401).json({ error: "Authentication required." });
        return;
      }
      next(error);
      return;
    }

    const identity = z
      .object({
        sub: z.string().uuid(),
        jti: z.string().uuid(),
      })
      .safeParse(claims);
    if (!identity.success) {
      response.status(401).json({ error: "Authentication required." });
      return;
    }

    const session = await pool.query(
      `SELECT 1
       FROM auth_sessions
       WHERE user_id = $1
         AND session_id = $2
         AND revoked_at IS NULL
         AND expires_at > now()`,
      [identity.data.sub, identity.data.jti],
    );
    if (session.rowCount !== 1) {
      response.status(401).json({ error: "Authentication required." });
      return;
    }

    request.user = {
      id: identity.data.sub,
      sessionId: identity.data.jti,
    };
    next();
  };
}

export const authTokenClaims = {
  audience: TOKEN_AUDIENCE,
  issuer: TOKEN_ISSUER,
};
