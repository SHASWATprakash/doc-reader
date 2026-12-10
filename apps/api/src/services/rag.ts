import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { HttpError } from "../errors.js";
import { embeddingToSql, type EmbeddingGenerator } from "./embeddings.js";

export const DEFAULT_SIMILARITY_THRESHOLD = 0.72;
const RRF_K = 60;

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  versionId: string;
  documentTitle: string;
  version: number;
  pageNumber: number | null;
  sectionTitle: string | null;
  content: string;
  similarity: number;
  rrfScore: number;
}

export interface ChunkRetriever {
  retrieve(
    userId: string,
    question: string,
    diagnosticId?: string,
  ): Promise<RetrievedChunk[]>;
}

interface RetrievalRow {
  chunk_id: string | null;
  document_id: string | null;
  version_id: string | null;
  document_title: string | null;
  version_number: number | null;
  page_number: number | null;
  section_title: string | null;
  content: string | null;
  similarity: number | string | null;
  rrf_score: number | string | null;
  candidate_count: number | string;
  top_candidates: {
    documentId: string;
    versionId: string;
    version: number;
    similarity: number;
    rrfScore: number;
  }[];
}

export interface HybridRagOptions {
  similarityThreshold?: number;
  topK?: number;
}

function diagnosticLog(event: string, details: Record<string, unknown>): void {
  console.info(
    `[virallens-diagnostic] ${JSON.stringify({ service: "rag", event, ...details })}`,
  );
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

  async retrieve(
    userId: string,
    question: string,
    diagnosticId = randomUUID(),
  ): Promise<RetrievedChunk[]> {
    const [queryEmbedding] = await this.embedder.generate([question]);
    if (queryEmbedding === undefined) {
      throw new HttpError(502, "The embedding provider returned an invalid response.");
    }

    const questionHash = createHash("sha256")
      .update(question)
      .digest("hex")
      .slice(0, 16);
    diagnosticLog("query_embedding", {
      diagnosticId,
      tenantId: userId,
      questionLength: question.length,
      questionHash,
      embeddingModel: this.embedder.modelName ?? "unknown",
      embeddingDimensions: queryEmbedding.length,
      expectedEmbeddingDimensions: this.embedder.dimensions ?? null,
      similarityThreshold: this.similarityThreshold,
      topK: this.topK,
    });

    const result = await this.pool.query<RetrievalRow>(
      `WITH vector_candidates AS (
         SELECT c.chunk_id, c.document_id, v.version_id,
                d.title AS document_title,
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
         SELECT c.chunk_id, c.document_id, v.version_id,
                d.title AS document_title,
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
         SELECT chunk_id, document_id, version_id, document_title, version_number,
                page_number, section_title, content,
                max(similarity) AS similarity,
                sum(rrf_contribution) AS rrf_score
         FROM ranked_candidates
         GROUP BY chunk_id, document_id, version_id, document_title, version_number,
                  page_number, section_title, content
       ),
       ranked_for_diagnostics AS (
         SELECT fused.*,
                row_number() OVER (ORDER BY similarity DESC, chunk_id) AS similarity_rank
         FROM fused
       ),
       candidate_diagnostics AS (
         SELECT count(*)::integer AS candidate_count,
                coalesce(
                  json_agg(
                    json_build_object(
                      'documentId', document_id,
                      'versionId', version_id,
                      'version', version_number,
                      'similarity', similarity,
                      'rrfScore', rrf_score
                    )
                    ORDER BY similarity DESC, chunk_id
                  ) FILTER (WHERE similarity_rank <= $5),
                  '[]'::json
                ) AS top_candidates
         FROM ranked_for_diagnostics
       ),
       qualified_candidates AS (
         SELECT chunk_id, document_id, version_id, document_title,
                version_number, page_number, section_title, content,
                similarity, rrf_score
         FROM fused
         WHERE similarity > $4
         ORDER BY rrf_score DESC, similarity DESC, chunk_id
         LIMIT $5
       )
       SELECT qualified_candidates.chunk_id,
              qualified_candidates.document_id,
              qualified_candidates.version_id,
              qualified_candidates.document_title,
              qualified_candidates.version_number,
              qualified_candidates.page_number,
              qualified_candidates.section_title,
              qualified_candidates.content,
              qualified_candidates.similarity,
              qualified_candidates.rrf_score,
              candidate_diagnostics.candidate_count,
              candidate_diagnostics.top_candidates
       FROM candidate_diagnostics
       LEFT JOIN qualified_candidates ON true
       ORDER BY qualified_candidates.rrf_score DESC NULLS LAST,
                qualified_candidates.similarity DESC NULLS LAST,
                qualified_candidates.chunk_id NULLS LAST`,
      [
        userId,
        question,
        embeddingToSql(queryEmbedding),
        this.similarityThreshold,
        this.topK,
        RRF_K,
      ],
    );

    const diagnosticRow = result.rows[0];
    const candidates = result.rows.flatMap((row) => {
      if (
        row.chunk_id === null ||
        row.document_id === null ||
        row.version_id === null ||
        row.document_title === null ||
        row.version_number === null ||
        row.content === null ||
        row.similarity === null ||
        row.rrf_score === null
      ) {
        return [];
      }
      return [
        {
          chunkId: row.chunk_id,
          documentId: row.document_id,
          versionId: row.version_id,
          documentTitle: row.document_title,
          version: row.version_number,
          pageNumber: row.page_number,
          sectionTitle: row.section_title,
          content: row.content,
          similarity: Number(row.similarity),
          rrfScore: Number(row.rrf_score),
        },
      ];
    });
    const activeDocumentVersions = [
      ...new Map(
        (diagnosticRow?.top_candidates ?? []).map((candidate) => [
          candidate.versionId,
          {
            documentId: candidate.documentId,
            versionId: candidate.versionId,
            version: candidate.version,
          },
        ]),
      ).values(),
    ];
    diagnosticLog("retrieval_candidates", {
      diagnosticId,
      tenantId: userId,
      scope: {
        tenantFilter: true,
        activeVersionsOnly: true,
        similarityComparison: "strictly_greater_than",
      },
      similarityThreshold: this.similarityThreshold,
      candidateChunkCount: Number(diagnosticRow?.candidate_count ?? 0),
      returnedChunkCount: candidates.length,
      passedThreshold: candidates.length > 0,
      topSimilarityScores: diagnosticRow?.top_candidates.map((candidate) =>
        Number(candidate.similarity),
      ) ?? [],
      activeDocumentVersions,
    });
    return candidates;
  }
}
