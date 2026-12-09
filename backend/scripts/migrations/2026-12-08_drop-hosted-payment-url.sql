-- 2026-12-08: remove obsolete hosted-checkout URL persistence.
-- Explicit operator action only; no application startup migration.
-- Back up billing_attempt first. Stop old backend versions before DROP;
-- the new backend supports both schemas and never selects this column.
-- Do not replay the entire cumulative cutover on an existing deployment.
-- LowProfile IDs, payment attempts and transaction evidence are retained.
SET @hosted_url_cleanup_sql = IF(
  EXISTS (
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'billing_attempt'
      AND COLUMN_NAME = 'hosted_payment_url'
  ),
  'ALTER TABLE billing_attempt DROP COLUMN hosted_payment_url',
  'SELECT ''hosted_payment_url already absent'' AS cleanup_result'
);
PREPARE hosted_url_cleanup_statement FROM @hosted_url_cleanup_sql;
EXECUTE hosted_url_cleanup_statement;
DEALLOCATE PREPARE hosted_url_cleanup_statement;
-- Expected: 0.
SELECT COUNT(*) AS obsolete_hosted_url_columns
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'billing_attempt'
  AND COLUMN_NAME = 'hosted_payment_url';
