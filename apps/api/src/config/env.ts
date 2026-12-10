import { z } from "zod";
import {
  AI_GATEWAY_DEFAULT_BASE_URL,
  DEFAULT_CHAT_MODEL,
  DEFAULT_EMBEDDING_MODEL,
  OLLAMA_DEFAULT_BASE_URL,
} from "./aiProvider.js";

const EnvironmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().min(1).max(65_535).default(3001),
  DATABASE_URL: z.string().url(),
  JWT_SECRET: z.string().min(32),
  WEB_ORIGIN: z.string().url().default("http://localhost:3000"),
  AI_PROVIDER: z.enum(["ollama", "openai-compatible"]).default("ollama"),
  OLLAMA_BASE_URL: z.string().url().default(OLLAMA_DEFAULT_BASE_URL),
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
  EMBEDDING_MODEL: z.string().min(1).default(DEFAULT_EMBEDDING_MODEL),
  CHAT_MODEL: z.string().min(1).default(DEFAULT_CHAT_MODEL),
  RAG_SIMILARITY_THRESHOLD: z.coerce.number().gt(0).lt(1).default(0.72),
  UPLOAD_DIR: z.string().min(1).default("./uploads"),
});

export const env = EnvironmentSchema.parse(process.env);
export type Environment = z.infer<typeof EnvironmentSchema>;
