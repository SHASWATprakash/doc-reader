import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { ABSTENTION_ANSWER } from "@virallens/shared";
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
      versionId: randomUUID(),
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
                  content: `\`\`\`json\n${JSON.stringify({
                    answer: "The service starts at 9 AM.",
                    grounded: true,
                    citations: [{ evidenceIndex: 0 }],
                  })}\n\`\`\``,
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });

    const answer = await client.answer("When does the service start?", [chunk]);

    expect(requestUrl).toBe("https://gateway.test/v1/chat/completions");
    expect(requestBody?.model).toBe("provider/chat-model");
    expect(requestBody?.messages?.[0]?.content).toContain(
      "Do not write, paraphrase, or return quote text or source metadata",
    );
    expect(requestBody?.messages?.[0]?.content).toContain(
      "Each citation must contain only an evidenceIndex integer",
    );
    expect(requestBody?.seed).toBe(0);
    expect(requestBody?.response_format?.type).toBe("json_schema");
    expect(requestBody?.response_format?.json_schema?.strict).toBe(true);
    expect(
      requestBody?.response_format?.json_schema?.schema,
    ).toMatchObject({
      properties: {
        citations: {
          items: {
            properties: { evidenceIndex: { type: "integer", minimum: 0 } },
            required: ["evidenceIndex"],
          },
        },
      },
    });
    expect(answer.citations).toEqual([
      {
        documentId,
        documentTitle: "Test document",
        version: 1,
        pageNumber: 1,
        quote: "The service starts at 9 AM.",
      },
    ]);
  });

  it("maps evidence indexes to exact source chunks across tables, config text, and XML characters", async () => {
    const chunks: RetrievedChunk[] = [
      {
        chunkId: randomUUID(),
        documentId: randomUUID(),
        versionId: randomUUID(),
        documentTitle: "Quota table",
        version: 2,
        pageNumber: 4,
        sectionTitle: "Plans",
        content: "| Growth | ₹7,999 | 50 MB |",
        similarity: 0.81,
        rrfScore: 0.03,
      },
      {
        chunkId: randomUUID(),
        documentId: randomUUID(),
        versionId: randomUUID(),
        documentTitle: "Frontend setup",
        version: 1,
        pageNumber: null,
        sectionTitle: null,
        content: "The Vite frontend reads the root .env automatically.",
        similarity: 0.79,
        rrfScore: 0.02,
      },
      {
        chunkId: randomUUID(),
        documentId: randomUUID(),
        versionId: randomUUID(),
        documentTitle: "Markup guide",
        version: 1,
        pageNumber: 1,
        sectionTitle: null,
        content: "Preserve literal <tag> & values.",
        similarity: 0.76,
        rrfScore: 0.01,
      },
    ];
    const client = new GroundedLlm({
      apiKey: undefined,
      baseURL: OLLAMA_DEFAULT_BASE_URL,
      authentication: "none",
      model: "qwen3:1.7b",
      fetcher: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    answer:
                      "Growth costs ₹7,999 with a 50 MB limit; Vite reads the root .env, and literal markup characters are preserved.",
                    grounded: true,
                    citations: [
                      { evidenceIndex: 0 },
                      { evidenceIndex: 1 },
                      { evidenceIndex: 2 },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    });

    const answer = await client.answer("What do these documents say?", chunks);

    expect(answer.grounded).toBe(true);
    expect(answer.citations).toEqual([
      {
        documentId: chunks[0]!.documentId,
        documentTitle: "Quota table",
        version: 2,
        pageNumber: 4,
        quote: chunks[0]!.content,
      },
      {
        documentId: chunks[1]!.documentId,
        documentTitle: "Frontend setup",
        version: 1,
        pageNumber: null,
        quote: chunks[1]!.content,
      },
      {
        documentId: chunks[2]!.documentId,
        documentTitle: "Markup guide",
        version: 1,
        pageNumber: 1,
        quote: chunks[2]!.content,
      },
    ]);
  });

  it("returns exact multiline prose and shell evidence without model-authored quotes", async () => {
    const chunk: RetrievedChunk = {
      chunkId: randomUUID(),
      documentId: randomUUID(),
      versionId: randomUUID(),
      documentTitle: "Local environment setup",
      version: 1,
      pageNumber: null,
      sectionTitle: "Backend and frontend",
      content: [
        "# Local setup",
        "- Spring Boot doesn’t read `.env` files directly.",
        "On macOS/Linux, load the values into the backend shell before starting it:",
        "```sh",
        "set -a",
        ". ../.env",
        "set +a",
        "mvn spring-boot:run",
        "```",
      ].join("\n"),
      similarity: 0.81,
      rrfScore: 0.03,
    };
    const client = new GroundedLlm({
      apiKey: undefined,
      baseURL: OLLAMA_DEFAULT_BASE_URL,
      authentication: "none",
      model: "qwen3:1.7b",
      fetcher: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    answer:
                      "Spring Boot does not read .env files itself; the README shows exporting values before starting it.",
                    grounded: true,
                    citations: [{ evidenceIndex: 0 }],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    });

    const answer = await client.answer(
      "How does the backend load the environment file?",
      [chunk],
    );

    expect(answer.grounded).toBe(true);
    expect(answer.citations).toEqual([
      expect.objectContaining({ quote: chunk.content }),
    ]);
    expect(answer.citations[0]?.quote).toContain("set -a\n. ../.env");
    expect(answer.citations[0]?.quote).toContain("Spring Boot doesn’t read");
  });

  it("repairs invalid evidence indexes and resolves exact replacement chunks", async () => {
    const chunks: RetrievedChunk[] = [
      {
        chunkId: randomUUID(),
        documentId: randomUUID(),
        versionId: randomUUID(),
        documentTitle: "Backend setup",
        version: 1,
        pageNumber: null,
        sectionTitle: null,
        content: "Spring Boot reads process environment variables.",
        similarity: 0.8,
        rrfScore: 0.03,
      },
      {
        chunkId: randomUUID(),
        documentId: randomUUID(),
        versionId: randomUUID(),
        documentTitle: "Frontend setup",
        version: 1,
        pageNumber: null,
        sectionTitle: null,
        content:
          "Vite reads the root .env automatically.\n```sh\nset -a\n. ../.env\nset +a\nmvn spring-boot:run\n```",
        similarity: 0.78,
        rrfScore: 0.02,
      },
    ];
    const replies = [
      {
        answer:
          "Spring Boot reads exported variables and Vite loads private values from a separate file.",
        grounded: true,
        citations: [{ evidenceIndex: 0 }, { evidenceIndex: 5 }],
      },
      {
        answer:
          "Spring Boot reads process environment variables; export the .env values before running Maven.",
        grounded: true,
        citations: [{ evidenceIndex: 0 }, { evidenceIndex: 1 }],
      },
    ];
    let providerCalls = 0;
    const client = new GroundedLlm({
      apiKey: undefined,
      baseURL: OLLAMA_DEFAULT_BASE_URL,
      authentication: "none",
      model: "qwen3:1.7b",
      fetcher: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify(replies[providerCalls++]!),
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    });
    const diagnosticLogs: string[] = [];
    const infoSpy = vi.spyOn(console, "info").mockImplementation((message) => {
      if (typeof message === "string") diagnosticLogs.push(message);
    });
    let answer: Awaited<ReturnType<typeof client.answer>>;
    try {
      answer = await client.answer(
        "How do the backend and frontend load environment variables?",
        chunks,
        "partial-citation-test",
      );
    } finally {
      infoSpy.mockRestore();
    }

    expect(providerCalls).toBe(2);
    expect(answer.grounded).toBe(true);
    expect(answer.answer).toBe(
      "Spring Boot reads process environment variables; export the .env values before running Maven.",
    );
    expect(answer.citations).toEqual([
      {
        documentId: chunks[0]!.documentId,
        documentTitle: "Backend setup",
        version: 1,
        pageNumber: null,
        quote: chunks[0]!.content,
      },
      {
        documentId: chunks[1]!.documentId,
        documentTitle: "Frontend setup",
        version: 1,
        pageNumber: null,
        quote: chunks[1]!.content,
      },
    ]);
    expect(diagnosticLogs.some((line) => {
      const event = JSON.parse(line.replace("[virallens-diagnostic] ", "")) as {
        event: string;
        modelCitationCount?: number;
        verifiedCitationCount?: number;
      };
      return (
        event.event === "citation_repair" &&
        event.modelCitationCount === 2 &&
        event.verifiedCitationCount === 1
      );
    })).toBe(true);
  });

  it("abstains when evidence references remain partial or invalid after repair", async () => {
    const chunk: RetrievedChunk = {
      chunkId: randomUUID(),
      documentId: randomUUID(),
      versionId: randomUUID(),
      documentTitle: "Environment setup",
      version: 1,
      pageNumber: null,
      sectionTitle: null,
      content: "Spring Boot reads process environment variables.",
      similarity: 0.8,
      rrfScore: 0.03,
    };
    const partialReply = {
      answer: "The backend reads environment variables and uses a secret file.",
      grounded: true,
      citations: [{ evidenceIndex: 0 }, { evidenceIndex: 3 }],
    };
    const zeroMatchReply = {
      answer: "The backend loads values from a YAML profile.",
      grounded: true,
      citations: [{ evidenceIndex: 9 }],
    };
    const replies = [
      partialReply,
      partialReply,
      zeroMatchReply,
      zeroMatchReply,
    ];
    let providerCalls = 0;
    const client = new GroundedLlm({
      apiKey: undefined,
      baseURL: OLLAMA_DEFAULT_BASE_URL,
      authentication: "none",
      model: "qwen3:1.7b",
      fetcher: async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify(replies[providerCalls++]!),
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    });
    const diagnosticLogs: string[] = [];
    const infoSpy = vi.spyOn(console, "info").mockImplementation((message) => {
      if (typeof message === "string") diagnosticLogs.push(message);
    });
    let partial: Awaited<ReturnType<typeof client.answer>>;
    let zero: Awaited<ReturnType<typeof client.answer>>;
    try {
      partial = await client.answer("How are backend settings loaded?", [chunk]);
      zero = await client.answer("How are backend settings loaded?", [chunk]);
    } finally {
      infoSpy.mockRestore();
    }

    expect(providerCalls).toBe(4);
    expect(partial).toEqual({
      answer: ABSTENTION_ANSWER,
      grounded: false,
      citations: [],
    });
    expect(zero).toEqual({
      answer: ABSTENTION_ANSWER,
      grounded: false,
      citations: [],
    });
    const finalDecisions = diagnosticLogs
      .map((line) =>
        JSON.parse(line.replace("[virallens-diagnostic] ", "")) as {
          event: string;
          reason?: string;
          modelCitationCount?: number;
          verifiedCitationCount?: number;
        },
      )
      .filter((entry) => entry.event === "grounding_decision");
    expect(finalDecisions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: "evidence_reference_not_found_after_repair",
          modelCitationCount: 2,
          verifiedCitationCount: 1,
        }),
        expect.objectContaining({
          reason: "evidence_reference_not_found_after_repair",
          modelCitationCount: 1,
          verifiedCitationCount: 0,
        }),
      ]),
    );
  });

  it("returns exact abstention for empty or unsupported context", async () => {
    let providerCalls = 0;
    const client = new GroundedLlm({
      apiKey: undefined,
      baseURL: OLLAMA_DEFAULT_BASE_URL,
      authentication: "none",
      model: "qwen3:1.7b",
      fetcher: async () => {
        providerCalls += 1;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    answer: "No evidence was supplied.",
                    grounded: false,
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });
    const source: RetrievedChunk = {
      chunkId: randomUUID(),
      documentId: randomUUID(),
      versionId: randomUUID(),
      documentTitle: "Policy",
      version: 1,
      pageNumber: null,
      sectionTitle: null,
      content: "Audit logs are retained for 90 days.",
      similarity: 0.8,
      rrfScore: 0.03,
    };

    const emptyContext = await client.answer("Any fact?", []);
    const unsupported = await client.answer("What is the refund policy?", [source]);

    expect(emptyContext).toEqual({
      answer: ABSTENTION_ANSWER,
      grounded: false,
      citations: [],
    });
    expect(unsupported).toEqual({
      answer: ABSTENTION_ANSWER,
      grounded: false,
      citations: [],
    });
    expect(providerCalls).toBe(1);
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
      versionId: randomUUID(),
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
                    citations: [{ evidenceIndex: 0 }],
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
