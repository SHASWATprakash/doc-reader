import "dotenv/config";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthResponseSchema } from "@virallens/shared";
import { createApp } from "../app.js";
import { createPool, initializeDatabase } from "../db/client.js";

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  "postgresql://virallens:virallens_local_only@localhost:5432/virallens";
const TEST_JWT_SECRET = "test-only-jwt-secret-that-is-long-enough";
const pool = createPool(TEST_DATABASE_URL);
const app = createApp({
  pool,
  jwtSecret: TEST_JWT_SECRET,
  webOrigin: "http://localhost:3000",
  nodeEnv: "test",
});
const createdUserIds: string[] = [];

let server: Server;
let origin: string;

beforeAll(async () => {
  await initializeDatabase(pool);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Test server did not bind to a TCP port.");
  }
  origin = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  if (createdUserIds.length > 0) {
    await pool.query("DELETE FROM users WHERE user_id = ANY($1::uuid[])", [
      createdUserIds,
    ]);
  }
  if (server !== undefined) {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error === undefined) {
          resolve();
        } else {
          reject(error);
        }
      });
    });
  }
  await pool.end();
});

describe("authentication routes", () => {
  it("signs up, creates an authenticated session, and revokes it on logout", async () => {
    const email = `test-${randomUUID()}@example.test`;
    const password = "correct-horse-battery-staple";
    const signup = await fetch(`${origin}/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });

    expect(signup.status).toBe(201);
    expect(signup.headers.get("set-cookie")).toContain("HttpOnly");
    const created = AuthResponseSchema.parse(await signup.json());
    createdUserIds.push(created.user.id);

    const cookie = signup.headers.get("set-cookie")?.split(";")[0];
    expect(cookie).toBeDefined();
    const me = await fetch(`${origin}/auth/me`, {
      headers: { cookie: cookie ?? "" },
    });
    expect(me.status).toBe(200);
    expect(AuthResponseSchema.parse(await me.json()).user.id).toBe(created.user.id);

    const logout = await fetch(`${origin}/auth/logout`, {
      method: "POST",
      headers: { cookie: cookie ?? "" },
    });
    expect(logout.status).toBe(204);

    const revokedSession = await fetch(`${origin}/auth/me`, {
      headers: { cookie: cookie ?? "" },
    });
    expect(revokedSession.status).toBe(401);

    const login = await fetch(`${origin}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    expect(login.status).toBe(200);
    const loginCookie = login.headers.get("set-cookie")?.split(";")[0];
    expect(loginCookie).toBeDefined();
    const loggedInMe = await fetch(`${origin}/auth/me`, {
      headers: { cookie: loginCookie ?? "" },
    });
    expect(loggedInMe.status).toBe(200);

    const loginLogout = await fetch(`${origin}/auth/logout`, {
      method: "POST",
      headers: { cookie: loginCookie ?? "" },
    });
    expect(loginLogout.status).toBe(204);
  });

  it("rejects duplicate signups and invalid credentials without disclosing account state", async () => {
    const email = `duplicate-${randomUUID()}@example.test`;
    const payload = JSON.stringify({
      email,
      password: "correct-horse-battery-staple",
    });
    const first = await fetch(`${origin}/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload,
    });
    expect(first.status).toBe(201);
    createdUserIds.push(AuthResponseSchema.parse(await first.json()).user.id);

    const duplicate = await fetch(`${origin}/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload,
    });
    expect(duplicate.status).toBe(409);

    const badLogin = await fetch(`${origin}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: "wrong-password" }),
    });
    expect(badLogin.status).toBe(401);
    expect(await badLogin.json()).toEqual({
      error: "Email or password is incorrect.",
    });
  });

  it("validates request bodies before database writes", async () => {
    const invalid = await fetch(`${origin}/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "not-an-email", password: "short" }),
    });

    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: "Invalid request." });

    const oversizedUtf8Password = await fetch(`${origin}/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: `long-${randomUUID()}@example.test`,
        password: "é".repeat(37),
      }),
    });
    expect(oversizedUtf8Password.status).toBe(400);
  });
});
