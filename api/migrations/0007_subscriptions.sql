-- Paid plans. One row per purchase; whether someone has a plan is worked out
-- on every request: status not 'expired' AND expires_at later than now.
-- source: 'apple' / 'google' (later, via RevenueCat), 'manual' (venues, testers),
-- 'mock' (test-mode purchases from the mock paywall).
CREATE TABLE IF NOT EXISTS subscriptions (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id        INTEGER NOT NULL REFERENCES login_data(id) ON DELETE CASCADE,
  plan           TEXT    NOT NULL,              -- 'plus' (later: 'venue_pro', …)
  status         TEXT    NOT NULL DEFAULT 'active', -- active | cancelled | expired | billing_issue
  product_id     TEXT,                          -- e.g. plus_monthly / plus_yearly
  source         TEXT    NOT NULL,
  transaction_id TEXT,
  started_at     TEXT    NOT NULL,              -- ISO dates
  expires_at     TEXT    NOT NULL,
  updated_at     TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions(user_id, expires_at);
