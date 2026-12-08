-- v0.106 — the week plan. A task may be put on a day, and at a time:
-- the planner draws it in that day's column, beside the orders and the
-- events. All three columns nullable and back-filled with nothing — a task
-- with no day is the to-do list's ordinary task, exactly as before.
-- Idempotent: safe to run twice.

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS plan_date DATE;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS start_time TIME;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS end_time TIME;

CREATE INDEX IF NOT EXISTS tasks_plan_date_idx ON tasks (plan_date) WHERE deleted_at IS NULL AND plan_date IS NOT NULL;
