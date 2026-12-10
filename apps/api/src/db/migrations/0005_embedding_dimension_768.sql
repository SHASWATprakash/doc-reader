BEGIN;

SELECT pg_advisory_xact_lock(hashtext('virallens_embedding_dimension_768'));

DO $$
DECLARE
  current_embedding_type text;
BEGIN
  SELECT format_type(attribute.atttypid, attribute.atttypmod)
  INTO current_embedding_type
  FROM pg_attribute AS attribute
  WHERE attribute.attrelid = 'chunks'::regclass
    AND attribute.attname = 'embedding'
    AND NOT attribute.attisdropped;

  IF current_embedding_type IS NULL THEN
    RAISE EXCEPTION 'The chunks.embedding column is missing.';
  END IF;

  IF current_embedding_type <> 'vector(768)' THEN
    IF EXISTS (SELECT 1 FROM chunks) THEN
      RAISE EXCEPTION
        'Cannot change embedding dimensions while chunks exist; re-embed stored chunks before migrating.';
    END IF;

    DROP INDEX IF EXISTS chunks_embedding_hnsw_idx;
    ALTER TABLE chunks
      ALTER COLUMN embedding TYPE vector(768)
      USING embedding::vector(768);
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS chunks_embedding_hnsw_idx
  ON chunks USING hnsw (embedding vector_cosine_ops);

COMMIT;
