import { z } from "zod";

const EnvironmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().min(1).max(65_535).default(3001),
  DATABASE_URL: z.string().url(),
  JWT_SECRET: z.string().min(32),
  WEB_ORIGIN: z.string().url().default("http://localhost:3000"),
  OPENAI_API_KEY: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  EMBEDDING_MODEL: z.string().min(1).default("text-embedding-3-small"),
  UPLOAD_DIR: z.string().min(1).default("./uploads"),
});

export const env = EnvironmentSchema.parse(process.env);
export type Environment = z.infer<typeof EnvironmentSchema>;
