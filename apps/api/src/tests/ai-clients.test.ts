import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  AI_GATEWAY_DEFAULT_BASE_URL,
  OLLAMA_DEFAULT_BASE_URL,
  OPENAI_COMPATIBLE_BASE_URL,
  resolveAiProviderConfig,
} from "../config/aiProvider.js";
import { OpenAiEmbeddingClient } from "../services/embeddings.js";
import { GroundedLlm } from "../services/llm.js";
import type { RetrievedChunk } from "../services/rag.js";

describe("OpenAI-compatible provider configuration", () => {
  it("selects keyless Ollama independently of external provider credentials", () => {
    expect(
      resolveAiProviderConfig({
        AI_PROVIDER: "ollama",
        OLLAMA_BASE_URL: OLLAMA_DEFAULT_BASE_URL,
        AI_GATEWAY_API_KEY: "test-placeholder-gateway-credential",
        AI_GATEWAY_BASE_URL: AI_GATEWAY_DEFAULT_BASE_URL,
        OPENAI_API_KEY: "test-placeholder-openai-credential",
      }),
    ).toEqual({
      apiKey: undefined,
      baseURL: OLLAMA_DEFAULT_BASE_URL,
      authentication: "none",
    });
  });

  it("uses the gateway credential and base URL when configured", () => {
    expect(
      resolveAiProviderConfig({
        AI_PROVIDER: "openai-compatible",
        OLLAMA_BASE_URL: OLLAMA_DEFAULT_BASE_URL,
        AI_GATEWAY_API_KEY: "test-placeholder-gateway-credential",
        AI_GATEWAY_BASE_URL: AI_GATEWAY_DEFAULT_BASE_URL,
        OPENAI_API_KEY: "test-placeholder-openai-credential",
      }),
    ).toEqual({
      apiKey: "test-placeholder-gateway-credential",
      baseURL: AI_GATEWAY_DEFAULT_BASE_URL,
      authentication: "bearer",
    });
  });

  it("falls back to direct OpenAI when no gateway credential is configured", () => {
    expect(
      resolveAiProviderConfig({
        AI_PROVIDER: "openai-compatible",
        OLLAMA_BASE_URL: OLLAMA_DEFAULT_BASE_URL,
        AI_GATEWAY_API_KEY: undefined,
        AI_GATEWAY_BASE_URL: AI_GATEWAY_DEFAULT_BASE_URL,
        OPENAI_API_KEY: "test-placeholder-openai-credential",
      }),
    ).toEqual({
      apiKey: "test-placeholder-openai-credential",
      baseURL: OPENAI_COMPATIBLE_BASE_URL,
      authentication: "bearer",
    });
  });

  it("sends embedding requests to the configured compatible endpoint and model", async () => {
    let requestUrl = "";
    let requestBody: { model?: string } | undefined;
    const client = new OpenAiEmbeddingClient({
      apiKey: "test-placeholder-credential",
      baseURL: "https://gateway.test/v1/",
      authentication: "bearer",
      model: "provider/embedding-model",
      fetcher: async (input, init) => {
        requestUrl = String(input);
        requestBody = JSON.parse(String(init?.body)) as { model?: string };
        return new Response(
          JSON.stringify({
            data: [{ index: 0, embedding: Array<number>(768).fill(0.25) }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });

    const result = await client.generate(["safe test input"]);

    expect(requestUrl).toBe("https://gateway.test/v1/embeddings");
    expect(requestBody?.model).toBe("provider/embedding-model");
    expect(result[0]).toHaveLength(768);
  });

  it("sends chat requests to the configured compatible endpoint and model", async () => {
    const documentId = randomUUID();
    const chunk: RetrievedChunk = {
      chunkId: randomUUID(),
      documentId,
      documentTitle: "Test document",
      version: 1,
      pageNumber: 1,
      sectionTitle: null,
      content: "The service starts at 9 AM.",
      similarity: 0.9,
      rrfScore: 0.03,
    };
    let requestUrl = "";
    let requestBody:
      | {
          model?: string;
          seed?: number;
          response_format?: {
            type: string;
            json_schema?: {
              name: string;
              strict: boolean;
              schema: Record<string, unknown>;
            };
          };
          messages?: { role: string; content: string }[];
        }
      | undefined;
    const client = new GroundedLlm({
      apiKey: "test-placeholder-credential",
      baseURL: "https://gateway.test/v1/",
      authentication: "bearer",
      model: "provider/chat-model",
      fetcher: async (input, init) => {
        requestUrl = String(input);
        requestBody = JSON.parse(String(init?.body)) as { model?: string };
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    answer: "The service starts at 9 AM.",
                    grounded: true,
                    citations: [
                      {
                        documentId,
                        documentTitle: "Test document",
                        version: 1,
                        pageNumber: 1,
                        quote: "The service starts at 9 AM.",
                      },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });

    await client.answer("When does the service start?", [chunk]);

    expect(requestUrl).toBe("https://gateway.test/v1/chat/completions");
    expect(requestBody?.model).toBe("provider/chat-model");
    expect(requestBody?.messages?.[0]?.content).toContain("documentId");
    expect(requestBody?.messages?.[0]?.content).toContain("pageNumber");
    expect(requestBody?.messages?.[0]?.content).toContain("actual ID, title, version");
    expect(requestBody?.messages?.[0]?.content).toContain(
      "continuous, exact substring character-for-character",
    );
    expect(requestBody?.seed).toBe(0);
    expect(requestBody?.response_format?.type).toBe("json_schema");
    expect(requestBody?.response_format?.json_schema?.strict).toBe(true);
  });

  it("sends Ollama embedding requests without an Authorization header or API key", async () => {
    let embeddingHeaders: Headers | undefined;
    const client = new OpenAiEmbeddingClient({
      apiKey: undefined,
      baseURL: "http://ollama.test:11434/v1",
      authentication: "none",
      model: "nomic-embed-text",
      fetcher: async (_input, init) => {
        embeddingHeaders = new Headers(init?.headers);
        return new Response(
          JSON.stringify({
            data: [
              {
                object: "embedding",
                index: 0,
                embedding: Array<number>(768).fill(0.125),
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });

    const result = await client.generate(["local provider test"]);

    expect(result[0]).toHaveLength(768);
    expect(embeddingHeaders?.has("authorization")).toBe(false);
  });

  it("sends Ollama chat requests without an Authorization header or API key", async () => {
    const documentId = randomUUID();
    const chunk: RetrievedChunk = {
      chunkId: randomUUID(),
      documentId,
      documentTitle: "Local test document",
      version: 1,
      pageNumber: null,
      sectionTitle: null,
      content: "The retention period is 90 days.",
      similarity: 0.9,
      rrfScore: 0.03,
    };
    let requestUrl = "";
    let requestHeaders: Headers | undefined;
    const client = new GroundedLlm({
      apiKey: undefined,
      baseURL: OLLAMA_DEFAULT_BASE_URL,
      authentication: "none",
      model: "qwen3:1.7b",
      fetcher: async (input, init) => {
        requestUrl = String(input);
        requestHeaders = new Headers(init?.headers);
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    answer: "The retention period is 90 days.",
                    grounded: true,
                    citations: [
                      {
                        documentId,
                        documentTitle: "Local test document",
                        version: 1,
                        pageNumber: null,
                        quote: "The retention period is 90 days.",
                      },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });

    const answer = await client.answer("How long is retention?", [chunk]);

    expect(requestUrl).toBe(`${OLLAMA_DEFAULT_BASE_URL}/chat/completions`);
    expect(requestHeaders?.has("authorization")).toBe(false);
    expect(answer.grounded).toBe(true);
  });
});
