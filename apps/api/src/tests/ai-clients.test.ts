import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  AI_GATEWAY_DEFAULT_BASE_URL,
  OPENAI_COMPATIBLE_BASE_URL,
  resolveAiProviderConfig,
} from "../config/aiProvider.js";
import { OpenAiEmbeddingClient } from "../services/embeddings.js";
import { GroundedLlm } from "../services/llm.js";
import type { RetrievedChunk } from "../services/rag.js";

describe("OpenAI-compatible provider configuration", () => {
  it("uses the gateway credential and base URL when configured", () => {
    expect(
      resolveAiProviderConfig({
        AI_GATEWAY_API_KEY: "test-placeholder-gateway-credential",
        AI_GATEWAY_BASE_URL: AI_GATEWAY_DEFAULT_BASE_URL,
        OPENAI_API_KEY: "test-placeholder-openai-credential",
      }),
    ).toEqual({
      apiKey: "test-placeholder-gateway-credential",
      baseURL: AI_GATEWAY_DEFAULT_BASE_URL,
    });
  });

  it("falls back to direct OpenAI when no gateway credential is configured", () => {
    expect(
      resolveAiProviderConfig({
        AI_GATEWAY_API_KEY: undefined,
        AI_GATEWAY_BASE_URL: AI_GATEWAY_DEFAULT_BASE_URL,
        OPENAI_API_KEY: "test-placeholder-openai-credential",
      }),
    ).toEqual({
      apiKey: "test-placeholder-openai-credential",
      baseURL: OPENAI_COMPATIBLE_BASE_URL,
    });
  });

  it("sends embedding requests to the configured compatible endpoint and model", async () => {
    let requestUrl = "";
    let requestBody: { model?: string } | undefined;
    const client = new OpenAiEmbeddingClient({
      apiKey: "test-placeholder-credential",
      baseURL: "https://gateway.test/v1/",
      model: "provider/embedding-model",
      fetcher: async (input, init) => {
        requestUrl = String(input);
        requestBody = JSON.parse(String(init?.body)) as { model?: string };
        return new Response(
          JSON.stringify({
            data: [{ index: 0, embedding: Array<number>(1536).fill(0.25) }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });

    const result = await client.generate(["safe test input"]);

    expect(requestUrl).toBe("https://gateway.test/v1/embeddings");
    expect(requestBody?.model).toBe("provider/embedding-model");
    expect(result[0]).toHaveLength(1536);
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
    let requestBody: { model?: string } | undefined;
    const client = new GroundedLlm({
      apiKey: "test-placeholder-credential",
      baseURL: "https://gateway.test/v1/",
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
  });
});
