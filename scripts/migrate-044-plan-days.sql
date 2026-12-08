-- v0.106.1 — the week plan's working hours. How many hours of work are
-- planned for a day, written once per day and drawn above that day's
-- tasks rather than as a task of its own: it says how big the day is,
-- not something to tick off.
--
-- One row per day that has a figure; a day with none has no row.
-- Watched by row_revisions like every other table holding real data.
-- Idempotent: safe to run twice.

CREATE TABLE IF NOT EXISTS plan_days (
  day DATE PRIMARY KEY,
  hours NUMERIC(4, 2) NOT NULL CHECK (hours > 0 AND hours <= 24),
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_by TEXT
);

SELECT watch_table('plan_days', 'day');
