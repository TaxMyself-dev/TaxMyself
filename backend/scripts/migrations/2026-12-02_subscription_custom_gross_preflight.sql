-- Read only. Prepared for manual review; not executed by Codex.
USE `keepintax-prod`;
SELECT 'subscription' AS table_name,
       IF(t.TABLE_NAME IS NULL, 'MISSING', 'EXISTS') AS status, t.ENGINE
FROM (SELECT 1) expected
LEFT JOIN information_schema.TABLES t
  ON t.TABLE_SCHEMA = 'keepintax-prod' AND t.TABLE_NAME = 'subscription';

SELECT e.column_name, IF(c.COLUMN_NAME IS NULL, 'MISSING', 'EXISTS') AS status,
       c.COLUMN_TYPE, c.IS_NULLABLE, c.COLUMN_DEFAULT, c.EXTRA
FROM (SELECT 'custom_monthly_price_agorot' AS column_name
      UNION ALL SELECT 'custom_monthly_price_including_vat_agorot') e
LEFT JOIN information_schema.COLUMNS c
  ON c.TABLE_SCHEMA = 'keepintax-prod' AND c.TABLE_NAME = 'subscription'
 AND c.COLUMN_NAME = e.column_name;

SELECT 'ck_subscription_custom_gross_price' AS constraint_name,
       IF(tc.CONSTRAINT_NAME IS NULL, 'MISSING', 'EXISTS') AS status,
       tc.CONSTRAINT_TYPE, tc.ENFORCED, cc.CHECK_CLAUSE
FROM (SELECT 1) expected
LEFT JOIN information_schema.TABLE_CONSTRAINTS tc
  ON tc.CONSTRAINT_SCHEMA = 'keepintax-prod' AND tc.TABLE_NAME = 'subscription'
 AND tc.CONSTRAINT_NAME = 'ck_subscription_custom_gross_price'
LEFT JOIN information_schema.CHECK_CONSTRAINTS cc
  ON cc.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA
 AND cc.CONSTRAINT_NAME = tc.CONSTRAINT_NAME;
-- No new index is required. Inspect existing definitions before applying.
