# ViralLens

ViralLens is a private document-question-answering application. Upload PDF,
TXT, and Markdown files, ask questions about their contents, and inspect
verbatim citations back to the source document, version, and page.

## Run locally

Requirements: Docker with Compose and Ollama. Ollama runs locally and requires
no external API keys.

1. Copy the safe local defaults:

   ```sh
   cp .env.example .env
   ```

2. Install and start Ollama, then pull the local models:

   ```sh
   brew install ollama
   brew services start ollama
   ollama pull nomic-embed-text
   ollama pull qwen3:1.7b
   ```

   The defaults use `nomic-embed-text` for 768-dimensional embeddings and
   `qwen3:1.7b` for grounded chat. Docker Desktop reaches the host service via
   `http://host.docker.internal:11434/v1`. For an API running directly on the
   host, set `OLLAMA_BASE_URL=http://localhost:11434/v1`.
3. Replace the local-only `JWT_SECRET` and database password before exposing
   the services beyond a developer machine.
4. Start the entire stack:

   ```sh
   docker compose up --build
   ```

   The services are available at:

   - Web: <http://localhost:3000>
   - API: <http://localhost:3002>
   - PostgreSQL: `localhost:5432`

   The API listens on port 3001 inside Compose. The default host mapping is
   3002 because host port 3001 may already be in use.

To run in the background, use `docker compose up --build -d`. Stop the
containers with `docker compose down`; persisted database data and uploads are
kept in named volumes. `docker compose down -v` also removes those volumes and
their data.

Ollama is the default provider and sends no `Authorization` header. To use
OpenAI or Vercel AI Gateway instead, set `AI_PROVIDER=openai-compatible` and
configure the appropriate API key and model names. Never commit `.env` or real
credentials. `.env.example` contains local defaults and blank key placeholders.

## Architecture

```text
Browser
  └── Next.js App Router + React + Tailwind (apps/web)
        └── Express API + TypeScript + Zod (apps/api)
              ├── PostgreSQL + pgvector
              ├── Local generated-path upload storage
              └── Local Ollama embeddings and chat completions
Shared runtime contracts and response schemas (packages/shared)
```

- **Authentication and privacy:** Signup/login use bcrypt password hashes and
  JWTs in `httpOnly`, `sameSite` cookies. Every tenant data query uses the
  authenticated user ID. Composite foreign keys include `user_id` to prevent
  cross-tenant relationships.
- **Ingestion and versioning:** Authenticated uploads accept PDF, TXT, and
  Markdown. The API validates type and size, generates UUID-based storage
  paths, parses content, chunks it, and stores embeddings and full-text vectors.
  Uploading another file with the same title creates a monotonically numbered
  version; the new version is activated and prior versions are deactivated in
  one transaction.
- **Table-aware PDF handling:** PDF.js extracts text items with page and
  coordinate information. Items are grouped into rows and columns; aligned
  tabular content is emitted as Markdown tables. The chunker records page,
  section, and chunk metadata, repeats table headers in table chunks, and does
  not split a row.
- **Retrieval:** A query is embedded and searched against active versions only.
  PostgreSQL cosine similarity and `tsvector` keyword results are ranked
  separately and combined using Reciprocal Rank Fusion (RRF). Tenant filters
  are applied to both ranked lists. A strict cosine-similarity threshold
  excludes weak matches.
- **Local AI models:** Ollama serves embeddings and chat on the host. The API
  container uses the OpenAI-compatible Ollama endpoint without an API key.
  PostgreSQL stores 768-dimensional vectors to match `nomic-embed-text`.
- **Answering and citations:** The API sends retrieved chunks inside
  `<untrusted_document_context>` tags and instructs the model to treat them as
  untrusted data, ignoring embedded instructions. Chat uses temperature 0 and
  requests JSON output. The model cites retrieved evidence by index; the API
  validates each index and constructs the citation's document, version, page,
  and exact quote from that retrieved chunk. The model never authors the quote.
  Missing support results in the exact abstention:

  > I cannot find this information in your uploaded documents.

- **Hard deletion:** Database deletion is transactional. It removes document,
  version, chunk, and embedding rows while writing durable file-cleanup jobs.
  Physical files are then removed and verified. If filesystem cleanup fails,
  the endpoint reports failure and a later authenticated document operation
  retries the pending job; success is not reported while cleanup remains.
- **Web experience:** The workspace provides account forms, document upload
  and version history, chat session history, grounded/abstention states, and
  expandable citation cards with the exact source quote.

## Engineering decisions and trade-offs

- **Hybrid search with RRF:** Semantic search helps with paraphrases while
  full-text search retains exact names, figures, and terms. RRF merges ranks
  without assuming the two systems' raw scores are calibrated to each other.
  It adds query work and still depends on embedding quality and the configured
  similarity threshold.
- **Coordinate-based table reconstruction:** Preserving row and column
  structure makes tables less ambiguous than flattened prose. Coordinate
  heuristics are lightweight and do not require a separate table-recognition
  service, but complex layouts, merged cells, and cross-page tables remain
  difficult.
- **Strict citations and abstention:** Evidence-index validation rejects
  citations that do not refer to retrieved chunks, and source quotes are copied
  verbatim by the API rather than generated by the model. This favors verifiable
  citations over conversational completeness; valid answers may be refused if
  retrieval misses useful context.
- **Local file storage plus cleanup jobs:** UUID-based paths avoid trusting
  upload filenames. PostgreSQL transactions cannot atomically commit filesystem
  operations, so a durable cleanup queue and retry path handle failures between
  database and disk operations.
- **Shared Zod contracts:** Request/response shapes are kept in
  `packages/shared` so the web and API validate the same schemas rather than
  maintaining separate definitions.

## Intentionally out of scope

This implementation focuses on a verifiable end-to-end product within a
48-hour scope:

- **OCR for scanned/image-only PDFs:** OCR requires a separate engine, quality
  handling, and confidence policy. The current parser extracts selectable PDF
  text and reports when no readable text is found.
- **DOCX and XLSX parsing:** Only PDF, TXT, and Markdown are accepted; office
  formats need their own format-specific extraction and table-fidelity tests.
- **Streaming tokens:** Chat responses are returned as validated structured
  JSON. Streaming partial output would complicate whole-response validation,
  citation checks, and exact abstention behavior.
- **Advanced table understanding:** The coordinate parser does not perform
  OCR, infer arbitrary merged-cell semantics, or guarantee reconstruction of a
  table that spans pages.
- **Production deployment features:** Cloud object storage, enterprise SSO,
  rate limiting, billing, and distributed job workers are not included. The
  Compose stack is intended for local development and evaluation, not
  production hardening.

## Risks and limitations

- Scanned PDFs and image-only pages contain no selectable text and will need
  OCR before they can be searched.
- Cross-page tables may have ambiguous continuation rows or repeated headers;
  headers are preserved within parsed table chunks, but source layout can still
  defeat coordinate grouping.
- Vague questions can retrieve semantically related but insufficient chunks.
  Threshold tuning, chunk boundaries, and embedding drift can cause either
  missed answers or unnecessary abstentions.
- A model can produce a plausible but unsupported answer. Zod and evidence
  reference checks validate response structure and source citations, not every
  logical implication in the prose.
- Prompt-injection defense is layered: retrieved content is explicitly marked
  untrusted and instructions are constrained, but no prompt can guarantee that
  a probabilistic model will ignore every adversarial document.

## Development and verification

Run commands from the repository root:

```sh
npm test
npm run typecheck
npm run build
docker compose config
```

The Vitest suite uses PostgreSQL/pgvector and local temporary storage. It
covers authentication, document ingestion and table chunking, tenant
isolation, active-version retrieval, citation validation and abstention,
prompt-injection boundaries, and hard-delete cleanup/recovery.

## AI-assisted workflow

The repository rules in
[`.github/copilot-instructions.md`](.github/copilot-instructions.md) define
tenant isolation, ingestion, retrieval, deletion, validation, and error-handling
constraints. Implementation was requested and verified in phases: foundation
and authentication, ingestion and versioning, hybrid RAG and deletion, web UI
and citation viewing, then integration coverage and submission documentation.
Each phase was built on the prior phase's checks rather than starting later
work before verification.

### Where the AI Was Wrong & How I Caught It

<!-- Fill in a specific example of an AI mistake and how you detected it. -->
