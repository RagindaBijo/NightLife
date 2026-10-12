-- The music an event will have (1–3 styles, same keys as people's music
-- preferences). Used for the event cards and the events filter.
CREATE TABLE IF NOT EXISTS event_music (
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  genre    TEXT    NOT NULL,
  PRIMARY KEY (event_id, genre)
);
