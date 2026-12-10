CREATE TABLE IF NOT EXISTS documents (
  user_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  document_id uuid NOT NULL DEFAULT gen_random_uuid(),
  title text NOT NULL,
  identity_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, document_id),
  UNIQUE (user_id, identity_key)
);

CREATE TABLE IF NOT EXISTS document_versions (
  user_id uuid NOT NULL,
  document_id uuid NOT NULL,
  version_id uuid NOT NULL DEFAULT gen_random_uuid(),
  version_number integer NOT NULL CHECK (version_number > 0),
  is_active boolean NOT NULL DEFAULT false,
  original_filename text NOT NULL,
  storage_key text NOT NULL UNIQUE,
  mime_type text NOT NULL,
  byte_size bigint NOT NULL CHECK (byte_size > 0),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, version_id),
  UNIQUE (user_id, document_id, version_id),
  UNIQUE (user_id, document_id, version_number),
  FOREIGN KEY (user_id, document_id)
    REFERENCES documents(user_id, document_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS document_versions_one_active_uq
  ON document_versions (user_id, document_id)
  WHERE is_active;

CREATE TABLE IF NOT EXISTS chunks (
  user_id uuid NOT NULL,
  chunk_id uuid NOT NULL DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL,
  version_id uuid NOT NULL,
  chunk_index integer NOT NULL CHECK (chunk_index >= 0),
  page_number integer CHECK (page_number IS NULL OR page_number > 0),
  section_title text,
  content text NOT NULL CHECK (length(content) > 0),
  embedding vector(1536) NOT NULL,
  search_vector tsvector GENERATED ALWAYS AS
    (to_tsvector('english', coalesce(content, ''))) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, chunk_id),
  UNIQUE (user_id, version_id, chunk_index),
  FOREIGN KEY (user_id, document_id, version_id)
    REFERENCES document_versions(user_id, document_id, version_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS chunks_user_version_idx
  ON chunks (user_id, version_id);

CREATE INDEX IF NOT EXISTS chunks_search_vector_gin_idx
  ON chunks USING gin (search_vector);

CREATE INDEX IF NOT EXISTS chunks_embedding_hnsw_idx
  ON chunks USING hnsw (embedding vector_cosine_ops);
