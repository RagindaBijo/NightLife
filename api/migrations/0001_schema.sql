-- ════════════════════════════════════════════════════════════════
-- 0001 – Night-Life database, complete schema
--
-- Builds an empty database with every table at once (the tests use it, and
-- so would a fresh environment). It replaces the earlier 0001–0012 files,
-- merged on 22 October 2026; the live database already has all of this.
--
-- Changing the live database: add a new numbered file (0002_…) and apply its
-- statements by hand with `npx wrangler d1 execute night_life_app --remote
-- --file migrations/0002_….sql` (the live migration history doesn't match
-- these files, so `migrations apply` isn't used).
-- ════════════════════════════════════════════════════════════════


-- ── Accounts ─────────────────────────────────────────────────────

-- One row per account (person or venue). Private: never returned to others.
CREATE TABLE login_data (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  email                 TEXT    NOT NULL UNIQUE,      -- stored lower-case
  password              TEXT    NOT NULL,             -- PBKDF2 hash ("pbkdf2$…")
  user_type             INTEGER NOT NULL,             -- 1 = person, 2 = venue
  last_active           DATETIME,
  create_date           DATETIME DEFAULT CURRENT_TIMESTAMP,
  update_date           DATETIME,
  terms_accepted_at     DATETIME,                     -- when the Terms were accepted at sign-up
  birth_date            TEXT,                         -- "YYYY-MM-DD", people only (18+ for Discover/chat)
  token_version         INTEGER NOT NULL DEFAULT 0,   -- raised on password change / reset → older logins stop working
  notifications_seen_at TEXT,                         -- notifications newer than this are unread (CURRENT_TIMESTAMP format)
  email_verified_at     TEXT                          -- when the email was confirmed with a code; needed to use the app
);

-- Public profile of a person (created automatically by a trigger below)
CREATE TABLE user_profile (
  id            INTEGER PRIMARY KEY REFERENCES login_data(id),
  username      TEXT,
  user_type     INTEGER NOT NULL,
  first_name    TEXT,
  last_name     TEXT,
  profile_photo TEXT,                             -- R2 key
  ticket_ids    TEXT,                             -- reserved for tickets
  bio_text      TEXT,
  is_hidden     INTEGER NOT NULL DEFAULT 0,       -- 1 = not shown in Discover or people search
  create_date   DATETIME DEFAULT CURRENT_TIMESTAMP,
  update_date   DATETIME
);

-- Public profile of a venue (created automatically by a trigger below)
CREATE TABLE venue_profile (
  id            INTEGER PRIMARY KEY REFERENCES login_data(id),
  username      TEXT,
  user_type     INTEGER NOT NULL,
  title         TEXT,
  address       TEXT,
  about         TEXT,
  status        TEXT,                             -- "Today's status" text
  photo_ids     TEXT,                             -- comma-separated R2 keys, first = cover
  public_status INTEGER DEFAULT 0,                -- 1 = visible to guests
  open_hours    TEXT DEFAULT 'Mon-Sun: 10AM-10PM',
  lat_long      TEXT,                             -- "lat,long"
  create_date   DATETIME DEFAULT CURRENT_TIMESTAMP,
  update_date   DATETIME
);

-- Usernames are unique across letter case (users and venues are also checked against each other in the worker)
CREATE UNIQUE INDEX idx_user_profile_username ON user_profile (username COLLATE NOCASE);
CREATE UNIQUE INDEX idx_venue_profile_username ON venue_profile (username COLLATE NOCASE);

-- Every new account gets its profile row; deleting the account removes it
CREATE TRIGGER insert_user_profile AFTER INSERT ON login_data WHEN NEW.user_type = 1 BEGIN
  INSERT INTO user_profile (id, username, user_type, create_date) VALUES (NEW.id, NULL, NEW.user_type, NEW.create_date);
END;
CREATE TRIGGER insert_venue_profile AFTER INSERT ON login_data WHEN NEW.user_type = 2 BEGIN
  INSERT INTO venue_profile (id, username, user_type, create_date) VALUES (NEW.id, NULL, NEW.user_type, NEW.create_date);
END;
CREATE TRIGGER delete_user_profile AFTER DELETE ON login_data WHEN OLD.user_type = 1 BEGIN
  DELETE FROM user_profile WHERE id = OLD.id;
END;
CREATE TRIGGER delete_venue_profile AFTER DELETE ON login_data WHEN OLD.user_type = 2 BEGIN
  DELETE FROM venue_profile WHERE id = OLD.id;
END;

-- One row per logged-in phone. A login token carries its session id; logging
-- out deletes the row, so a copied token stops working right away. A session
-- ends after 30 days without use (last_seen_at, updated about once a day).
CREATE TABLE sessions (
  id           TEXT    PRIMARY KEY,           -- random id, also in the token ("sid")
  user_id      INTEGER NOT NULL,
  created_at   TEXT    NOT NULL,
  last_seen_at TEXT
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

-- 6-digit codes sent by email: confirming the address, or resetting the
-- password. Only a hash of the code is stored; a code works once, for 15
-- minutes, with at most 5 wrong tries.
CREATE TABLE email_codes (
  user_id    INTEGER NOT NULL,
  purpose    TEXT    NOT NULL,                -- 'verify' | 'reset'
  code_hash  TEXT    NOT NULL,
  expires_at TEXT    NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT    NOT NULL,
  PRIMARY KEY (user_id, purpose)
);

-- Music and venue preferences (shown on Discover cards).
-- At least 3 of each are part of a complete profile.
CREATE TABLE user_music (
  user_id INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  genre   TEXT    NOT NULL,                       -- e.g. 'techno', 'hip_hop'
  PRIMARY KEY (user_id, genre)
);

CREATE TABLE user_venue_types (
  user_id INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  type    TEXT    NOT NULL,                       -- e.g. 'rooftop', 'cocktail_bar'
  PRIMARY KEY (user_id, type)
);


-- ── Plans ────────────────────────────────────────────────────────

-- Paid plans. One row per purchase; whether someone has a plan is worked out
-- on every request: status not 'expired' AND expires_at later than now.
-- source: 'apple' / 'google' (later, via RevenueCat), 'manual' (venues, testers),
-- 'mock' (test-mode purchases from the mock paywall).
CREATE TABLE subscriptions (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id        INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  plan           TEXT    NOT NULL,              -- 'plus' | 'venue_pro'
  status         TEXT    NOT NULL DEFAULT 'active', -- active | cancelled | expired | billing_issue
  product_id     TEXT,                          -- e.g. plus_monthly / plus_yearly / venue_pro_monthly
  source         TEXT    NOT NULL,
  transaction_id TEXT,
  started_at     TEXT    NOT NULL,              -- ISO dates
  expires_at     TEXT    NOT NULL,
  updated_at     TEXT    NOT NULL
);
CREATE INDEX idx_subscriptions_user ON subscriptions(user_id, expires_at);

-- What people used today, for the Free plan's daily limits ("connect" in
-- Discover, "chat_request" from profiles). A separate log because the swipes
-- and requests themselves are deleted when a chat starts or ends; taking a
-- request back deletes its row here, which gives that request back.
CREATE TABLE usage_log (
  user_id    INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  kind       TEXT    NOT NULL,
  target_id  INTEGER,
  created_at TEXT    NOT NULL
);
CREATE INDEX idx_usage_log_user ON usage_log(user_id, kind, created_at);


-- ── Venues ───────────────────────────────────────────────────────

-- Styles a venue picked (several per venue), e.g. "nightclub", "rooftop"
CREATE TABLE venue_types (
  venue_id INTEGER NOT NULL REFERENCES venue_profile(id) ON DELETE CASCADE,
  type     TEXT    NOT NULL,
  PRIMARY KEY (venue_id, type)
);
CREATE INDEX idx_venue_types_type ON venue_types(type);

-- One 1–5 rating per person per venue (shown as fire icons in the app)
CREATE TABLE venue_ratings (
  user_id     INTEGER NOT NULL REFERENCES login_data(id)    ON DELETE CASCADE,
  venue_id    INTEGER NOT NULL REFERENCES venue_profile(id) ON DELETE CASCADE,
  rating      INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  create_date DATETIME DEFAULT CURRENT_TIMESTAMP,
  update_date DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, venue_id)
);
CREATE INDEX idx_venue_ratings_venue ON venue_ratings(venue_id);

-- Written reviews of venues: one per person per venue (editable). The rating
-- stays in venue_ratings; a review is shown with the writer's rating.
CREATE TABLE venue_reviews (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES login_data(id)    ON DELETE CASCADE,
  venue_id    INTEGER NOT NULL REFERENCES venue_profile(id) ON DELETE CASCADE,
  body        TEXT    NOT NULL,
  create_date DATETIME DEFAULT CURRENT_TIMESTAMP,
  update_date DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, venue_id)
);
CREATE INDEX idx_venue_reviews_venue ON venue_reviews(venue_id);

CREATE TABLE venue_favorites (
  user_id     INTEGER NOT NULL REFERENCES login_data(id)    ON DELETE CASCADE,
  venue_id    INTEGER NOT NULL REFERENCES venue_profile(id) ON DELETE CASCADE,
  create_date DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, venue_id)
);
CREATE INDEX idx_venue_favorites_venue ON venue_favorites(venue_id);

-- Who opened a venue's page, at most once per person per day (venue totals)
CREATE TABLE venue_views (
  venue_id  INTEGER NOT NULL REFERENCES venue_profile(id) ON DELETE CASCADE,
  viewer_id INTEGER NOT NULL REFERENCES login_data(id)    ON DELETE CASCADE,
  day       TEXT    NOT NULL,                     -- "YYYY-MM-DD" (UTC)
  PRIMARY KEY (venue_id, viewer_id, day)
);
CREATE INDEX idx_venue_views_venue_day ON venue_views(venue_id, day);

-- Venue Pro boosts: one row per boost. A boost lasts 24 hours from created_at
-- (listed first, with a "Trending" label). day ("YYYY-MM-DD", Tbilisi) counts
-- the 7 a month and allows one per day.
CREATE TABLE venue_boosts (
  venue_id   INTEGER NOT NULL REFERENCES venue_profile(id) ON DELETE CASCADE,
  day        TEXT    NOT NULL,
  created_at TEXT    NOT NULL,
  PRIMARY KEY (venue_id, day)
);
CREATE INDEX idx_venue_boosts_day ON venue_boosts(day);


-- ── Events ───────────────────────────────────────────────────────

CREATE TABLE events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  venue_id    INTEGER NOT NULL REFERENCES venue_profile(id),
  title       TEXT,
  time        DATETIME,                           -- old text field, kept equal to starts_at for older app versions
  starts_at   TEXT,                               -- ISO 8601 UTC, e.g. "2026-03-05T16:00:00.000Z"
  about       TEXT,
  photo_id    TEXT,                               -- R2 key
  create_date DATETIME DEFAULT CURRENT_TIMESTAMP,
  update_date DATETIME
);
CREATE INDEX idx_events_starts_at ON events(starts_at);
CREATE INDEX idx_events_venue ON events(venue_id);

-- The music an event will have (1–3 styles, same keys as people's music
-- preferences). Used for the event cards and the events filter.
CREATE TABLE event_music (
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  genre    TEXT    NOT NULL,
  PRIMARY KEY (event_id, genre)
);

-- "I'm going" marks (the party popper in the app)
CREATE TABLE event_interests (
  user_id     INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  event_id    INTEGER NOT NULL REFERENCES events(id)     ON DELETE CASCADE,
  create_date DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, event_id)
);
CREATE INDEX idx_event_interests_event ON event_interests(event_id);


-- ── Social: posts, likes, follows ────────────────────────────────

CREATE TABLE posts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL,
  post_text    TEXT    NOT NULL,
  photo_id     TEXT,                              -- R2 key of the first photo (grids, notifications)
  location_tag VARCHAR(255),
  create_date  DATETIME DEFAULT CURRENT_TIMESTAMP,
  update_date  DATETIME DEFAULT CURRENT_TIMESTAMP,
  photo_ratio  REAL,                              -- shape of the post (width ÷ height, 0.8–1.91); NULL shows as 4:5
  photo_ids    TEXT                               -- all photos (up to 3), comma-separated R2 keys, in order
);
-- Keeps update_date current when a post changes
CREATE TRIGGER after_post_update AFTER UPDATE ON posts FOR EACH ROW WHEN NEW.update_date = OLD.update_date BEGIN
  UPDATE posts SET update_date = CURRENT_TIMESTAMP WHERE id = NEW.id;
END;
-- Speed: one person's posts (profiles, counts, weekly limit, notifications)
CREATE INDEX idx_posts_user ON posts(user_id, create_date);

CREATE TABLE post_likes (
  post_id     INTEGER NOT NULL REFERENCES posts(id)      ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  create_date DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (post_id, user_id)
);
CREATE INDEX idx_post_likes_user ON post_likes(user_id);
-- Speed: likes notifications, newest first
CREATE INDEX idx_post_likes_post_date ON post_likes(post_id, create_date);

-- Photos uploaded but not checked yet. The hourly clean-up deletes the ones no
-- post, profile, venue or event uses after 24 hours.
CREATE TABLE uploads (
  key        TEXT    PRIMARY KEY,                 -- R2 key
  user_id    INTEGER NOT NULL,
  created_at TEXT    NOT NULL
);
CREATE INDEX idx_uploads_user ON uploads(user_id, created_at);
CREATE INDEX idx_uploads_created ON uploads(created_at);

-- Accepted follows only (counts, lists and the mutual-follow chat rule use this)
CREATE TABLE follows (
  follower_id  INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  following_id INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  create_date  DATETIME DEFAULT CURRENT_TIMESTAMP,
  via_request  INTEGER NOT NULL DEFAULT 0,        -- 1 = started as an accepted request ("X accepted your request")
  PRIMARY KEY (follower_id, following_id),
  CHECK (follower_id <> following_id)
);
CREATE INDEX idx_follows_following ON follows(following_id);

-- Following a personal account is a request until that person accepts it
CREATE TABLE follow_requests (
  requester_id INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  target_id    INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  create_date  DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (requester_id, target_id),
  CHECK (requester_id <> target_id)
);
CREATE INDEX idx_follow_requests_target ON follow_requests(target_id);


-- ── Safety ───────────────────────────────────────────────────────

-- Blocking hides two people from each other and ends everything between them
CREATE TABLE blocks (
  blocker_id  INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  blocked_id  INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  create_date DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (blocker_id, blocked_id)
);
CREATE INDEX idx_blocks_blocked ON blocks(blocked_id);

-- Reports for the team to review (the reported person never sees who reported)
CREATE TABLE reports (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER REFERENCES login_data(id) ON DELETE SET NULL,
  target_type TEXT    NOT NULL,                   -- 'user' | 'post' | 'venue'
  target_id   INTEGER NOT NULL,
  reason      TEXT    NOT NULL,                   -- 'fake_account' | 'sexual_content' | 'other'
  details     TEXT,
  status      TEXT    NOT NULL DEFAULT 'open',    -- 'open' | 'reviewed' | 'dismissed'
  create_date DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX idx_reports_once ON reports(reporter_id, target_type, target_id);
CREATE INDEX idx_reports_status ON reports(status, create_date);

-- Feedback sent from Settings (kept when the account is deleted, without the link to it)
CREATE TABLE feedback (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER REFERENCES login_data(id) ON DELETE SET NULL,
  category    TEXT NOT NULL,                      -- 'bug' | 'idea' | 'venue' | 'other'
  message     TEXT NOT NULL,
  create_date DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_feedback_date ON feedback(create_date);


-- ── Connections and chat (18+) ───────────────────────────────────

-- Discover swipes: liked = 1 waits for the other person, 0 hides them for a week
CREATE TABLE swipes (
  swiper_id   INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  target_id   INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  liked       INTEGER NOT NULL,
  create_date TEXT    NOT NULL,
  PRIMARY KEY (swiper_id, target_id)
);
CREATE INDEX idx_swipes_target ON swipes(target_id, liked);

-- "Request to chat" from a profile: pending → accepted / declined
CREATE TABLE chat_requests (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id      INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  to_id        INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  status       TEXT    NOT NULL DEFAULT 'pending',
  create_date  TEXT    NOT NULL,
  respond_date TEXT
);
CREATE INDEX idx_chat_requests_to ON chat_requests(to_id, status);
CREATE INDEX idx_chat_requests_pair ON chat_requests(from_id, to_id);

-- One chat per pair at a time (user_a < user_b); deleted when it expires
CREATE TABLE chats (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_a     INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  user_b     INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  source     TEXT    NOT NULL,                    -- 'match' | 'request' | 'follow'
  created_at TEXT    NOT NULL,
  expires_at TEXT    NOT NULL,
  kept_by    INTEGER                              -- Plus: a kept chat doesn't expire while it's kept (who kept it)
);
CREATE UNIQUE INDEX idx_chats_pair ON chats(user_a, user_b);
CREATE INDEX idx_chats_b ON chats(user_b);
CREATE INDEX idx_chats_expires ON chats(expires_at);

CREATE TABLE messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id     INTEGER NOT NULL REFERENCES chats(id)      ON DELETE CASCADE,
  sender_id   INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  body        TEXT    NOT NULL,
  create_date TEXT    NOT NULL
);
CREATE INDEX idx_messages_chat ON messages(chat_id, id);

-- Last message each person has read (unread counts)
CREATE TABLE chat_reads (
  chat_id      INTEGER NOT NULL REFERENCES chats(id)      ON DELETE CASCADE,
  user_id      INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  last_read_id INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (chat_id, user_id)
);

-- Expo push tokens (at most 5 phones per person), with the app language for
-- the texts. Tied to the login session; logging out removes that phone's token.
CREATE TABLE push_tokens (
  token       TEXT    PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  platform    TEXT,
  language    TEXT,
  update_date TEXT    NOT NULL,
  session_id  TEXT
);
CREATE INDEX idx_push_tokens_user ON push_tokens(user_id);
