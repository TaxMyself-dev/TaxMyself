-- 2026-12-08: explicit plan catalog, required BEFORE starting the new backend.
-- Existing rows default to PUBLIC. Assign REFERRAL explicitly through admin;
-- no data backfill or change to existing paid prices is performed here.
SET @billing_catalog_sql = IF(
  EXISTS (
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscription'
      AND COLUMN_NAME = 'billing_catalog'
  ),
  'SELECT ''billing_catalog already present'' AS catalog_result',
  'ALTER TABLE subscription ADD COLUMN billing_catalog ENUM(''PUBLIC'', ''REFERRAL'') NOT NULL DEFAULT ''PUBLIC'''
);
PREPARE billing_catalog_statement FROM @billing_catalog_sql;
EXECUTE billing_catalog_statement;
DEALLOCATE PREPARE billing_catalog_statement;
SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscription'
  AND COLUMN_NAME = 'billing_catalog';
