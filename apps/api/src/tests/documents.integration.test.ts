import "dotenv/config";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DocumentSchema } from "@virallens/shared";
import { createApp } from "../app.js";
import { createPool, initializeDatabase } from "../db/client.js";
import { createAuthToken } from "../middleware/auth.js";
import { DocumentIngestionService } from "../services/documentIngestion.js";
import { LocalFileStore } from "../services/localFileStore.js";
import type { EmbeddingGenerator } from "../services/embeddings.js";
import { createTableHeavyPdf, createTextlessPdf } from "./fixtures/tablePdf.js";

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  "postgresql://virallens:virallens_local_only@localhost:5432/virallens";
const TEST_JWT_SECRET = "test-only-jwt-secret-that-is-long-enough";
const pool = createPool(TEST_DATABASE_URL);
const users = [
  { id: randomUUID(), sessionId: randomUUID(), email: `a-${randomUUID()}@example.test` },
  { id: randomUUID(), sessionId: randomUUID(), email: `b-${randomUUID()}@example.test` },
];
const createdUserIds = users.map((user) => user.id);
const testEmbedder: EmbeddingGenerator = {
  async generate(texts) {
    return texts.map(() => [0.1, ...Array<number>(1535).fill(0)]);
  },
};

let storageDirectory: string;
let server: Server;
let origin: string;

function cookieFor(user: (typeof users)[number]): string {
  return `virallens_token=${createAuthToken(user.id, user.sessionId, TEST_JWT_SECRET)}`;
}

async function postUpload(
  user: (typeof users)[number],
  file: Buffer,
  mimeType: string,
  filename: string,
  options: { title?: string; documentId?: string } = {},
): Promise<Response> {
  const form = new FormData();
  const blobBuffer = new ArrayBuffer(file.byteLength);
  new Uint8Array(blobBuffer).set(file);
  form.append("file", new Blob([blobBuffer], { type: mimeType }), filename);
  if (options.title !== undefined) form.append("title", options.title);
  if (options.documentId !== undefined) form.append("documentId", options.documentId);
  return fetch(`${origin}/documents`, {
    method: "POST",
    headers: { cookie: cookieFor(user) },
    body: form,
  });
}

beforeAll(async () => {
  await initializeDatabase(pool);
  await pool.query(
    `INSERT INTO users (user_id, email, password_hash)
     VALUES ($1, $2, $3), ($4, $5, $6)`,
    [
      users[0]!.id,
      users[0]!.email,
      "integration-test-only",
      users[1]!.id,
      users[1]!.email,
      "integration-test-only",
    ],
  );
  await pool.query(
    `INSERT INTO auth_sessions (user_id, session_id, expires_at)
     VALUES ($1, $2, now() + interval '1 hour'),
            ($3, $4, now() + interval '1 hour')`,
    [users[0]!.id, users[0]!.sessionId, users[1]!.id, users[1]!.sessionId],
  );

  storageDirectory = await mkdtemp(join(tmpdir(), "virallens-phase2-"));
  const storage = new LocalFileStore(storageDirectory);
  const documentService = new DocumentIngestionService(pool, storage, testEmbedder, {
    maxChunkChars: 85,
  });
  const app = createApp({
    pool,
    jwtSecret: TEST_JWT_SECRET,
    webOrigin: "http://localhost:3000",
    nodeEnv: "test",
    documentService,
  });
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Test server did not bind to a TCP port.");
  }
  origin = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  if (createdUserIds.length > 0) {
    await pool.query("DELETE FROM users WHERE user_id = ANY($1::uuid[])", [
      createdUserIds,
    ]);
  }
  if (server !== undefined) {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error === undefined) resolve();
        else reject(error);
      });
    });
  }
  await pool.end();
  if (storageDirectory !== undefined) {
    await rm(storageDirectory, { recursive: true, force: true });
  }
});

describe("document ingestion and versioning", () => {
  it("stores multipage tables as header-preserving chunks with page metadata", async () => {
    const response = await postUpload(
      users[0]!,
      createTableHeavyPdf(),
      "application/pdf",
      "quarterly-report.pdf",
      { title: "Quarterly Revenue" },
    );
    expect(response.status).toBe(201);
    const document = DocumentSchema.parse(await response.json());

    const result = await pool.query<{
      content: string;
      page_number: number | null;
      section_title: string | null;
      chunk_index: number;
      embedding_dimensions: number;
      text_match: boolean;
    }>(
      `SELECT c.content, c.page_number, c.section_title, c.chunk_index,
              vector_dims(c.embedding) AS embedding_dimensions,
              c.search_vector @@ plainto_tsquery('english', 'North') AS text_match
       FROM chunks c
       JOIN document_versions v
         ON v.user_id = c.user_id
        AND v.document_id = c.document_id
        AND v.version_id = c.version_id
       WHERE c.user_id = $1
         AND c.document_id = $2
         AND v.user_id = $1
         AND v.is_active = true
       ORDER BY c.chunk_index`,
      [users[0]!.id, document.id],
    );
    const tableChunks = result.rows.filter((chunk) =>
      chunk.content.includes("| Region | Q1 | Q2 |"),
    );

    expect(tableChunks.length).toBeGreaterThan(2);
    expect(
      tableChunks.every(
        (chunk) =>
          chunk.content.includes("| Region | Q1 | Q2 |") &&
          chunk.content.includes("| --- | --- | --- |"),
      ),
    ).toBe(true);
    expect(result.rows.every((chunk) => chunk.embedding_dimensions === 1_536)).toBe(
      true,
    );
    expect(result.rows.some((chunk) => chunk.text_match)).toBe(true);
    expect(new Set(tableChunks.map((chunk) => chunk.page_number))).toEqual(
      new Set([1, 2]),
    );
    expect(tableChunks.every((chunk) => chunk.section_title?.startsWith("Quarterly Revenue"))).toBe(
      true,
    );
    expect(
      tableChunks.every(
        (chunk, index) =>
          index === 0 || chunk.chunk_index > tableChunks[index - 1]!.chunk_index,
      ),
    ).toBe(true);
  });

  it("activates v2 and deactivates v1 in the same version transaction", async () => {
    const v1 = await postUpload(
      users[0]!,
      Buffer.from("# Terms\nInitial wording."),
      "text/markdown",
      "terms.md",
      { title: "Terms of Service" },
    );
    expect(v1.status).toBe(201);
    const first = DocumentSchema.parse(await v1.json());

    const v2 = await postUpload(
      users[0]!,
      Buffer.from("# Terms\nUpdated wording."),
      "text/markdown",
      "terms-v2.md",
      { title: "Terms of Service" },
    );
    expect(v2.status).toBe(201);
    const second = DocumentSchema.parse(await v2.json());

    expect(second.id).toBe(first.id);
    expect(second.activeVersion).toBe(2);
    expect(second.versions.map((version) => [version.versionNumber, version.isActive])).toEqual([
      [2, true],
      [1, false],
    ]);
    const activeCount = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM document_versions
       WHERE user_id = $1 AND document_id = $2 AND is_active = true`,
      [users[0]!.id, first.id],
    );
    expect(activeCount.rows[0]?.count).toBe("1");
  });

  it("serializes concurrent uploads of the same title into unique active versions", async () => {
    const uploads = await Promise.all([
      postUpload(
        users[0]!,
        Buffer.from("First concurrent upload."),
        "text/plain",
        "concurrent-a.txt",
        { title: "Concurrent title" },
      ),
      postUpload(
        users[0]!,
        Buffer.from("Second concurrent upload."),
        "text/plain",
        "concurrent-b.txt",
        { title: "Concurrent title" },
      ),
    ]);
    expect(uploads.map((response) => response.status)).toEqual([201, 201]);
    const documents = await Promise.all(
      uploads.map(async (response) => DocumentSchema.parse(await response.json())),
    );
    expect(documents[0]?.id).toBe(documents[1]?.id);

    const versions = await pool.query<{
      version_number: number;
      is_active: boolean;
    }>(
      `SELECT version_number, is_active
       FROM document_versions
       WHERE user_id = $1 AND document_id = $2
       ORDER BY version_number`,
      [users[0]!.id, documents[0]!.id],
    );
    expect(versions.rows).toEqual([
      { version_number: 1, is_active: false },
      { version_number: 2, is_active: true },
    ]);
  });

  it("returns 422 for zero-byte and textless PDF uploads", async () => {
    const emptyFile = await postUpload(
      users[0]!,
      Buffer.alloc(0),
      "application/pdf",
      "empty.pdf",
    );
    expect(emptyFile.status).toBe(422);

    const textlessFile = await postUpload(
      users[0]!,
      createTextlessPdf(),
      "application/pdf",
      "textless.pdf",
    );
    expect(textlessFile.status).toBe(422);
    expect(await textlessFile.json()).toMatchObject({
      error: "Document contains no extractable text or is password-protected.",
    });
  });

  it("does not allow another tenant to target or list a user's document", async () => {
    const upload = await postUpload(
      users[0]!,
      Buffer.from("Private tenant document."),
      "text/plain",
      "private.txt",
      { title: "Private Document" },
    );
    expect(upload.status).toBe(201);
    const document = DocumentSchema.parse(await upload.json());

    const crossTenantUpdate = await postUpload(
      users[1]!,
      Buffer.from("Attempted overwrite."),
      "text/plain",
      "attempt.txt",
      { documentId: document.id },
    );
    expect(crossTenantUpdate.status).toBe(404);

    const otherTenantList = await fetch(`${origin}/documents`, {
      headers: { cookie: cookieFor(users[1]!) },
    });
    expect(otherTenantList.status).toBe(200);
    expect(await otherTenantList.json()).toEqual([]);
  });
});
