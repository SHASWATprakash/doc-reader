import { z } from "zod";
import { HttpError } from "../errors.js";

const EMBEDDING_DIMENSIONS = 1_536;
const EMBEDDING_BATCH_SIZE = 64;

const EmbeddingResponseSchema = z
  .object({
    data: z.array(
      z
        .object({
          index: z.number().int().nonnegative(),
          embedding: z.array(z.number().finite()),
        })
        .strict(),
    ),
  })
  .passthrough();

export interface EmbeddingGenerator {
  generate(texts: string[]): Promise<number[][]>;
}

export class OpenAiEmbeddingClient implements EmbeddingGenerator {
  constructor(
    private readonly apiKey: string | undefined,
    private readonly model: string,
  ) {}

  async generate(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    if (this.apiKey === undefined) {
      throw new HttpError(503, "Document embedding is not configured.");
    }

    const embeddings: number[][] = [];
    for (let offset = 0; offset < texts.length; offset += EMBEDDING_BATCH_SIZE) {
      const batch = texts.slice(offset, offset + EMBEDDING_BATCH_SIZE);
      const response = await fetch("https://api.openai.com/v1/embeddings", {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          input: batch,
          model: this.model,
          encoding_format: "float",
        }),
      });
      if (!response.ok) {
        throw new HttpError(
          response.status === 401 || response.status === 403 ? 503 : 502,
          "The embedding provider could not process this document.",
        );
      }

      const parsed = EmbeddingResponseSchema.safeParse(await response.json());
      if (!parsed.success || parsed.data.data.length !== batch.length) {
        throw new HttpError(502, "The embedding provider returned an invalid response.");
      }

      const batchEmbeddings: number[][] = Array.from({ length: batch.length });
      for (const item of parsed.data.data) {
        if (
          item.index >= batch.length ||
          item.embedding.length !== EMBEDDING_DIMENSIONS ||
          batchEmbeddings[item.index] !== undefined
        ) {
          throw new HttpError(502, "The embedding provider returned an invalid response.");
        }
        batchEmbeddings[item.index] = item.embedding;
      }
      if (batchEmbeddings.some((embedding) => embedding === undefined)) {
        throw new HttpError(502, "The embedding provider returned an invalid response.");
      }
      embeddings.push(...batchEmbeddings);
    }
    return embeddings;
  }
}

export function embeddingToSql(embedding: number[]): string {
  if (
    embedding.length !== EMBEDDING_DIMENSIONS ||
    embedding.some((value) => !Number.isFinite(value))
  ) {
    throw new Error("Embedding dimensions or values are invalid.");
  }
  return `[${embedding.join(",")}]`;
}
