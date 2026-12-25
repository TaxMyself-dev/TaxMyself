-- Explicitly approved name-only change. Use ONLY when the old table exists
-- and the new table does not. Verify the target and exact schema first.
-- Preserves all existing rows; no column/data mutation or history backfill.
-- Fresh databases should use open-banking-terms.sql instead.
RENAME TABLE open_banking_terms_acceptance TO terms_acceptance;
