import cookieParser from "cookie-parser";
import cors from "cors";
import express, {
  type ErrorRequestHandler,
  type Express,
} from "express";
import helmet from "helmet";
import multer from "multer";
import type { Pool } from "pg";
import { HttpError } from "./errors.js";
import type { DocumentIngestionService } from "./services/documentIngestion.js";
import type { ChatService } from "./services/chat.js";
import { createAuthRouter } from "./routes/auth.routes.js";
import { createDocumentsRouter } from "./routes/docs.routes.js";
import { createChatRouter } from "./routes/chat.routes.js";

export interface AppOptions {
  pool: Pool;
  jwtSecret: string;
  webOrigin: string;
  nodeEnv: string;
  documentService?: DocumentIngestionService;
  chatService?: ChatService;
}

export function createApp(options: AppOptions): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(
    cors({
      origin: options.webOrigin,
      credentials: true,
      methods: ["GET", "POST", "DELETE", "OPTIONS"],
    }),
  );
  app.use(express.json({ limit: "32kb" }));
  app.use(cookieParser());

  app.get("/health", async (_request, response) => {
    try {
      await options.pool.query("SELECT 1");
      return response.status(200).json({ status: "ok" });
    } catch (error) {
      console.error("Database health check failed", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      return response.status(503).json({ status: "unavailable" });
    }
  });

  app.use(
    "/auth",
    createAuthRouter({
      pool: options.pool,
      jwtSecret: options.jwtSecret,
      nodeEnv: options.nodeEnv,
    }),
  );
  if (options.documentService !== undefined) {
    app.use(
      "/documents",
      createDocumentsRouter({
        pool: options.pool,
        jwtSecret: options.jwtSecret,
        documentService: options.documentService,
      }),
    );
  }
  if (options.chatService !== undefined) {
    app.use(
      "/chat",
      createChatRouter({
        pool: options.pool,
        jwtSecret: options.jwtSecret,
        chatService: options.chatService,
      }),
    );
  }

  const errorHandler: ErrorRequestHandler = (error, _request, response, next) => {
    if (response.headersSent) {
      next(error);
      return;
    }
    if (error instanceof HttpError) {
      response.status(error.statusCode).json({ error: error.publicMessage });
      return;
    }
    if (error instanceof multer.MulterError) {
      const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
      response.status(status).json({
        error:
          error.code === "LIMIT_FILE_SIZE"
            ? "The uploaded file exceeds the 25 MiB limit."
            : "The multipart upload is invalid.",
      });
      return;
    }
    console.error("Unhandled API error", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    response.status(500).json({ error: "Internal server error." });
  };
  app.use(errorHandler);

  return app;
}
