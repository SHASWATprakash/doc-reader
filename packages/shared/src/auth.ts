import { z } from "zod";

const emailSchema = z.string().trim().email().max(320);
const passwordWithinBcryptLimit = (password: string) =>
  new TextEncoder().encode(password).byteLength <= 72;

export const SignupRequestSchema = z
  .object({
    email: emailSchema,
    password: z
      .string()
      .min(12)
      .max(128)
      .refine(passwordWithinBcryptLimit, "Password must be at most 72 UTF-8 bytes."),
  })
  .strict();

export const LoginRequestSchema = z
  .object({
    email: emailSchema,
    password: z
      .string()
      .min(1)
      .max(128)
      .refine(passwordWithinBcryptLimit, "Password must be at most 72 UTF-8 bytes."),
  })
  .strict();

export const AuthUserSchema = z
  .object({
    id: z.string().uuid(),
    email: emailSchema,
    createdAt: z.string().datetime(),
  })
  .strict();

export const AuthResponseSchema = z
  .object({
    user: AuthUserSchema,
  })
  .strict();

export type AuthUser = z.infer<typeof AuthUserSchema>;
export type LoginRequest = z.infer<typeof LoginRequestSchema>;
export type SignupRequest = z.infer<typeof SignupRequestSchema>;
