ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS message_index integer;

WITH ordered_messages AS (
  SELECT user_id, message_id,
         row_number() OVER (
           PARTITION BY user_id, session_id
           ORDER BY created_at, message_id
         ) - 1 AS position
  FROM messages
  WHERE message_index IS NULL
)
UPDATE messages m
SET message_index = ordered_messages.position
FROM ordered_messages
WHERE m.user_id = ordered_messages.user_id
  AND m.message_id = ordered_messages.message_id;

ALTER TABLE messages
  ALTER COLUMN message_index SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS messages_user_session_message_index_uq
  ON messages (user_id, session_id, message_index);
