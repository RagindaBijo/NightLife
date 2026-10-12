-- Posts can have up to 3 photos: comma-separated R2 keys, in order.
-- photo_id keeps the first one (grids, notifications and older code use it).
ALTER TABLE posts ADD COLUMN photo_ids TEXT;

-- Speed: one person's posts (profiles, counts, weekly limit, notifications)
CREATE INDEX IF NOT EXISTS idx_posts_user ON posts(user_id, create_date);
-- Speed: likes notifications, newest first
CREATE INDEX IF NOT EXISTS idx_post_likes_post_date ON post_likes(post_id, create_date);
