import { cookies } from "next/headers";
import { AuthResponseSchema, type AuthUser } from "@virallens/shared";

export async function getServerUser(): Promise<AuthUser | null> {
  const cookieHeader = (await cookies())
    .getAll()
    .map(({ name, value }) => `${name}=${value}`)
    .join("; ");
  if (cookieHeader.length === 0) return null;

  const apiUrl =
    process.env.API_INTERNAL_URL ??
    process.env.NEXT_PUBLIC_API_URL ??
    "http://localhost:3002";
  const response = await fetch(`${apiUrl.replace(/\/+$/, "")}/auth/me`, {
    headers: { cookie: cookieHeader },
    cache: "no-store",
  });
  if (response.status === 401) return null;
  if (!response.ok) {
    throw new Error("Unable to validate the current ViralLens session.");
  }
  return AuthResponseSchema.parse(await response.json()).user;
}
