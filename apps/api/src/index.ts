import "dotenv/config";
import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { resolveAiProviderConfig } from "./config/aiProvider.js";
import { createPool, initializeDatabase } from "./db/client.js";
import { ChatService } from "./services/chat.js";
import { DocumentIngestionService } from "./services/documentIngestion.js";
import { OpenAiEmbeddingClient } from "./services/embeddings.js";
import { GroundedLlm } from "./services/llm.js";
import { LocalFileStore } from "./services/localFileStore.js";
import { HybridRagService } from "./services/rag.js";

const pool = createPool(env.DATABASE_URL);
const aiProvider = resolveAiProviderConfig(env);
const embedder = new OpenAiEmbeddingClient({
  ...aiProvider,
  model: env.EMBEDDING_MODEL,
});
const rag = new HybridRagService(pool, embedder, {
  similarityThreshold: env.RAG_SIMILARITY_THRESHOLD,
});
const documentService = new DocumentIngestionService(
  pool,
  new LocalFileStore(env.UPLOAD_DIR),
  embedder,
);
const chatService = new ChatService(
  pool,
  rag,
  new GroundedLlm({
    ...aiProvider,
    model: env.CHAT_MODEL,
  }),
);
const app = createApp({
  pool,
  jwtSecret: env.JWT_SECRET,
  webOrigin: env.WEB_ORIGIN,
  nodeEnv: env.NODE_ENV,
  documentService,
  chatService,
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
