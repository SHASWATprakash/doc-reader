import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
import {
  ChatMessageSchema,
  ChatSessionDetailSchema,
  ChatSessionListSchema,
  ChatSessionSummarySchema,
  ChatTurnResponseSchema,
  CitationSchema,
  type ChatRequest,
  type ChatSessionDetail,
  type ChatSessionSummary,
  type ChatTurnResponse,
} from "@virallens/shared";
import { HttpError } from "../errors.js";
import type { ChunkRetriever } from "./rag.js";
import type { GroundedAnswerGenerator } from "./llm.js";

interface SessionRow {
  session_id: string;
  title: string;
  created_at: Date;
  updated_at: Date;
  message_count?: number | string;
}

interface MessageRow {
  message_id: string;
  role: "user" | "assistant";
  content: string;
  grounded: boolean | null;
  citations: unknown;
  created_at: Date;
}

const MAX_CACHED_ANSWERS = 128;

function answerCacheKey(
  userId: string,
  question: string,
  context: Awaited<ReturnType<ChunkRetriever["retrieve"]>>,
): string {
  const source = JSON.stringify([
    userId,
    question,
    context.map((chunk) => [
      chunk.chunkId,
      chunk.documentId,
      chunk.versionId,
      chunk.documentTitle,
      chunk.version,
      chunk.pageNumber,
      chunk.content,
    ]),
  ]);
  return createHash("sha256").update(source).digest("hex");
}

function diagnosticLog(event: string, details: Record<string, unknown>): void {
  console.info(
    `[virallens-diagnostic] ${JSON.stringify({ service: "chat", event, ...details })}`,
  );
}

function messageFromRow(row: MessageRow) {
  const parsedCitations = z.array(CitationSchema).safeParse(row.citations);
  if (!parsedCitations.success) {
    throw new Error("Stored chat citations failed schema validation.");
  }
  return ChatMessageSchema.parse({
    id: row.message_id,
    role: row.role,
    content: row.content,
    grounded: row.grounded,
    citations: parsedCitations.data,
    createdAt: row.created_at.toISOString(),
  });
}

export class ChatService {
  private readonly answerCache = new Map<
    string,
    ReturnType<GroundedAnswerGenerator["answer"]>
  >();

  constructor(
    private readonly pool: Pool,
    private readonly retriever: ChunkRetriever,
    private readonly answerGenerator: GroundedAnswerGenerator,
  ) {}

  async ask(userId: string, request: ChatRequest): Promise<ChatTurnResponse> {
    if (request.sessionId !== undefined) {
      const session = await this.pool.query(
        `SELECT 1
         FROM chat_sessions
         WHERE user_id = $1 AND session_id = $2`,
        [userId, request.sessionId],
      );
      if (session.rowCount !== 1) {
        throw new HttpError(404, "Chat session not found.");
      }
    }

    const diagnosticId = randomUUID();
    const questionHash = createHash("sha256")
      .update(request.question)
      .digest("hex")
      .slice(0, 16);
    const context = await this.retriever.retrieve(
      userId,
      request.question,
      diagnosticId,
    );
    const key = answerCacheKey(userId, request.question, context);
    let pendingAnswer = this.answerCache.get(key);
    const cacheHit = pendingAnswer !== undefined;
    const sourceVersions = [
      ...new Map(
        context.map((chunk) => [
          `${chunk.documentId}:${chunk.versionId}`,
          {
            documentId: chunk.documentId,
            versionId: chunk.versionId,
            version: chunk.version,
          },
        ]),
      ).values(),
    ];
    diagnosticLog("answer_cache", {
      diagnosticId,
      tenantId: userId,
      questionLength: request.question.length,
      questionHash,
      cacheKeyHash: key.slice(0, 16),
      cache: cacheHit ? "hit" : "miss",
      contextChunkCount: context.length,
      sourceVersions,
    });
    if (pendingAnswer === undefined) {
      pendingAnswer = this.answerGenerator.answer(
        request.question,
        context,
        diagnosticId,
      );
      this.answerCache.set(key, pendingAnswer);
      try {
        const generatedAnswer = await pendingAnswer;
        if (!generatedAnswer.grounded) {
          this.answerCache.delete(key);
        }
      } catch (error) {
        this.answerCache.delete(key);
        diagnosticLog("answer_generation_failed", {
          diagnosticId,
          tenantId: userId,
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        throw error;
      }
      while (this.answerCache.size > MAX_CACHED_ANSWERS) {
        const oldestKey = this.answerCache.keys().next().value;
        if (oldestKey === undefined) break;
        this.answerCache.delete(oldestKey);
      }
    } else {
      this.answerCache.delete(key);
      this.answerCache.set(key, pendingAnswer);
    }
    const answer = await pendingAnswer;
    diagnosticLog("answer_decision", {
      diagnosticId,
      tenantId: userId,
      grounded: answer.grounded,
      abstained: !answer.grounded,
      citationCount: answer.citations.length,
      reason:
        answer.grounded
          ? null
          : context.length === 0
            ? "no_qualifying_chunks"
            : "answer_generator_abstained_or_rejected_citations",
    });
    const sessionId = request.sessionId ?? randomUUID();
    await this.persistTurn(userId, sessionId, request.question, answer);

    return ChatTurnResponseSchema.parse({
      sessionId,
      ...answer,
    });
  }

  async listSessions(userId: string): Promise<ChatSessionSummary[]> {
    const result = await this.pool.query<SessionRow>(
      `SELECT s.session_id, s.title, s.created_at, s.updated_at,
              count(m.message_id)::integer AS message_count
       FROM chat_sessions s
       LEFT JOIN messages m
         ON m.user_id = s.user_id
        AND m.session_id = s.session_id
        AND m.user_id = $1
       WHERE s.user_id = $1
       GROUP BY s.user_id, s.session_id, s.title, s.created_at, s.updated_at
       ORDER BY s.updated_at DESC, s.session_id`,
      [userId],
    );
    return ChatSessionListSchema.parse(
      result.rows.map((row) =>
        ChatSessionSummarySchema.parse({
          id: row.session_id,
          title: row.title,
          createdAt: row.created_at.toISOString(),
          updatedAt: row.updated_at.toISOString(),
          messageCount: Number(row.message_count ?? 0),
        }),
      ),
    );
  }

  async getSession(userId: string, sessionId: string): Promise<ChatSessionDetail> {
    const sessionResult = await this.pool.query<SessionRow>(
      `SELECT session_id, title, created_at, updated_at
       FROM chat_sessions
       WHERE user_id = $1 AND session_id = $2`,
      [userId, sessionId],
    );
    const session = sessionResult.rows[0];
    if (session === undefined) {
      throw new HttpError(404, "Chat session not found.");
    }

    const messagesResult = await this.pool.query<MessageRow>(
      `SELECT message_id, role, content, grounded, citations, created_at
       FROM messages
       WHERE user_id = $1 AND session_id = $2
       ORDER BY message_index`,
      [userId, sessionId],
    );
    return ChatSessionDetailSchema.parse({
      id: session.session_id,
      title: session.title,
      createdAt: session.created_at.toISOString(),
      updatedAt: session.updated_at.toISOString(),
      messages: messagesResult.rows.map(messageFromRow),
    });
  }

  private async persistTurn(
    userId: string,
    sessionId: string,
    question: string,
    answer: Awaited<ReturnType<GroundedAnswerGenerator["answer"]>>,
  ): Promise<void> {
    const client = await this.pool.connect();
    const title = question.trim().slice(0, 120) || "New chat";
    try {
      await client.query("BEGIN");
      const existing = await client.query(
        `SELECT 1
         FROM chat_sessions
         WHERE user_id = $1 AND session_id = $2
         FOR UPDATE`,
        [userId, sessionId],
      );
      if (existing.rows.length === 0) {
        await client.query(
          `INSERT INTO chat_sessions (user_id, session_id, title)
           VALUES ($1, $2, $3)`,
          [userId, sessionId, title],
        );
      }

      const nextMessageIndex = await client.query<{ next_index: number }>(
        `SELECT COALESCE(max(message_index) + 1, 0)::integer AS next_index
         FROM messages
         WHERE user_id = $1 AND session_id = $2`,
        [userId, sessionId],
      );
      const messageIndex = nextMessageIndex.rows[0]?.next_index;
      if (messageIndex === undefined) {
        throw new Error("Could not allocate chat message order.");
      }

      await client.query(
        `INSERT INTO messages (
           user_id, session_id, message_index, role, content, grounded, citations
         )
         VALUES
           ($1, $2, $3, 'user', $4, NULL, '[]'::jsonb),
           ($1, $2, $3 + 1, 'assistant', $5, $6, $7::jsonb)`,
        [
          userId,
          sessionId,
          messageIndex,
          question,
          answer.answer,
          answer.grounded,
          JSON.stringify(answer.citations),
        ],
      );
      await client.query(
        `UPDATE chat_sessions
         SET updated_at = now()
         WHERE user_id = $1 AND session_id = $2`,
        [userId, sessionId],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
