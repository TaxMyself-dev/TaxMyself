-- PREPARATION ONLY. Requires separate approval, backup, and preflight review.
-- Existence checks skip existing objects; they do NOT validate compatibility.
-- Stop manually if table/legacy column is missing or existing definitions differ.
USE `keepintax-prod`;
SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = 'keepintax-prod' AND TABLE_NAME = 'subscription'
     AND COLUMN_NAME = 'custom_monthly_price_including_vat_agorot') = 0,
  'ALTER TABLE `keepintax-prod`.`subscription` ADD COLUMN `custom_monthly_price_including_vat_agorot` INT NULL DEFAULT NULL',
  'SELECT ''column already exists; no change'' AS status');
PREPARE migration_statement FROM @ddl;
EXECUTE migration_statement;
DEALLOCATE PREPARE migration_statement;

SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
   WHERE CONSTRAINT_SCHEMA = 'keepintax-prod' AND TABLE_NAME = 'subscription'
     AND CONSTRAINT_NAME = 'ck_subscription_custom_gross_price') = 0,
  'ALTER TABLE `keepintax-prod`.`subscription` ADD CONSTRAINT `ck_subscription_custom_gross_price` CHECK (`custom_monthly_price_including_vat_agorot` IS NULL OR (`custom_monthly_price_including_vat_agorot` BETWEEN 0 AND 100000000 AND `custom_monthly_price_agorot` IS NULL))',
  'SELECT ''constraint already exists; no change'' AS status');
PREPARE migration_statement FROM @ddl;
EXECUTE migration_statement;
DEALLOCATE PREPARE migration_statement;
-- Additive only. No existing price, debt, attempt or row is updated/deleted.
