-- Venue Pro boosts: one row per venue per boosted day ("YYYY-MM-DD", Tbilisi).
-- A boosted venue is listed first that day, with a "Trending" label.
-- Pro gets 7 a month (counted by calendar month).
CREATE TABLE IF NOT EXISTS venue_boosts (
  venue_id   INTEGER NOT NULL REFERENCES venue_profile(id) ON DELETE CASCADE,
  day        TEXT    NOT NULL,
  created_at TEXT    NOT NULL,
  PRIMARY KEY (venue_id, day)
);
CREATE INDEX IF NOT EXISTS idx_venue_boosts_day ON venue_boosts(day);
