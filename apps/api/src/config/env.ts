import { z } from "zod";
import { AI_GATEWAY_DEFAULT_BASE_URL } from "./aiProvider.js";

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
  AI_GATEWAY_API_KEY: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  AI_GATEWAY_BASE_URL: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().url().default(AI_GATEWAY_DEFAULT_BASE_URL),
  ),
  EMBEDDING_MODEL: z.string().min(1).default("text-embedding-3-small"),
  CHAT_MODEL: z.string().min(1).default("gpt-4o-mini"),
  RAG_SIMILARITY_THRESHOLD: z.coerce.number().gt(0).lt(1).default(0.72),
  UPLOAD_DIR: z.string().min(1).default("./uploads"),
});

export const env = EnvironmentSchema.parse(process.env);
export type Environment = z.infer<typeof EnvironmentSchema>;
