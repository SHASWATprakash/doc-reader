import "dotenv/config";
import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { createPool, initializeDatabase } from "./db/client.js";
import { DocumentIngestionService } from "./services/documentIngestion.js";
import { OpenAiEmbeddingClient } from "./services/embeddings.js";
import { LocalFileStore } from "./services/localFileStore.js";

const pool = createPool(env.DATABASE_URL);
const documentService = new DocumentIngestionService(
  pool,
  new LocalFileStore(env.UPLOAD_DIR),
  new OpenAiEmbeddingClient(env.OPENAI_API_KEY, env.EMBEDDING_MODEL),
);
const app = createApp({
  pool,
  jwtSecret: env.JWT_SECRET,
  webOrigin: env.WEB_ORIGIN,
  nodeEnv: env.NODE_ENV,
  documentService,
});

async function start(): Promise<void> {
  await initializeDatabase(pool);
  app.listen(env.API_PORT, "0.0.0.0", () => {
    console.log(`ViralLens API listening on port ${env.API_PORT}`);
  });
}

start().catch(async (error: unknown) => {
  console.error("API startup failed", {
    errorName: error instanceof Error ? error.name : "UnknownError",
  });
  await pool.end();
  process.exitCode = 1;
});
