import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  DocumentListSchema,
  DocumentSchema,
  type Document,
  type UploadDocumentRequest,
} from "@virallens/shared";
import { HttpError } from "../errors.js";
import { chunkPages, type DocumentChunk } from "./chunker.js";
import { embeddingToSql, type EmbeddingGenerator } from "./embeddings.js";
import { LocalFileStore, type SupportedExtension } from "./localFileStore.js";
import { parsePdf, type ParsedPage } from "./pdfParser.js";
import { parseText } from "./textParser.js";

const INSERT_BATCH_SIZE = 200;

export interface UploadFile {
  data: Buffer;
  originalFilename: string;
  extension: SupportedExtension;
  mimeType: string;
}

export interface DocumentIngestionOptions {
  maxChunkChars?: number;
}

interface DocumentRow {
  document_id: string;
  title: string;
  identity_key: string;
  created_at: Date;
}

interface DocumentListRow {
  document_id: string;
  title: string;
  created_at: Date;
  active_filename: string;
  active_version_number: number;
  version_id: string;
  version_number: number;
  is_active: boolean;
  version_created_at: Date;
}

interface IngestionInput {
  userId: string;
  file: UploadFile;
  request: UploadDocumentRequest;
}

function normalizeTitle(title: string): string {
  return title.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

function textTitleFromFilename(filename: string): string {
  const withoutExtension = filename.replace(/\.[^.]+$/, "");
  const title = withoutExtension.trim();
  if (title.length === 0) {
    throw new HttpError(400, "A document title is required.");
  }
  return title.slice(0, 255);
}

function parseUploadPages(file: UploadFile): Promise<ParsedPage[]> {
  if (file.extension === "pdf") {
    return parsePdf(file.data);
  }
  return Promise.resolve(parseText(file.data));
}

export class DocumentIngestionService {
  constructor(
    private readonly pool: Pool,
    private readonly fileStore: LocalFileStore,
    private readonly embedder: EmbeddingGenerator,
    private readonly options: DocumentIngestionOptions = {},
  ) {}

  async list(userId: string): Promise<Document[]> {
    await this.retryPendingFileDeletions(userId);
    const result = await this.queryDocuments(userId);
    return DocumentListSchema.parse(result);
  }

  async upload(input: IngestionInput): Promise<Document> {
    await this.retryPendingFileDeletions(input.userId);
    if (input.request.documentId !== undefined) {
      const target = await this.pool.query(
        `SELECT 1
         FROM documents
         WHERE user_id = $1 AND document_id = $2`,
        [input.userId, input.request.documentId],
      );
      if (target.rowCount !== 1) {
        throw new HttpError(404, "Document not found.");
      }
    }

    const pages = await parseUploadPages(input.file);
    const chunks = chunkPages(pages, {
      maxChars: this.options.maxChunkChars,
    });
    if (chunks.length === 0) {
      throw new HttpError(422, "No readable text was found in the upload.");
    }

    const embeddings = await this.embedder.generate(chunks.map((chunk) => chunk.content));
    if (embeddings.length !== chunks.length) {
      throw new HttpError(502, "The embedding provider returned an invalid response.");
    }

    const title = input.request.title ?? textTitleFromFilename(input.file.originalFilename);
    const versionId = randomUUID();
    const storageKey = await this.fileStore.store(
      input.userId,
      versionId,
      input.file.extension,
      input.file.data,
    );
    const sha256 = createHash("sha256").update(input.file.data).digest("hex");

    try {
      await this.persistVersion({
        ...input,
        title,
        versionId,
        storageKey,
        sha256,
        chunks,
        embeddings,
      });
    } catch (error) {
      await this.reconcileFailedPersistence(input.userId, storageKey);
      if (isUniqueViolation(error)) {
        throw new HttpError(409, "A document with that title already exists.");
      }
      throw error;
    }

    const documentId = await this.findDocumentId(input.userId, storageKey);
    if (documentId === null) {
      throw new Error("Committed document version could not be found.");
    }
    const document = (await this.queryDocuments(input.userId, documentId))[0];
    if (document === undefined) {
      throw new Error("Committed document could not be found.");
    }
    return document;
  }

  async delete(userId: string, documentId: string): Promise<void> {
    await this.retryPendingFileDeletions(userId);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const document = await client.query(
        `SELECT 1
         FROM documents
         WHERE user_id = $1 AND document_id = $2
         FOR UPDATE`,
        [userId, documentId],
      );
      if (document.rowCount !== 1) {
        throw new HttpError(404, "Document not found.");
      }

      const versions = await client.query<{ storage_key: string }>(
        `SELECT storage_key
         FROM document_versions
         WHERE user_id = $1 AND document_id = $2
         ORDER BY version_number
         FOR UPDATE`,
        [userId, documentId],
      );
      for (const version of versions.rows) {
        await client.query(
          `INSERT INTO document_file_deletion_jobs (
             user_id, job_id, document_id, storage_key
           )
           VALUES ($1, $2, $3, $4)`,
          [userId, randomUUID(), documentId, version.storage_key],
        );
      }

      await client.query(
        `DELETE FROM chunks
         WHERE user_id = $1 AND document_id = $2`,
        [userId, documentId],
      );
      await client.query(
        `DELETE FROM document_versions
         WHERE user_id = $1 AND document_id = $2`,
        [userId, documentId],
      );
      await client.query(
        `DELETE FROM documents
         WHERE user_id = $1 AND document_id = $2`,
        [userId, documentId],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    await this.retryPendingFileDeletions(userId, documentId);
    const remaining = await this.pool.query(
      `SELECT 1
       FROM documents
       WHERE user_id = $1 AND document_id = $2
       UNION ALL
       SELECT 1
       FROM document_versions
       WHERE user_id = $1 AND document_id = $2
       UNION ALL
       SELECT 1
       FROM chunks
       WHERE user_id = $1 AND document_id = $2
       UNION ALL
       SELECT 1
       FROM document_file_deletion_jobs
       WHERE user_id = $1 AND document_id = $2
       LIMIT 1`,
      [userId, documentId],
    );
    if (remaining.rowCount !== 0) {
      throw new HttpError(500, "Document deletion is incomplete; retry the operation.");
    }
  }

  private async retryPendingFileDeletions(
    userId: string,
    documentId?: string,
  ): Promise<void> {
    const documentFilter =
      documentId === undefined ? "" : "AND document_id = $2";
    const parameters = documentId === undefined ? [userId] : [userId, documentId];
    const pending = await this.pool.query<{
      job_id: string;
      storage_key: string;
    }>(
      `SELECT job_id, storage_key
       FROM document_file_deletion_jobs
       WHERE user_id = $1
         ${documentFilter}
       ORDER BY created_at, job_id`,
      parameters,
    );

    for (const job of pending.rows) {
      try {
        await this.fileStore.remove(job.storage_key);
        if (await this.fileStore.exists(job.storage_key)) {
          throw new Error("Deleted document file is still present.");
        }
      } catch (error) {
        console.error("Document file cleanup failed", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        throw new HttpError(
          500,
          "Document file cleanup is pending; retry after storage is available.",
        );
      }
      await this.pool.query(
        `DELETE FROM document_file_deletion_jobs
         WHERE user_id = $1 AND job_id = $2`,
        [userId, job.job_id],
      );
    }
  }

  private async persistVersion(input: {
    userId: string;
    file: UploadFile;
    request: UploadDocumentRequest;
    title: string;
    versionId: string;
    storageKey: string;
    sha256: string;
    chunks: DocumentChunk[];
    embeddings: number[][];
  }): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const document = await this.lockOrCreateDocument(
        client,
        input.userId,
        input.title,
        input.request.documentId,
      );
      const lockedDocument = await client.query(
        `SELECT 1
         FROM documents
         WHERE user_id = $1 AND document_id = $2
         FOR UPDATE`,
        [input.userId, document.document_id],
      );
      if (lockedDocument.rows.length !== 1) {
        throw new HttpError(404, "Document not found.");
      }

      const versionNumberResult = await client.query<{ next_version: number }>(
        `SELECT COALESCE(MAX(version_number), 0) + 1 AS next_version
         FROM document_versions
         WHERE user_id = $1 AND document_id = $2`,
        [input.userId, document.document_id],
      );
      const versionNumber = versionNumberResult.rows[0]?.next_version;
      if (versionNumber === undefined) {
        throw new Error("Could not allocate a document version.");
      }

      await client.query(
        `UPDATE document_versions
         SET is_active = false
         WHERE user_id = $1 AND document_id = $2 AND is_active = true`,
        [input.userId, document.document_id],
      );
      await client.query(
        `INSERT INTO document_versions (
           user_id, document_id, version_id, version_number, is_active,
           original_filename, storage_key, mime_type, byte_size, sha256
         )
         VALUES ($1, $2, $3, $4, true, $5, $6, $7, $8, $9)`,
        [
          input.userId,
          document.document_id,
          input.versionId,
          versionNumber,
          input.file.originalFilename,
          input.storageKey,
          input.file.mimeType,
          input.file.data.byteLength,
          input.sha256,
        ],
      );
      await this.insertChunks(
        client,
        input.userId,
        document.document_id,
        input.versionId,
        input.chunks,
        input.embeddings,
      );
      await client.query(
        `UPDATE documents
         SET updated_at = now()
         WHERE user_id = $1 AND document_id = $2`,
        [input.userId, document.document_id],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async lockOrCreateDocument(
    client: PoolClient,
    userId: string,
    title: string,
    requestedDocumentId: string | undefined,
  ): Promise<DocumentRow> {
    if (requestedDocumentId !== undefined) {
      const result = await client.query<DocumentRow>(
        `SELECT document_id, title, identity_key, created_at
         FROM documents
         WHERE user_id = $1 AND document_id = $2
         FOR UPDATE`,
        [userId, requestedDocumentId],
      );
      const document = result.rows[0];
      if (document === undefined) {
        throw new HttpError(404, "Document not found.");
      }
      const identityKey = normalizeTitle(title);
      if (document.title !== title || document.identity_key !== identityKey) {
        const updated = await client.query<DocumentRow>(
          `UPDATE documents
           SET title = $3, identity_key = $4, updated_at = now()
           WHERE user_id = $1 AND document_id = $2
           RETURNING document_id, title, identity_key, created_at`,
          [userId, requestedDocumentId, title, identityKey],
        );
        if (updated.rows[0] === undefined) {
          throw new Error("Document update returned no row.");
        }
        return updated.rows[0];
      }
      return document;
    }

    const result = await client.query<DocumentRow>(
      `INSERT INTO documents (user_id, title, identity_key)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, identity_key)
       DO UPDATE SET updated_at = documents.updated_at
       RETURNING document_id, title, identity_key, created_at`,
      [userId, title, normalizeTitle(title)],
    );
    const document = result.rows[0];
    if (document === undefined) {
      throw new Error("Document insert returned no row.");
    }
    return document;
  }

  private async insertChunks(
    client: PoolClient,
    userId: string,
    documentId: string,
    versionId: string,
    chunks: DocumentChunk[],
    embeddings: number[][],
  ): Promise<void> {
    for (let offset = 0; offset < chunks.length; offset += INSERT_BATCH_SIZE) {
      const batch = chunks.slice(offset, offset + INSERT_BATCH_SIZE);
      const values: unknown[] = [];
      const placeholders = batch.map((chunk, batchIndex) => {
        const chunkIndex = offset + batchIndex;
        const base = values.length;
        values.push(
          userId,
          documentId,
          versionId,
          chunk.chunkIndex,
          chunk.pageNumber,
          chunk.sectionTitle,
          chunk.content,
          embeddingToSql(embeddings[chunkIndex]!),
        );
        return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}::vector)`;
      });
      await client.query(
        `INSERT INTO chunks (
           user_id, document_id, version_id, chunk_index, page_number,
           section_title, content, embedding
         )
         VALUES ${placeholders.join(", ")}`,
        values,
      );
    }
  }

  private async reconcileFailedPersistence(
    userId: string,
    storageKey: string,
  ): Promise<void> {
    try {
      const persisted = await this.pool.query(
        `SELECT 1
         FROM document_versions
         WHERE user_id = $1 AND storage_key = $2`,
        [userId, storageKey],
      );
      if (persisted.rowCount !== 0) return;
      await this.fileStore.remove(storageKey);
    } catch (error) {
      console.error("Failed upload storage reconciliation", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      throw new HttpError(
        500,
        "Upload failed and temporary file cleanup requires attention.",
      );
    }
  }

  private async findDocumentId(
    userId: string,
    storageKey: string,
  ): Promise<string | null> {
    const result = await this.pool.query<{ document_id: string }>(
      `SELECT document_id
       FROM document_versions
       WHERE user_id = $1 AND storage_key = $2`,
      [userId, storageKey],
    );
    return result.rows[0]?.document_id ?? null;
  }

  private async queryDocuments(
    userId: string,
    documentId?: string,
  ): Promise<Document[]> {
    const documentFilter = documentId === undefined ? "" : "AND d.document_id = $2";
    const parameters = documentId === undefined ? [userId] : [userId, documentId];
    const result = await this.pool.query<DocumentListRow>(
      `SELECT d.document_id, d.title, d.created_at,
              active.original_filename AS active_filename,
              active.version_number AS active_version_number,
              history.version_id, history.version_number, history.is_active,
              history.created_at AS version_created_at
       FROM documents d
       JOIN document_versions active
         ON active.user_id = d.user_id
        AND active.document_id = d.document_id
        AND active.is_active = true
       JOIN document_versions history
         ON history.user_id = d.user_id
        AND history.document_id = d.document_id
       WHERE d.user_id = $1
         AND active.user_id = $1
         AND history.user_id = $1
         ${documentFilter}
       ORDER BY d.created_at DESC, d.document_id, history.version_number DESC`,
      parameters,
    );

    const documents = new Map<string, Document>();
    for (const row of result.rows) {
      const existing = documents.get(row.document_id);
      if (existing !== undefined) {
        existing.versions.push({
          id: row.version_id,
          versionNumber: row.version_number,
          isActive: row.is_active,
          createdAt: row.version_created_at.toISOString(),
        });
        continue;
      }
      documents.set(
        row.document_id,
        DocumentSchema.parse({
          id: row.document_id,
          title: row.title,
          filename: row.active_filename,
          activeVersion: row.active_version_number,
          versions: [
            {
              id: row.version_id,
              versionNumber: row.version_number,
              isActive: row.is_active,
              createdAt: row.version_created_at.toISOString(),
            },
          ],
          createdAt: row.created_at.toISOString(),
        }),
      );
    }
    return [...documents.values()];
  }
}
