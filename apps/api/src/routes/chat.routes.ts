import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { ChatRequestSchema } from "@virallens/shared";
import { createAuthMiddleware } from "../middleware/auth.js";
import type { ChatService } from "../services/chat.js";

interface ChatRouterOptions {
  pool: Pool;
  jwtSecret: string;
  chatService: ChatService;
}

function validationError(
  response: Response,
  issues: { path: PropertyKey[]; message: string }[],
) {
  return response.status(400).json({
    error: "Invalid request.",
    issues: issues.map((issue) => ({
      path: issue.path.map(String),
      message: issue.message,
    })),
  });
}

export function createChatRouter(options: ChatRouterOptions): Router {
  const router = Router();
  const authenticate = createAuthMiddleware(options.pool, options.jwtSecret);

  router.post("/", authenticate, async (request: Request, response: Response) => {
    const userId = request.user?.id;
    if (userId === undefined) {
      return response.status(401).json({ error: "Authentication required." });
    }

    const parsedRequest = ChatRequestSchema.safeParse(request.body);
    if (!parsedRequest.success) {
      return validationError(response, parsedRequest.error.issues);
    }

    const result = await options.chatService.ask(userId, parsedRequest.data);
    return response.status(200).json(result);
  });

  router.get("/sessions", authenticate, async (request: Request, response: Response) => {
    const userId = request.user?.id;
    if (userId === undefined) {
      return response.status(401).json({ error: "Authentication required." });
    }
    return response.status(200).json(await options.chatService.listSessions(userId));
  });

  router.get(
    "/sessions/:id",
    authenticate,
    async (request: Request, response: Response) => {
      const userId = request.user?.id;
      if (userId === undefined) {
        return response.status(401).json({ error: "Authentication required." });
      }
      const sessionId = z.string().uuid().safeParse(request.params.id);
      if (!sessionId.success) {
        return response.status(400).json({ error: "Invalid chat session ID." });
      }
      const result = await options.chatService.getSession(userId, sessionId.data);
      return response.status(200).json(result);
    },
  );

  return router;
}
