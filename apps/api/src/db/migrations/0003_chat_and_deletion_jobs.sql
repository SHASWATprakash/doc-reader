CREATE TABLE IF NOT EXISTS chat_sessions (
  user_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  session_id uuid NOT NULL DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, session_id)
);

CREATE INDEX IF NOT EXISTS chat_sessions_user_updated_idx
  ON chat_sessions (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  user_id uuid NOT NULL,
  message_id uuid NOT NULL DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL,
  message_index integer NOT NULL CHECK (message_index >= 0),
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL CHECK (length(content) > 0),
  grounded boolean,
  citations jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(citations) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, message_id),
  FOREIGN KEY (user_id, session_id)
    REFERENCES chat_sessions(user_id, session_id) ON DELETE CASCADE,
  CHECK (
    (role = 'user' AND grounded IS NULL AND citations = '[]'::jsonb)
    OR (role = 'assistant' AND grounded IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS messages_user_session_created_idx
  ON messages (user_id, session_id, created_at);

CREATE TABLE IF NOT EXISTS document_file_deletion_jobs (
  user_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  job_id uuid NOT NULL DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL,
  storage_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, job_id),
  UNIQUE (user_id, storage_key)
);

CREATE INDEX IF NOT EXISTS document_file_deletion_jobs_pending_idx
  ON document_file_deletion_jobs (user_id, document_id, created_at);
