import type { Pool } from "pg";
import { HttpError } from "../errors.js";
import { embeddingToSql, type EmbeddingGenerator } from "./embeddings.js";

export const DEFAULT_SIMILARITY_THRESHOLD = 0.72;
const RRF_K = 60;

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  version: number;
  pageNumber: number | null;
  sectionTitle: string | null;
  content: string;
  similarity: number;
  rrfScore: number;
}

export interface ChunkRetriever {
  retrieve(userId: string, question: string): Promise<RetrievedChunk[]>;
}

interface RetrievalRow {
  chunk_id: string;
  document_id: string;
  document_title: string;
  version_number: number;
  page_number: number | null;
  section_title: string | null;
  content: string;
  similarity: number | string;
  rrf_score: number | string;
}

export interface HybridRagOptions {
  similarityThreshold?: number;
  topK?: number;
}

export class HybridRagService implements ChunkRetriever {
  private readonly similarityThreshold: number;
  private readonly topK: number;

  constructor(
    private readonly pool: Pool,
    private readonly embedder: EmbeddingGenerator,
    options: HybridRagOptions = {},
  ) {
    this.similarityThreshold =
      options.similarityThreshold ?? DEFAULT_SIMILARITY_THRESHOLD;
    this.topK = options.topK ?? 8;
    if (
      !Number.isFinite(this.similarityThreshold) ||
      this.similarityThreshold < 0 ||
      this.similarityThreshold >= 1
    ) {
      throw new Error("The RAG similarity threshold must be in [0, 1).");
    }
    if (!Number.isInteger(this.topK) || this.topK < 1 || this.topK > 50) {
      throw new Error("The RAG top-K value must be an integer from 1 to 50.");
    }
  }

  async retrieve(userId: string, question: string): Promise<RetrievedChunk[]> {
    const [queryEmbedding] = await this.embedder.generate([question]);
    if (queryEmbedding === undefined) {
      throw new HttpError(502, "The embedding provider returned an invalid response.");
    }

    const result = await this.pool.query<RetrievalRow>(
      `WITH vector_candidates AS (
         SELECT c.chunk_id, c.document_id, d.title AS document_title,
                v.version_number, c.page_number, c.section_title, c.content,
                1 - (c.embedding <=> $3::vector) AS similarity,
                row_number() OVER (
                  ORDER BY c.embedding <=> $3::vector, c.chunk_id
                ) AS candidate_rank
         FROM chunks c
         JOIN document_versions v
           ON v.user_id = c.user_id
          AND v.document_id = c.document_id
          AND v.version_id = c.version_id
         JOIN documents d
           ON d.user_id = c.user_id
          AND d.document_id = c.document_id
         WHERE c.user_id = $1
           AND v.user_id = $1
           AND d.user_id = $1
           AND v.is_active = true
         ORDER BY c.embedding <=> $3::vector, c.chunk_id
         LIMIT $5
       ),
       keyword_candidates AS (
         SELECT c.chunk_id, c.document_id, d.title AS document_title,
                v.version_number, c.page_number, c.section_title, c.content,
                1 - (c.embedding <=> $3::vector) AS similarity,
                row_number() OVER (
                  ORDER BY ts_rank_cd(
                    c.search_vector, plainto_tsquery('english', $2)
                  ) DESC, c.chunk_id
                ) AS candidate_rank
         FROM chunks c
         JOIN document_versions v
           ON v.user_id = c.user_id
          AND v.document_id = c.document_id
          AND v.version_id = c.version_id
         JOIN documents d
           ON d.user_id = c.user_id
          AND d.document_id = c.document_id
         WHERE c.user_id = $1
           AND v.user_id = $1
           AND d.user_id = $1
           AND v.is_active = true
           AND c.search_vector @@ plainto_tsquery('english', $2)
         ORDER BY ts_rank_cd(
           c.search_vector, plainto_tsquery('english', $2)
         ) DESC, c.chunk_id
         LIMIT $5
       ),
       ranked_candidates AS (
         SELECT *, (1.0 / ($6 + candidate_rank))::double precision AS rrf_contribution
         FROM vector_candidates
         UNION ALL
         SELECT *, (1.0 / ($6 + candidate_rank))::double precision AS rrf_contribution
         FROM keyword_candidates
       ),
       fused AS (
         SELECT chunk_id, document_id, document_title, version_number,
                page_number, section_title, content,
                max(similarity) AS similarity,
                sum(rrf_contribution) AS rrf_score
         FROM ranked_candidates
         GROUP BY chunk_id, document_id, document_title, version_number,
                  page_number, section_title, content
       )
       SELECT chunk_id, document_id, document_title, version_number,
              page_number, section_title, content, similarity, rrf_score
       FROM fused
       WHERE similarity > $4
       ORDER BY rrf_score DESC, similarity DESC, chunk_id
       LIMIT $5`,
      [
        userId,
        question,
        embeddingToSql(queryEmbedding),
        this.similarityThreshold,
        this.topK,
        RRF_K,
      ],
    );

    return result.rows.map((row) => ({
      chunkId: row.chunk_id,
      documentId: row.document_id,
      documentTitle: row.document_title,
      version: row.version_number,
      pageNumber: row.page_number,
      sectionTitle: row.section_title,
      content: row.content,
      similarity: Number(row.similarity),
      rrfScore: Number(row.rrf_score),
    }));
  }
}
