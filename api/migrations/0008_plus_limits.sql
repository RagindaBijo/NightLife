-- What people used today, for the Free plan's daily limits ("connect" in
-- Discover, "chat_request" from profiles). A separate log because the swipes
-- and requests themselves are deleted when a chat starts or ends; taking a
-- request back deletes its row here, which gives that request back.
CREATE TABLE IF NOT EXISTS usage_log (
  user_id    INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  kind       TEXT    NOT NULL,
  target_id  INTEGER,
  created_at TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_usage_log_user ON usage_log(user_id, kind, created_at);

-- Plus: a "kept" chat doesn't expire while it's kept (kept_by = who kept it)
ALTER TABLE chats ADD COLUMN kept_by INTEGER;
