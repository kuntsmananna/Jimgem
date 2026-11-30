-- 043 — expenses that came from a SUMIT document (v0.106).
--
-- expenses.sumit_document_id names the SUMIT supplier document an expense
-- was made from, which is what lets the import run every night without
-- booking the same invoice twice. The index covers deleted rows too, on
-- purpose: deleting an imported expense means "not this one", not "make it
-- again tonight" — the rule recurring expenses follow.
--
-- Idempotent: re-running it is a no-op.

ALTER TABLE expenses ADD COLUMN IF NOT EXISTS sumit_document_id BIGINT;
CREATE UNIQUE INDEX IF NOT EXISTS expenses_sumit_document_idx ON expenses (sumit_document_id) WHERE sumit_document_id IS NOT NULL;
